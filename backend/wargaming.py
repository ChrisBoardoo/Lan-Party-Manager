"""Ship names for World of Warships tracking (1.6.0, roadmap 2.2), from the
official Wargaming API, with an application_id an admin pastes in Settings.

What a battle file gives is a ship's numeric id (tracked_wows.py stores it as
the player's `pick`). This module turns ids into "Akizuki, tier VIII,
destroyer" for display — nothing else uses the key.

* **The key is write-only** (CLAUDE.md, the cloud copy's rule):
  `wargaming_application_id` goes in through PUT /api/tracking/wargaming and
  never comes back out of any endpoint; it stays out of
  router_settings.ALLOWED_KEYS and is cleared from every copy of the database
  (router_backup.SNAPSHOT_SETTINGS).
* **Outbound calls** (same spirit as push.py): https only, to the realm's own
  host (REALMS), redirects not followed, TIMEOUT_S, each answer read in a
  stream and cut at MAX_BODY_BYTES. **The application_id travels in a POST
  form body, never in a URL** (nginx, proxies and Wargaming's own logs keep
  query strings).
* **Never a permanent copy**: Wargaming's terms forbid storing API data for
  good, so ship names live in this process's memory only, never in the
  database or a file — a restart fetches them again. At most MAX_SHIPS.
* **A request never waits on Wargaming**: `ship_labels` answers from memory
  and, when the list is missing, older than MAX_AGE_S or lacks an id asked for,
  starts one background refresh (one thread at a time, at most once per
  RETRY_S unless an admin just saved a key).

Checked live on 2026-11-11 with a made-up key (no real key at hand): a POST
to https://api.worldofwarships.eu/wows/encyclopedia/ships/ reads its form
body (no key: APPLICATION_ID_NOT_SPECIFIED; a made-up one:
INVALID_APPLICATION_ID), and an error is HTTP 200 with
{"status": "error", "error": {"code": 407, "message": "INVALID_APPLICATION_ID",
"field": "application_id", "value": …}} — the name in `message`, a number in
`code`. STILL UNVERIFIED, written from memory (Wargaming's reference pages
are rendered client-side and couldn't be read): the successful answer,
{"status": "ok", "meta": {"page_total": N, …}, "data": {"<ship_id>": {"name",
"tier", "type", "nation"} | null}}, the `fields`/`limit`/`page_no`
parameters, the 100-per-page limit and the `type` values ("Destroyer",
"Cruiser", "Battleship", "AirCarrier", "Submarine"). To check with a real key.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Optional

import httpx
from sqlalchemy.orm import Session

import database
from models import AppSetting

logger = logging.getLogger(__name__)

# app_settings keys. Not in router_settings.ALLOWED_KEYS: the generic settings
# API would list the key to the browser. KEY_APP_ID is in
# router_backup.SNAPSHOT_SETTINGS (test_wargaming pins it).
KEY_APP_ID = "wargaming_application_id"
KEY_REALM = "wargaming_realm"

# The realm decides the host; nothing else is ever called.
REALMS = {
    "eu": "api.worldofwarships.eu",
    "na": "api.worldofwarships.com",
    "asia": "api.worldofwarships.asia",
}
DEFAULT_REALM = "eu"
SHIPS_PATH = "/wows/encyclopedia/ships/"
SHIP_FIELDS = "name,tier,type,nation"
PAGE_LIMIT = 100
MAX_PAGES = 30             # 3000 ships at most; the game has about a thousand
MAX_SHIPS = 3000
MAX_BODY_BYTES = 1_000_000  # one page of 100 ships is ~10 KB
TIMEOUT_S = 10.0
MAX_AGE_S = 24 * 3600      # names older than this are fetched again, behind
RETRY_S = 3600             # between two refreshes not asked for by an admin
# An application_id is 32 hexadecimal characters in practice (unverified):
# checked loosely, Wargaming has the last word (PUT asks it).
APP_ID_RE = re.compile(r"^[A-Za-z0-9]{16,64}$")
_CODE_RE = re.compile(r"^[A-Z0-9_]{1,64}$")
MAX_LOGGED = 200

# Our own error codes, next to Wargaming's (INVALID_APPLICATION_ID,
# INVALID_IP_ADDRESS, REQUEST_LIMIT_EXCEEDED, APPLICATION_IS_BLOCKED,
# SOURCE_NOT_AVAILABLE…), which come through as they are.
UNREACHABLE = "UNREACHABLE"      # DNS, connection, timeout
HTTP_ERROR = "HTTP_ERROR"        # a status other than 200 (a redirect included)
BAD_RESPONSE = "BAD_RESPONSE"    # not the JSON expected
TOO_LARGE = "TOO_LARGE"


class WargamingError(Exception):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail[:MAX_LOGGED]


# ── Settings ─────────────────────────────────────────────────────────────────

def _get(db: Session, key: str) -> Optional[str]:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    return row.value if row and row.value else None


def _put(db: Session, key: str, value: Optional[str]) -> None:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value


def application_id(db: Session) -> Optional[str]:
    return _get(db, KEY_APP_ID)


def realm(db: Session) -> str:
    value = _get(db, KEY_REALM)
    return value if value in REALMS else DEFAULT_REALM


def store(db: Session, app_id: Optional[str], realm_name: str) -> None:
    """In the caller's transaction."""
    _put(db, KEY_APP_ID, app_id)
    _put(db, KEY_REALM, realm_name)


# ── The API ──────────────────────────────────────────────────────────────────

def new_client(transport: Optional[httpx.BaseTransport] = None) -> httpx.Client:
    """One client per check or refresh. Tests hand it an httpx.MockTransport."""
    return httpx.Client(
        timeout=TIMEOUT_S,
        follow_redirects=False,
        limits=httpx.Limits(max_connections=1, max_keepalive_connections=1),
        transport=transport,
    )


def _call(client: httpx.Client, realm_name: str, params: dict) -> dict:
    """One POST; the decoded answer's `data` and `meta`, or WargamingError."""
    url = f"https://{REALMS[realm_name]}{SHIPS_PATH}"
    try:
        with client.stream("POST", url, data=params) as response:
            if response.status_code != 200:
                raise WargamingError(HTTP_ERROR, f"HTTP {response.status_code}")
            body = bytearray()
            for chunk in response.iter_bytes():
                body += chunk
                if len(body) > MAX_BODY_BYTES:
                    raise WargamingError(TOO_LARGE, f"more than {MAX_BODY_BYTES} bytes")
    except httpx.HTTPError as e:
        raise WargamingError(UNREACHABLE, f"{type(e).__name__}: {e}") from e
    try:
        answer = json.loads(bytes(body))
    except ValueError as e:
        raise WargamingError(BAD_RESPONSE, "not JSON") from e
    if not isinstance(answer, dict):
        raise WargamingError(BAD_RESPONSE, "not an object")
    if answer.get("status") == "error":
        # {"code": 407, "message": "INVALID_APPLICATION_ID", "field": …, "value": …}:
        # the name is in `message`, `code` is a number (seen live 2026-11-11).
        # `value` may echo the key: never read, never logged.
        error = answer.get("error") if isinstance(answer.get("error"), dict) else {}
        name, number = error.get("message"), error.get("code")
        name = name if isinstance(name, str) and _CODE_RE.fullmatch(name) else BAD_RESPONSE
        raise WargamingError(name, f"error {number}" if isinstance(number, int) else "")
    if answer.get("status") != "ok" or not isinstance(answer.get("data"), dict):
        raise WargamingError(BAD_RESPONSE, "no data")
    meta = answer.get("meta") if isinstance(answer.get("meta"), dict) else {}
    return {"data": answer["data"], "meta": meta}


def check_key(app_id: str, realm_name: str) -> Optional[str]:
    """One small call with this key; None when Wargaming accepts it, else
    the error code (Wargaming's own, or UNREACHABLE…)."""
    try:
        with new_client() as client:
            _call(client, realm_name, {
                "application_id": app_id, "fields": "name", "limit": "1", "page_no": "1",
            })
    except WargamingError as e:
        logger.warning("Wargaming: the key was refused or couldn't be checked: %s %s", e.code, e.detail)
        return e.code
    return None


def _ship(raw) -> Optional[dict]:
    """A ship's entry, bounded; None when it isn't one."""
    if not isinstance(raw, dict):
        return None
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    info: dict = {"label": name.strip()[:64]}
    tier = raw.get("tier")
    if isinstance(tier, int) and not isinstance(tier, bool) and 1 <= tier <= 15:
        info["tier"] = tier
    kind = raw.get("type")
    if isinstance(kind, str) and kind and len(kind) <= 32:
        info["class"] = kind
    nation = raw.get("nation")
    if isinstance(nation, str) and nation and len(nation) <= 32:
        info["nation"] = nation
    return info


def fetch_ships(app_id: str, realm_name: str) -> dict:
    """Every ship of the encyclopedia, {ship id as text: info}, page by page
    (MAX_PAGES, MAX_SHIPS at most). WargamingError on any failure."""
    ships: dict = {}
    with new_client() as client:
        page, pages = 1, 1
        while page <= min(pages, MAX_PAGES):
            answer = _call(client, realm_name, {
                "application_id": app_id, "fields": SHIP_FIELDS, "limit": str(PAGE_LIMIT), "page_no": str(page),
            })
            total = answer["meta"].get("page_total")
            if isinstance(total, int) and not isinstance(total, bool) and total > 0:
                pages = total
            for ship_id, raw in answer["data"].items():
                if len(ships) >= MAX_SHIPS:
                    return ships
                info = _ship(raw)
                if info is not None and isinstance(ship_id, str) and ship_id.isdigit() and len(ship_id) <= 20:
                    ships[ship_id] = info
            page += 1
    return ships


# ── The in-memory list ───────────────────────────────────────────────────────

@dataclass
class _State:
    ships: dict = field(default_factory=dict)  # replaced whole, never mutated
    configured: Optional[bool] = None  # None: not known yet (prepare() not run)
    loaded_at: Optional[float] = None  # monotonic
    loaded_at_utc: Optional[datetime] = None
    last_attempt: Optional[float] = None  # monotonic
    last_error: Optional[str] = None


_state = _State()
_lock = threading.Lock()
_worker: Optional[threading.Thread] = None


def _spawn(target: Callable[[], None]) -> threading.Thread:
    """Tests replace it to run the refresh in the calling thread."""
    thread = threading.Thread(target=target, name="lpm-wargaming", daemon=True)
    thread.start()
    return thread


def refreshing() -> bool:
    return _worker is not None and _worker.is_alive()


def start_refresh(force: bool = False) -> bool:
    """One background refresh, unless one is running or (without `force`)
    one was tried less than RETRY_S ago. Never blocks."""
    global _worker
    with _lock:
        if refreshing():
            return False
        now = time.monotonic()
        if not force and _state.last_attempt is not None and now - _state.last_attempt < RETRY_S:
            return False
        _state.last_attempt = now
        _worker = _spawn(_refresh_job)
        return True


def _refresh_job() -> None:
    with database.SessionLocal() as db:
        app_id, realm_name = application_id(db), realm(db)
    # The session is closed: nothing held across the network calls.
    if not app_id:
        _state.configured = False
        return
    _state.configured = True
    try:
        ships = fetch_ships(app_id, realm_name)
    except WargamingError as e:
        _state.last_error = e.code
        logger.warning("Wargaming: ship names not refreshed (%s realm): %s %s", realm_name, e.code, e.detail)
        return
    except Exception:  # never let the thread die silently
        _state.last_error = BAD_RESPONSE
        logger.exception("Wargaming: ship names not refreshed")
        return
    _state.ships = ships
    _state.loaded_at = time.monotonic()
    _state.loaded_at_utc = datetime.utcnow()
    _state.last_error = None
    logger.info("Wargaming: %d ship names loaded (%s realm)", len(ships), realm_name)


def forget(configured: Optional[bool] = None) -> None:
    """The key or the realm changed: what's in memory belongs to the old one."""
    _state.ships = {}
    _state.loaded_at = None
    _state.loaded_at_utc = None
    _state.last_attempt = None
    _state.last_error = None
    if configured is not None:
        _state.configured = configured


def prepare() -> None:
    """At startup: fetch the names behind if a key is set. Never raises."""
    try:
        with database.SessionLocal() as db:
            _state.configured = application_id(db) is not None
        if _state.configured:
            start_refresh(force=True)
    except Exception:
        logger.exception("Wargaming: couldn't read its settings at startup")


def ship_labels(kind: str, values: set) -> dict:
    """The tracked_games `labels` hook of World of Warships: {ship id: {label,
    tier, class, nation}} for the ids known, from memory. Starts a refresh
    behind when the list is missing, stale, or lacks one of the ids."""
    if kind != "pick" or not values:
        return {}
    ships = _state.ships
    found = {v: dict(ships[v]) for v in values if v in ships}
    if _state.configured:
        now = time.monotonic()
        stale = _state.loaded_at is None or now - _state.loaded_at >= MAX_AGE_S
        if stale or len(found) < len(values):
            start_refresh()
    return found


def status(db: Session) -> dict:
    """What the admin sees. Never the key."""
    return {
        "configured": application_id(db) is not None,
        "realm": realm(db),
        "realms": list(REALMS),
        "ships_known": len(_state.ships),
        "last_refresh_at": _state.loaded_at_utc,
        "last_error": _state.last_error,
        "refreshing": refreshing(),
    }
