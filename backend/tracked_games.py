"""Tracked games beyond LoL — the registry and the rules every game shares.

1.6.0, roadmap item 1.1 (the prerequisite of "Suivi jeux", phase 2). LoL keeps
its own stack (router_lol, lol_capture, lol_stats); every other game goes
through the generic tables (models.CapturedMatch…) and this module:

* **A registry entry per game** (`TrackedGame`): its key (the URL segment and
  the `tracking_<key>_enabled` flag), how a member is recognised among the
  players (their Steam link, or a game account typed on their profile), the
  stats it keeps and how they add up, its categories, and **a parser** that
  turns what the member's desktop app sends — the game's own data, untouched,
  like LoL's end-of-game block — into a `ParsedMatch`. Parsing on the server
  means a game's format can be fixed without a new desktop build.
* **Bounds** (`validate`): whatever a parser returns is checked here, so a
  forged or broken payload can't break the boards — a capture is declarative,
  as router_lol documents, but it can't be absurd.
* **Boards** (`player_boards`, `match_records`): derived on read from the
  stored lines, like lol_stats.

World of Warships was the first game in it (roadmap item 2.2, tracked_wows.py,
registered by main.py). Tests register games of their own.
Games are listed (GET /api/tracking/games) in registration order, which is the
"Suivi jeux" tab's order: register them in the order decided on 2026-11-02
(World of Warships, Counter-Strike 2, Rocket League, …).

Two things a game may need beyond a match id and its players (2.2):

* **No match id of its own** (`same_match_within_s` > 0). World of Warships'
  file has none, so its parser computes a `fingerprint` (a hash of what every
  player's file has in common) and reads the game's own start time
  (`source_started_at`, the sender's clock). Two members' apps sending the
  same battle compute the same fingerprint, but their clocks differ by a few
  seconds: router_tracking takes a match of that game with the same
  fingerprint and a start time within the window as the same match.
* **What each player played as** (`ParsedPlayer.pick`: a ship, later a hero or
  a car), stored as the game's own id. The game's `labels` hook turns ids into
  display labels on read; it answers only what it knows, never waits on the
  network, and a pick it doesn't know still shows (as its id).
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Iterable, Optional

from tournament_stats import MIN_MATCHES_FOR_RATE

KEY_RE = re.compile(r"^[a-z0-9]{2,16}$")
RESULTS = ("win", "loss", "draw")
IDENTITIES = ("steam", "account")

MAX_PLAYERS = 64
MAX_EXTERNAL_ID = 128
MAX_PLAYER_KEY = 128
MAX_NAME = 64
MAX_LABEL = 64          # mode, map
MAX_PICK = 64           # a ship's id, a hero's name
MAX_FINGERPRINT = 64
MAX_DURATION_S = 6 * 3600
MAX_TEAM = 99
MAX_SAME_MATCH_WINDOW_S = 3600
TOP_PICKS = 3           # a member's most played picks on the board


class CaptureError(ValueError):
    """The payload isn't a match this game's parser or the bounds accept."""


@dataclass(frozen=True)
class StatField:
    """One stat a game keeps per player and per match. `max` bounds a single
    match's value (a forged 10^9 can't top a board); `total`: summed per
    player (kills), else only averaged (a rating); `record`: the best
    single-match value is shown as a record."""
    key: str
    max: float
    kind: str = "int"  # "int" | "float"
    total: bool = True
    record: bool = False


@dataclass
class ParsedPlayer:
    player_key: str  # the game's identity, normalized: a SteamID64, "eu:nickname"
    name: str
    team: Optional[int] = None
    result: Optional[str] = None  # "win" | "loss" | "draw" | None when unknown
    stats: dict = field(default_factory=dict)
    # What the player played as, in the game's own words: a ship's id, a
    # hero's name. Labelled on read by the game's `labels` hook.
    pick: Optional[str] = None


@dataclass
class ParsedMatch:
    external_id: str
    players: list
    category: Optional[str] = None
    mode: Optional[str] = None
    map: Optional[str] = None
    duration_s: Optional[int] = None
    # A custom / private match: its unlinked players are kept, as in a LoL
    # custom game, so someone who links their account later gets it. In a
    # matchmade one, strangers are never stored.
    private: bool = False
    # Set by a parser for a match that must not count (a LoL-style remake).
    refused: Optional[str] = None
    # A game without a match id of its own (TrackedGame.same_match_within_s):
    # what every player's copy of the match has in common, hashed, and the
    # game's own start time in the sender's clock (naive). Used only to
    # recognise the same match sent twice.
    fingerprint: Optional[str] = None
    source_started_at: Optional[datetime] = None


@dataclass(frozen=True)
class TrackedGame:
    key: str
    name: str  # display name, and the catalog game it belongs to
    identity: str  # "steam": users.steam_id · "account": a GameAccount
    parse: Callable[[Any], ParsedMatch]
    stats: tuple = ()
    categories: tuple = ()
    # identity "account" only: the regions an account may name (empty: none
    # asked) and what an account name may look like.
    regions: tuple = ()
    account_pattern: str = r"^[\w .\-]{2,32}$"
    max_players: int = 32
    sort: str = "games"  # the boards' default order: "games", "win_rate" or a stat key
    # > 0: the game has no match id of its own. Its parser sets a fingerprint
    # and the game's start time (and external_id = windowed_external_id(…)),
    # and a match of this game with the same fingerprint, started within this
    # many seconds, is the same match (clock skew between the members' PCs,
    # a late retry).
    same_match_within_s: int = 0
    # labels(kind, values) -> {value: {"label": str, …extra}}, only for the
    # values it knows. kind is "pick" today (a map's could follow). Must not
    # block: it answers from what it has and may refresh behind.
    labels: Optional[Callable[[str, set], dict]] = None

    def stat(self, key: str) -> Optional[StatField]:
        return next((s for s in self.stats if s.key == key), None)


REGISTRY: dict[str, TrackedGame] = {}


# Fixed segments of router_tracking's routes: a game can't be called that.
RESERVED_KEYS = {"games", "accounts", "matches", "members", "wargaming"}


def register(game: TrackedGame) -> TrackedGame:
    if not KEY_RE.match(game.key) or game.key in RESERVED_KEYS:
        raise ValueError(f"tracked game key {game.key!r}: 2-16 lowercase letters or digits, not a route word")
    if game.identity not in IDENTITIES:
        raise ValueError(f"tracked game {game.key}: identity must be one of {IDENTITIES}")
    if game.sort not in ("games", "win_rate") and game.stat(game.sort) is None:
        raise ValueError(f"tracked game {game.key}: sort {game.sort!r} is not one of its stats")
    if not 1 <= game.max_players <= MAX_PLAYERS:
        raise ValueError(f"tracked game {game.key}: max_players 1-{MAX_PLAYERS}")
    window = game.same_match_within_s
    if isinstance(window, bool) or not isinstance(window, int) or not 0 <= window <= MAX_SAME_MATCH_WINDOW_S:
        raise ValueError(f"tracked game {game.key}: same_match_within_s 0-{MAX_SAME_MATCH_WINDOW_S}")
    REGISTRY[game.key] = game
    return game


def windowed_external_id(fingerprint: str, started_at: datetime) -> str:
    """The external_id of a match whose game has no id of its own: unique per
    fingerprint and start second (two members whose clocks agree send the
    same one; the window covers the others)."""
    return f"{fingerprint}:{started_at:%Y%m%d%H%M%S}"


def unregister(key: str) -> None:
    REGISTRY.pop(key, None)


def get(key: str) -> Optional[TrackedGame]:
    return REGISTRY.get(key)


def flag_key(key: str) -> str:
    """The app_settings key that switches a game's tracking on (default OFF)."""
    return f"tracking_{key}_enabled"


def account_key(name: str, region: Optional[str]) -> str:
    """How an in-game account is matched: case-insensitive, per region."""
    base = name.strip().lower()
    return f"{region}:{base}" if region else base


# ── Bounds ───────────────────────────────────────────────────────────────────

def _text(value: Any, limit: int, what: str, required: bool = False) -> Optional[str]:
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise CaptureError(f"{what} is missing")
        return None
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise CaptureError(f"{what} must be text")
    text = str(value).strip()
    if len(text) > limit:
        if required:
            raise CaptureError(f"{what} is too long")
        text = text[:limit]
    return text


def _number(value: Any, stat: StatField, what: str):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CaptureError(f"{what} must be a number")
    if value != value or value < 0 or value > stat.max:  # NaN, negative, absurd
        raise CaptureError(f"{what} is out of range")
    if stat.kind == "int":
        if value != int(value):
            raise CaptureError(f"{what} must be a whole number")
        return int(value)
    return round(float(value), 4)


def _identifier(value: Any, limit: int, what: str) -> Optional[str]:
    """An id-like text (a pick, a fingerprint): too long is refused rather
    than cut — two different ids cut to the same one would merge."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise CaptureError(f"{what} must be text")
    text = str(value).strip()
    if len(text) > limit:
        raise CaptureError(f"{what} is too long")
    return text


def _start_time(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if not isinstance(value, datetime):
        raise CaptureError("the match's start time must be a date and time")
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value.replace(microsecond=0)


def validate(game: TrackedGame, match: ParsedMatch) -> ParsedMatch:
    """The parsed match, bounded and normalized; CaptureError otherwise."""
    if match.refused:
        raise CaptureError(match.refused)
    external_id = _text(match.external_id, MAX_EXTERNAL_ID, "match id", required=True)
    fingerprint = _identifier(match.fingerprint, MAX_FINGERPRINT, "match fingerprint")
    started_at = _start_time(match.source_started_at)
    if game.same_match_within_s and (fingerprint is None or started_at is None):
        raise CaptureError("this game's matches need a fingerprint and a start time")
    if not isinstance(match.players, list) or not match.players:
        raise CaptureError("a match needs its players")
    if len(match.players) > game.max_players:
        raise CaptureError(f"at most {game.max_players} players")
    category = match.category
    if game.categories:
        if category not in game.categories:
            raise CaptureError(f"category must be one of {', '.join(game.categories)}")
    else:
        category = None
    duration = match.duration_s
    if duration is not None:
        if isinstance(duration, bool) or not isinstance(duration, int) or not 0 <= duration <= MAX_DURATION_S:
            raise CaptureError("duration is out of range")

    players, seen = [], set()
    for i, p in enumerate(match.players):
        what = f"player {i + 1}"
        key = _text(p.player_key, MAX_PLAYER_KEY, f"{what}'s id", required=True)
        if key in seen:
            raise CaptureError(f"{what} appears twice")
        seen.add(key)
        team = p.team
        if team is not None and (isinstance(team, bool) or not isinstance(team, int) or not 0 <= team <= MAX_TEAM):
            raise CaptureError(f"{what}'s team is out of range")
        if p.result is not None and p.result not in RESULTS:
            raise CaptureError(f"{what}'s result must be win, loss or draw")
        if not isinstance(p.stats, dict):
            raise CaptureError(f"{what}'s stats must be an object")
        stats = {}
        for name, value in p.stats.items():
            stat = game.stat(name)
            if stat is None:
                continue  # a stat this game doesn't keep: dropped, not stored
            stats[name] = _number(value, stat, f"{what}'s {name}")
        players.append(ParsedPlayer(
            player_key=key, name=_text(p.name, MAX_NAME, f"{what}'s name") or key[:MAX_NAME],
            team=team, result=p.result, stats=stats,
            pick=_identifier(p.pick, MAX_PICK, f"{what}'s pick"),
        ))
    return ParsedMatch(
        external_id=external_id, players=players, category=category,
        mode=_text(match.mode, MAX_LABEL, "mode"), map=_text(match.map, MAX_LABEL, "map"),
        duration_s=duration, private=bool(match.private),
        fingerprint=fingerprint, source_started_at=started_at,
    )


# ── Boards (derived on read) ─────────────────────────────────────────────────

@dataclass
class PlayerBoard:
    user_id: int
    games: int = 0
    wins: int = 0
    losses: int = 0
    draws: int = 0
    totals: dict = field(default_factory=dict)  # stat key -> sum over the games that report it
    counts: dict = field(default_factory=dict)  # stat key -> how many games reported it
    # pick -> games played with it, and the latest match it was played in (the
    # tie-break: the more recent first). One entry per pick this member played,
    # so as many as the game has ships or heroes at most; only TOP_PICKS leave.
    picks: Counter = field(default_factory=Counter)
    pick_last: dict = field(default_factory=dict)

    def top_picks(self, n: int = TOP_PICKS) -> list:
        """[(pick, games)] — the n most played, the most recently played first
        on a tie."""
        ranked = sorted(self.picks.items(), key=lambda kv: (-kv[1], -self.pick_last[kv[0]], kv[0]))
        return ranked[:n]

    @property
    def decided(self) -> int:
        return self.wins + self.losses + self.draws

    @property
    def win_rate(self) -> Optional[float]:
        # Same rule as tournaments and LoL: a rate over one or two games is
        # noise, and a game whose result the source didn't give doesn't count.
        if self.decided < MIN_MATCHES_FOR_RATE:
            return None
        return self.wins / self.decided

    def average(self, key: str) -> Optional[float]:
        n = self.counts.get(key, 0)
        return self.totals[key] / n if n else None


def player_boards(game: TrackedGame, lines: Iterable[Any]) -> list:
    """One board per linked player (unclaimed lines have nobody to belong
    to yet), in the game's default order, then most games, then user id."""
    boards: dict[int, PlayerBoard] = {}
    for line in lines:
        if line.user_id is None:
            continue
        b = boards.setdefault(line.user_id, PlayerBoard(user_id=line.user_id))
        b.games += 1
        if line.result == "win":
            b.wins += 1
        elif line.result == "loss":
            b.losses += 1
        elif line.result == "draw":
            b.draws += 1
        pick = getattr(line, "pick", None)
        if pick:
            b.picks[pick] += 1
            b.pick_last[pick] = max(b.pick_last.get(pick, 0), line.match_id or 0)
        for key, value in (line.stats or {}).items():
            if game.stat(key) is None:
                continue
            b.totals[key] = b.totals.get(key, 0) + value
            b.counts[key] = b.counts.get(key, 0) + 1

    def order(b: PlayerBoard):
        if game.sort == "games":
            first = b.games
        elif game.sort == "win_rate":
            first = b.win_rate if b.win_rate is not None else -1
        else:
            stat = game.stat(game.sort)
            value = b.totals.get(game.sort) if stat.total else b.average(game.sort)
            first = value if value is not None else -1
        return (-first, -b.games, b.user_id)

    return sorted(boards.values(), key=order)


def match_records(game: TrackedGame, lines: Iterable[Any]) -> dict:
    """The best single-match line per record stat, among linked players. A
    tie keeps the earliest match — whoever set it first."""
    best: dict[str, Any] = {}
    for line in sorted((ln for ln in lines if ln.user_id is not None), key=lambda ln: ln.match_id):
        for stat in game.stats:
            if not stat.record:
                continue
            value = (line.stats or {}).get(stat.key)
            if value and (stat.key not in best or value > best[stat.key].stats[stat.key]):
                best[stat.key] = line
    return best
