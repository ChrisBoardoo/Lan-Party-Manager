"""Web Push (1.6.0, roadmap piste M): LPM's notifications on a phone's home
screen, or in a desktop browser, while the app is closed.

How a push travels:
- add_activity() with a recipient (activity.py) and a new announcement
  (router_announcements.py) hold a job on the *session* (queue_activity,
  queue_announcement). It leaves only once that session commits (after_commit
  below); a rollback, or a session closed without a commit, drops it. Nothing
  is held while the admin switch `push_enabled` is off.
- After the commit the job goes into one bounded in-process queue
  (QUEUE_MAX): when it's full the job is dropped and logged, a request never
  waits on push.
- One daemon thread empties it. It looks up the recipients' devices, encrypts
  the payload for each one (RFC 8291 aes128gcm, http_ece), signs a VAPID token
  (RFC 8292, py_vapid) and POSTs it to the device's push service with httpx:
  SEND_TIMEOUT_S, redirects not followed. A 404 or 410 means the browser
  dropped the subscription, and its row goes.

The server POSTs to a URL a browser handed it, so that URL must belong to a
known push service (endpoint_error). Without the list, any member could make
the Pi send requests into its own network (SSRF).

The VAPID key pair is generated at the first start into data/
(VAPID_KEY_FILE), like auth's secret_key: a file, so a copy of the database
never carries it, and only the public key ever leaves the server. A new key
pair orphans every subscription (push services refuse a token signed by
another key): each device then turns notifications on again.
"""
import base64
import binascii
import json
import logging
import os
import queue
import re
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from email.utils import parseaddr
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import urlsplit

import http_ece
import httpx
import py_vapid
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import event
from sqlalchemy.orm import Session

import database
from models import PushSubscription, User
from router_settings import get_setting, is_feature_enabled

logger = logging.getLogger(__name__)

# Next to the database and secret_key, on the same persisted volume. Not in the
# in-app backups (lanparty.db and uploads/ only): back up the data/ folder.
VAPID_KEY_FILE = os.getenv("VAPID_PRIVATE_KEY_FILE", os.path.join("data", "vapid_private_key.pem"))

QUEUE_MAX = 500           # jobs waiting for the sender thread; beyond, dropped and logged
SEND_TIMEOUT_S = 10.0     # httpx timeout of one push (each of connect, write, read)
MAX_PER_USER = 10         # devices per member; a new one past it pushes out the oldest
JOB_DEVICES_MAX = 1000    # devices one job reaches at most (an announcement: the whole crew)
PAYLOAD_MAX_BYTES = 3 * 1024  # JSON before encryption; push services take 4 KB encrypted
BODY_MAX_CHARS = 200
ENDPOINT_MAX_CHARS = 2048  # WNS endpoints carry a long token; FCM's are ~200 characters
USER_AGENT_MAX_CHARS = 160
TTL_S = 24 * 3600         # how long a push service keeps a push for a device that's offline
TEST_TTL_S = 10 * 60      # a test that arrives hours later only confuses
TITLE = "LAN Party Manager"
# A VAPID token's `exp`: Apple refuses more than a day, and asks not to sign a
# new one more than once an hour. Signed again an hour before it runs out.
VAPID_TOKEN_LIFETIME_S = 12 * 3600
# VAPID's `sub` when the instance has neither an https app_base_url nor a mail
# sender address (vapid_subject): a URL push services accept. Setting
# app_base_url makes it the instance's own.
FALLBACK_SUBJECT = "https://lanpartymanager.com"

# ── Endpoints ─────────────────────────────────────────────────────────────────
# The push services browsers subscribe with, checked 2026-11-10:
# - fcm.googleapis.com: Chrome, Edge on Android, Opera, Samsung Internet, Brave
#   (paths /fcm/send/… and /wp/…, Chromium's push_messaging_constants.cc);
# - updates.push.services.mozilla.com: Firefox, desktop and Android (/wpush/v1|v2/…);
# - *.push.apple.com: Safari on macOS 13+, home-screen apps on iOS/iPadOS 16.4+
#   (web.push.apple.com today; Apple's documentation says to allow *.push.apple.com);
# - *.notify.windows.com: Edge on Windows (WNS, wns2-<region>.notify.windows.com).
# android.googleapis.com (GCM) is left out: Google shut it down in 2019.
PUSH_HOSTS = frozenset({"fcm.googleapis.com", "updates.push.services.mozilla.com"})
PUSH_HOST_SUFFIXES = (".push.apple.com", ".notify.windows.com")
_DNS_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
# Never in a push service's URL; a backslash or a quote is how a parser is fooled.
_BAD_URL_CHARS = frozenset('\\"<>^`{|}')


def endpoint_error(endpoint) -> Optional[str]:
    """Why `endpoint` can't be pushed to, or None when it's an https URL of a
    known push service. Only the host is checked, never resolved: user info
    ("fcm.googleapis.com@evil.example"), another port, a trailing dot or a
    look-alike ("fcm.googleapis.com.evil.example") are all refused."""
    if not isinstance(endpoint, str) or not endpoint:
        return "the endpoint is missing"
    if len(endpoint) > ENDPOINT_MAX_CHARS:
        return "the endpoint is too long"
    if not endpoint.isascii() or any(c <= " " or c == "\x7f" or c in _BAD_URL_CHARS for c in endpoint):
        return "the endpoint has characters a push service URL doesn't"
    try:
        parts = urlsplit(endpoint)
        port = parts.port
    except ValueError:
        return "the endpoint is not a URL"
    if parts.scheme != "https":
        return "the endpoint must be an https URL"
    host = parts.hostname or ""
    if "@" in parts.netloc or port not in (None, 443) or parts.netloc.lower() not in (host, f"{host}:443"):
        return "the endpoint must name a push service's host, nothing else"
    if parts.fragment:
        return "the endpoint must not have a fragment"
    if host in PUSH_HOSTS:
        return None
    for suffix in PUSH_HOST_SUFFIXES:
        if host.endswith(suffix):
            labels = host[: -len(suffix)].split(".")
            if all(_DNS_LABEL.fullmatch(label) for label in labels):
                return None
    return "the endpoint is not a known push service (Google FCM, Mozilla, Apple, Microsoft WNS)"


# ── Keys of a subscription ────────────────────────────────────────────────────
_B64URL = re.compile(r"[A-Za-z0-9_-]+={0,2}")


def b64url_decode(value: str) -> bytes:
    """Base64url, padded or not (browsers send it without), strictly: any
    other character is an error rather than skipped."""
    if not isinstance(value, str) or not _B64URL.fullmatch(value):
        raise ValueError("not base64url")
    value = value.rstrip("=")
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def keys_error(p256dh: str, auth: str) -> Optional[str]:
    """Why a subscription's keys can't be encrypted to, or None. Checked once,
    when the browser sends them, rather than at every push."""
    try:
        point = b64url_decode(p256dh)
        secret = b64url_decode(auth)
    except (ValueError, binascii.Error):
        return "keys.p256dh and keys.auth must be base64url"
    if len(secret) != 16:
        return "keys.auth must be 16 bytes"
    if len(point) != 65 or point[0] != 4:
        return "keys.p256dh must be an uncompressed P-256 point"
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)
    except ValueError:
        return "keys.p256dh is not a point of the P-256 curve"
    return None


# ── VAPID ─────────────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class VapidKeys:
    private_key: ec.EllipticCurvePrivateKey
    # base64url of the uncompressed point: the browser's applicationServerKey
    public_key: str


_vapid: Optional[VapidKeys] = None
_vapid_lock = threading.Lock()


def vapid_keys() -> VapidKeys:
    """The instance's VAPID key pair, read from VAPID_KEY_FILE and generated
    there the first time (prepare() does it at startup)."""
    global _vapid
    with _vapid_lock:
        if _vapid is None:
            _vapid = _load_or_create(Path(VAPID_KEY_FILE))
        return _vapid


def _load_or_create(path: Path) -> VapidKeys:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        key = ec.generate_private_key(ec.SECP256R1())
        pem = key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
        try:
            # Readable by the app's own user only, as auth's secret_key.
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass  # created between the exists() check and here: read that one
        else:
            with os.fdopen(fd, "wb") as f:
                f.write(pem)
            logger.warning(
                "Web Push: generated the VAPID key pair in %s. Keep that file with the database: "
                "a new one means every device has to turn notifications on again.", path,
            )
    try:
        key = serialization.load_pem_private_key(path.read_bytes(), password=None)
    except ValueError as e:
        raise RuntimeError(
            f"{path} is not a readable private key ({e}). Delete it to have a new key pair "
            "generated: every device then has to turn notifications on again."
        ) from e
    if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
        raise RuntimeError(f"{path} is not a P-256 key. Delete it to have a new key pair generated.")
    point = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return VapidKeys(private_key=key, public_key=b64url_encode(point))


def prepare() -> None:
    """At startup: the key pair exists from the first start, so a backup of
    data/ taken before anyone subscribes already holds it. Never raises: push
    is optional, and a broken key file mustn't keep the rest of LPM down (the
    public-key route answers 503 and says to read this log)."""
    try:
        vapid_keys()
    except Exception:
        logger.exception("Web Push: the VAPID key pair in %s can't be used", VAPID_KEY_FILE)


_EMAIL = re.compile(r"[^@\s<>\"]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")


def vapid_subject(db: Session) -> str:
    """VAPID's `sub`, the contact push services may use about this sender:
    the https origin of app_base_url, else the mail sender address
    (smtp_from_address) as a mailto:, else FALLBACK_SUBJECT. Only an origin
    (py_vapid refuses a path or a port there), and https only: Apple answers
    BadJwtToken to anything else."""
    base = (get_setting(db, "app_base_url") or "").strip()
    try:
        parts = urlsplit(base)
        host = parts.hostname
    except ValueError:
        host = None
    else:
        if parts.scheme == "https" and host and "." in host:
            return f"https://{host}"
    address = parseaddr(get_setting(db, "smtp_from_address") or "")[1]
    if _EMAIL.fullmatch(address):
        return f"mailto:{address}"
    return FALLBACK_SUBJECT


# (audience, subject) -> (Authorization header, when to sign a new one).
# Touched by the sender thread only; at most a few audiences (one per WNS region).
_tokens: dict = {}


def _authorization(audience: str, subject: str) -> str:
    now = time.time()
    cached = _tokens.get((audience, subject))
    if cached and cached[1] > now:
        return cached[0]
    if len(_tokens) >= 64:
        _tokens.clear()
    vapid = py_vapid.Vapid02(vapid_keys().private_key)
    claims = {"aud": audience, "sub": subject, "exp": int(now) + VAPID_TOKEN_LIFETIME_S}
    try:
        header = vapid.sign(claims)["Authorization"]
    except py_vapid.VapidException:
        # A subject py_vapid finds malformed (an odd smtp_from_address): the
        # fallback rather than no push at all.
        header = vapid.sign({**claims, "sub": FALLBACK_SUBJECT})["Authorization"]
    _tokens[(audience, subject)] = (header, now + VAPID_TOKEN_LIFETIME_S - 3600)
    return header


# ── What a notification says ──────────────────────────────────────────────────
def _cut(text: str, limit: int = BODY_MAX_CHARS) -> str:
    text = (text or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def activity_body(actor: Optional[str], description: str) -> str:
    """The feed's own reading, "<actor> <description>", for a description
    written to follow a name ("mentioned you in…", "offered you a card
    trade"). One that is a sentence of its own ("Your next LAN is about to
    start…", "Cloud backup failed…", "3 trophy votes still waiting…") stands
    alone: "boss Cloud backup failed" reads like a bug."""
    description = (description or "").strip()
    if actor and description[:1].islower():
        return _cut(f"{actor} {description}")
    return _cut(description)


def url_for(action: str, entity_type: Optional[str], entity_id: Optional[int]) -> str:
    """The screen a tapped notification opens, from what the activity is
    about. Frontend routes (frontend/src/App.tsx); the nearest page when the
    item has none of its own. sw.js only ever opens a path of the app."""
    if action in ("trophy_vote_open", "trophy_vote_nudge"):
        return "/"  # the Hub's vote banner (the ballot also pops up on any page)
    if action == "cloud_backup_failed":
        return "/settings"
    if entity_type in ("event", "lan_event") and entity_id:
        return f"/events/{int(entity_id)}"  # stay, treasury, countdown: the event's page
    if entity_type == "chat_message":
        return "/craving-chat"
    if entity_type == "card_trade":
        return "/collection#trades"  # CollectionPage opens its trades tab on this hash
    if entity_type == "card":
        return "/collection"
    if entity_type == "tournament" and entity_id:
        return f"/tournaments/{int(entity_id)}/bracket"
    if entity_type == "duel":
        return f"/duels/{int(entity_id)}" if entity_id else "/minigames"
    return {
        "match": "/tournaments",
        "media": "/media",
        "schedule_block": "/planning",
        "prize": "/prizes",
        "live_stream": "/streams",
    }.get(entity_type or "", "/")


def tag_for(action: str, entity_id: Optional[int]) -> str:
    """The notification's tag: a newer push with the same tag replaces the
    older one on the device (sw.js rings again). One per action and item, so
    the J-7 countdown makes way for the J-1, and two mentions stay two."""
    return f"{action}-{entity_id}" if entity_id is not None else action


def encode_payload(title: str, body: str, url: str, tag: str) -> bytes:
    """What sw.js receives, decrypted: {title, body, url, tag}, UTF-8 JSON of
    PAYLOAD_MAX_BYTES at most."""
    data = {"title": title, "body": body, "url": url, "tag": tag}
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(raw) > PAYLOAD_MAX_BYTES and data["body"]:
        data["body"] = _cut(data["body"], len(data["body"]) // 2)
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return raw


def encrypt(payload: bytes, p256dh: str, auth: str) -> bytes:
    """RFC 8291: a fresh sender key per message, aes128gcm, one record."""
    return http_ece.encrypt(
        payload,
        salt=os.urandom(16),
        private_key=ec.generate_private_key(ec.SECP256R1()),
        dh=b64url_decode(p256dh),
        auth_secret=b64url_decode(auth),
        version="aes128gcm",
    )


# ── Jobs held on the session until it commits ─────────────────────────────────
@dataclass(frozen=True)
class Job:
    # "user": one member's devices (user_id). "announcements": every device
    # that opted in, except the author's (user_id).
    audience: str
    user_id: Optional[int]
    # Set for an activity: its actor's name goes in front of `text` when the
    # text reads after a name (activity_body). None: `text` is the body.
    actor_id: Optional[int]
    text: str
    url: str
    tag: str
    ttl: int


_PENDING = "lpm_push_pending"
_ENABLED = "lpm_push_enabled"


def _push_on(db: Session) -> bool:
    """push_enabled, read once per transaction: a LAN-wide notification adds
    one activity per attendee, not one settings query each."""
    on = db.info.get(_ENABLED)
    if on is None:
        on = db.info[_ENABLED] = is_feature_enabled(db, "push")
    return on


def _hold(db: Session, job: Job) -> None:
    pending = db.info.setdefault(_PENDING, [])
    if len(pending) >= QUEUE_MAX:
        _note_dropped("a transaction")
        return
    pending.append(job)


def queue_activity(
    db: Session, *, recipient_user_id: int, actor_id: int, action: str, description: str,
    entity_type: Optional[str], entity_id: Optional[int],
) -> None:
    """An addressed activity (add_activity with a recipient) as a push to the
    recipient's devices, once `db` commits."""
    if not _push_on(db):
        return
    _hold(db, Job(
        audience="user", user_id=recipient_user_id, actor_id=actor_id, text=description,
        url=url_for(action, entity_type, entity_id), tag=tag_for(action, entity_id), ttl=TTL_S,
    ))


def queue_announcement(db: Session, announcement) -> None:
    """A crew announcement as a push to every device that opted in to them,
    the author's left out, once `db` commits."""
    if not _push_on(db):
        return
    _hold(db, Job(
        audience="announcements", user_id=announcement.created_by, actor_id=None,
        text=announcement.message, url="/", tag=f"announcement-{announcement.id}", ttl=TTL_S,
    ))


def queue_warmup_alert(db: Session, *, creator_id: int, session_id: int, text: str) -> None:
    """Broadcast a new WAN Warmup alert to opted-in members AND confirm to the creator."""
    if not _push_on(db):
        return
    # Everyone else who opted in to crew announcements
    _hold(db, Job(
        audience="announcements", user_id=creator_id, actor_id=None,
        text=text, url="/", tag=f"warmup-{session_id}", ttl=TTL_S,
    ))
    # Echo back to the creator's own push-enabled devices so they have visual confirmation it went out
    _hold(db, Job(
        audience="user", user_id=creator_id, actor_id=None,
        text=text, url="/", tag=f"warmup-{session_id}", ttl=TTL_S,
    ))


def queue_warmup_reminder(db: Session, *, user_id: int, session_id: int, text: str) -> None:
    """Remind an attendee 15 minutes before their WAN Warmup starts."""
    if not _push_on(db):
        return
    _hold(db, Job(
        audience="user", user_id=user_id, actor_id=None,
        text=text, url="/", tag=f"warmup-rem-{session_id}", ttl=1800,
    ))


def queue_achievement(
    db: Session, *, user_id: int, code: str, xp: int = 0, times_earned: int = 1, tier: int = 1,
) -> None:
    """Send an achievement unlocked Web Push directly to the player's devices (no actor prefix)."""
    if not _push_on(db):
        return
    label = code.replace("_", " ").title()
    suffix = f" (×{times_earned})" if times_earned > 1 else (f" (Tier {tier})" if tier > 1 else "")
    xp_part = f" · +{xp} XP" if xp > 0 and is_feature_enabled(db, "xp") else ""
    _hold(db, Job(
        audience="user",
        user_id=user_id,
        actor_id=None,
        text=f"🏆 {label}{suffix}{xp_part}",
        url="/profile#achievements",
        tag=f"ach-{code}-{times_earned}-{tier}",
        ttl=TTL_S,
    ))


def make_test_job(user_id: int) -> Job:
    """POST /api/push/test: a notification to the member's own devices."""
    return Job(
        audience="user", user_id=user_id, actor_id=None,
        text="Test notification: this device gets LPM's notifications. / "
             "Notification de test : cet appareil reçoit les notifications de LPM.",
        url="/profile", tag="lpm-test", ttl=TEST_TTL_S,
    )


def _forget(session: Session) -> None:
    session.info.pop(_PENDING, None)
    session.info.pop(_ENABLED, None)


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    if session.in_nested_transaction():
        return  # a SAVEPOINT released: the outer transaction decides
    jobs = session.info.pop(_PENDING, None)
    session.info.pop(_ENABLED, None)
    for job in jobs or ():
        enqueue(job)


@event.listens_for(Session, "after_transaction_end")
def _after_transaction_end(session: Session, transaction) -> None:
    # The outermost transaction ended without a commit (a rollback, a failed
    # commit, a session closed with its work unsaved): what it held is dropped
    # with its rows. After a commit, after_commit has already taken the jobs.
    if transaction.parent is None:
        _forget(session)


# ── The queue and its one sender thread ───────────────────────────────────────
_queue: "queue.Queue[Job]" = queue.Queue(maxsize=QUEUE_MAX)
_worker: Optional[threading.Thread] = None
_worker_lock = threading.Lock()
_dropped = 0
_dropped_logged_at = 0.0


def _note_dropped(where: str) -> None:
    """A push dropped because a bound was reached: logged at most once a
    minute, with the count, so a burst can't flood the container's log."""
    global _dropped, _dropped_logged_at
    _dropped += 1
    now = time.monotonic()
    if now - _dropped_logged_at >= 60 or _dropped == 1:
        _dropped_logged_at = now
        logger.warning("Web Push: %s is full (%d max), a push was dropped (%d dropped since start)",
                       where, QUEUE_MAX, _dropped)


def enqueue(job: Job) -> bool:
    """Hand a job to the sender thread; never blocks. False when the queue is
    full (the job is dropped and logged)."""
    _start_worker()
    try:
        _queue.put_nowait(job)
    except queue.Full:
        _note_dropped("the queue")
        return False
    return True


def _start_worker() -> None:
    global _worker
    if _worker is not None and _worker.is_alive():
        return
    with _worker_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_run, name="lpm-push-sender", daemon=True)
            _worker.start()


def wait_idle(timeout: float = 5.0) -> bool:
    """True once every queued job has been handled, False after `timeout` s."""
    deadline = time.monotonic() + timeout
    with _queue.all_tasks_done:
        while _queue.unfinished_tasks:
            left = deadline - time.monotonic()
            if left <= 0:
                return False
            _queue.all_tasks_done.wait(left)
    return True


def new_client(transport: Optional[httpx.BaseTransport] = None) -> httpx.Client:
    """The sender's HTTP client, one for the thread's life: its connections to
    FCM, Mozilla… are reused, at most 4 of them. A redirect is not followed:
    a push service doesn't send one, and following it would lead anywhere."""
    return httpx.Client(
        timeout=SEND_TIMEOUT_S,
        follow_redirects=False,
        limits=httpx.Limits(max_connections=4, max_keepalive_connections=2),
        transport=transport,
    )


def _run() -> None:
    client: Optional[httpx.Client] = None
    while True:
        job = _queue.get()
        try:
            if client is None:
                client = new_client()
            _deliver(job, client)
        except Exception:
            logger.exception("Web Push: a job failed")
        finally:
            _queue.task_done()


Target = Tuple[int, str, str, str]  # id, endpoint, p256dh, auth


def _targets(db: Session, job: Job) -> List[Target]:
    q = (
        db.query(PushSubscription.id, PushSubscription.endpoint, PushSubscription.p256dh, PushSubscription.auth)
        .join(User, User.id == PushSubscription.user_id)
        .filter(User.is_active.is_(True), User.deleted_at.is_(None), PushSubscription.kind == "webpush")
    )
    if job.audience == "user":
        q = q.filter(PushSubscription.user_id == job.user_id)
    else:
        q = q.filter(PushSubscription.announcements.is_(True))
        if job.user_id is not None:
            q = q.filter(PushSubscription.user_id != job.user_id)
    return [tuple(row) for row in q.order_by(PushSubscription.id).limit(JOB_DEVICES_MAX).all()]


def _deliver(job: Job, client: httpx.Client) -> None:
    with database.SessionLocal() as db:
        if not is_feature_enabled(db, "push"):
            return  # switched off since the job was queued
        targets = _targets(db, job)
        if not targets:
            return
        body = _cut(job.text)
        if job.actor_id is not None:
            actor = db.get(User, job.actor_id)
            body = activity_body(actor.username if actor else None, job.text)
        subject = vapid_subject(db)
    # The session is closed: no read transaction held across the network
    # calls (it would keep SQLite from checkpointing its WAL meanwhile).
    payload = encode_payload(TITLE, body, job.url, job.tag)
    delivered: List[int] = []
    gone: List[Tuple[int, str]] = []
    for sub_id, endpoint, p256dh, auth in targets:
        outcome = _send(client, endpoint, p256dh, auth, payload, subject, job.ttl)
        if outcome == "ok":
            delivered.append(sub_id)
        elif outcome == "gone":
            gone.append((sub_id, endpoint))
    if not (delivered or gone):
        return
    with database.SessionLocal() as db:
        for sub_id, endpoint in gone:
            # The endpoint too: SQLite may have handed a deleted row's id to
            # a newer subscription meanwhile.
            db.query(PushSubscription).filter(
                PushSubscription.id == sub_id, PushSubscription.endpoint == endpoint
            ).delete(synchronize_session=False)
        if delivered:
            db.query(PushSubscription).filter(PushSubscription.id.in_(delivered)).update(
                {PushSubscription.last_used_at: datetime.utcnow()}, synchronize_session=False
            )
        db.commit()


def _send(client: httpx.Client, endpoint: str, p256dh: str, auth: str, payload: bytes, subject: str,
          ttl: int) -> str:
    """One push to one device: "ok", "gone" (the subscription is dead, drop
    it) or "failed" (logged, kept). The endpoint is only logged by its host:
    the URL itself is what lets anyone push to that device."""
    problem = endpoint_error(endpoint)
    host = (urlsplit(endpoint).hostname if not problem else None) or "?"
    if problem:
        logger.warning("Web Push: a stored endpoint is refused (%s), its subscription is dropped", problem)
        return "gone"
    try:
        content = encrypt(payload, p256dh, auth)
    except (ValueError, binascii.Error, http_ece.ECEException):
        logger.warning("Web Push: the keys of a subscription on %s can't be used, it is dropped", host)
        return "gone"
    headers = {
        "Authorization": _authorization(f"https://{host}", subject),
        "TTL": str(ttl),
        # Delivered now, not when the phone next wakes up on its own.
        "Urgency": "high",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
    }
    try:
        status, detail = post(client, endpoint, content, headers)
    except httpx.HTTPError as e:
        logger.warning("Web Push to %s failed: %s", host, type(e).__name__)
        return "failed"
    if 200 <= status < 300:
        return "ok"
    if status in (404, 410):
        logger.info("Web Push: %s says a subscription is gone (HTTP %d), it is dropped", host, status)
        return "gone"
    logger.warning("Web Push to %s refused: HTTP %d %s", host, status, detail)
    return "failed"


def post(client: httpx.Client, endpoint: str, content: bytes, headers: dict) -> Tuple[int, str]:
    """The one network call (tests replace it). A redirect is not followed,
    it's an error; at most 512 bytes of the answer are read, for the log."""
    with client.stream("POST", endpoint, content=content, headers=headers) as response:
        detail = b""
        for chunk in response.iter_bytes():
            detail += chunk
            if len(detail) >= 512:
                break
        return response.status_code, detail[:512].decode("utf-8", "replace").strip()


# ── Accounts ──────────────────────────────────────────────────────────────────
def remove_devices(db: Session, user_id: int) -> int:
    """Every device of a member, removed with their account (deactivation,
    deletion), in the caller's transaction. A job already queued for them
    finds no device left; the sender also skips inactive accounts."""
    return (
        db.query(PushSubscription)
        .filter(PushSubscription.user_id == user_id)
        .delete(synchronize_session=False)
    )
