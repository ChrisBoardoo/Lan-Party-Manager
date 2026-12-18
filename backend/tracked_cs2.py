"""Counter-Strike 2 tracking, via Valve Game State Integration (GSI).

Only finished matches (``map.phase == "gameover"``) are accepted. Bots have no
64-bit Steam ID (``7656119…``) and are skipped before anything is stored. When
two crew members play in the same lobby and GSI provides ``allplayers``, both
compute the same fingerprint from mode, map, score and human Steam IDs so the
match is kept once under ``same_match_within_s``. When CS2 hides ``allplayers``
during a live matchmaking game, the parser falls back to ``player`` only when it
matches ``provider.steamid`` so a dead spectator's screen never steals someone
else's scoreboard.
"""
from datetime import datetime, timezone
import hashlib
import re
from typing import Any, Optional

import tracked_games
from tracked_games import CaptureError, ParsedMatch, ParsedPlayer, StatField, TrackedGame

KEY = "cs2"
NAME = "Counter-Strike 2"

CATEGORIES = ("competitive", "scrimcomp2v2", "casual", "deathmatch", "custom", "other")
SAME_MATCH_WITHIN_S = 180
MAX_RAW_PLAYERS = 64
MAX_SCORE = 1000
FINGERPRINT_CHARS = 32
MIN_TIMESTAMP = 1_400_000_000  # 2014-05-13
MAX_TIMESTAMP = 4_102_444_800  # 2100-01-01

_STEAMID64_RE = re.compile(r"^7656119\d{10}$")
_CODE_RE = re.compile(r"^[A-Za-z0-9_.\-/]{1,64}$")

STATS = (
    StatField("kills", max=200, kind="int", total=True, record=True),
    StatField("deaths", max=200, kind="int", total=True, record=False),
    StatField("assists", max=200, kind="int", total=True, record=False),
    StatField("mvps", max=100, kind="int", total=True, record=True),
    StatField("score", max=1000, kind="int", total=True, record=True),
    StatField("kda", max=200.0, kind="float", total=False, record=True),
)


def _steamid64(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text if _STEAMID64_RE.match(text) else None


def _nonneg_int(value: Any, what: str, maximum: int = MAX_SCORE) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= maximum:
        raise CaptureError(f"{what} must be a non-negative whole number")
    return value


def _started_at(provider: Any) -> datetime:
    if not isinstance(provider, dict):
        raise CaptureError("CS2 payload is missing provider metadata")
    appid = provider.get("appid")
    if appid is not None and (isinstance(appid, bool) or appid != 730):
        raise CaptureError("Not a Counter-Strike 2 payload")
    ts = provider.get("timestamp")
    if isinstance(ts, bool) or not isinstance(ts, (int, float)) or not MIN_TIMESTAMP <= ts <= MAX_TIMESTAMP:
        raise CaptureError("CS2 payload has no valid timestamp")
    return datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None, microsecond=0)


def _map_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or not _CODE_RE.match(value.strip()):
        raise CaptureError("CS2 map name is missing or invalid")
    name = value.strip().rsplit("/", 1)[-1]
    if not name or len(name) > tracked_games.MAX_LABEL:
        raise CaptureError("CS2 map name is invalid")
    return name


def _mode_name(value: Any) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()[:tracked_games.MAX_LABEL]
    return text if re.match(r"^[A-Za-z0-9_.\-]+$", text) else None


def _result_for(category: str, team_name: Any, ct_score: int, t_score: int) -> Optional[str]:
    if category == "deathmatch" or team_name not in ("CT", "T"):
        return None
    own, opp = (ct_score, t_score) if team_name == "CT" else (t_score, ct_score)
    if own > opp:
        return "win"
    if own < opp:
        return "loss"
    return "draw"


def _team_score(map_obj: dict, key: str) -> int:
    side = map_obj.get(key)
    if side is None:
        return 0
    if not isinstance(side, dict):
        raise CaptureError(f"CS2 {key} must be an object")
    score = side.get("score")
    return 0 if score is None else _nonneg_int(score, f"{key} score")


def _parse_player(steam_id: str, pdata: dict, category: str, ct_score: int, t_score: int) -> ParsedPlayer:
    team_name = pdata.get("team")
    team = 0 if team_name == "CT" else (1 if team_name == "T" else None)
    raw_stats = pdata.get("match_stats")
    if raw_stats is None:
        raw_stats = {}
    if not isinstance(raw_stats, dict):
        raise CaptureError("player match_stats must be an object")
    kills = _nonneg_int(raw_stats.get("kills", 0), "kills", 200)
    deaths = _nonneg_int(raw_stats.get("deaths", 0), "deaths", 200)
    assists = _nonneg_int(raw_stats.get("assists", 0), "assists", 200)
    mvps = _nonneg_int(raw_stats.get("mvps", 0), "mvps", 100)
    score = _nonneg_int(raw_stats.get("score", 0), "score", 1000)
    kda = round((kills + assists) / max(1, deaths), 4)
    raw_name = pdata.get("name")
    name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else steam_id
    return ParsedPlayer(
        player_key=steam_id,
        name=name[:tracked_games.MAX_NAME],
        team=team,
        result=_result_for(category, team_name, ct_score, t_score),
        stats={
            "kills": kills,
            "deaths": deaths,
            "assists": assists,
            "mvps": mvps,
            "score": score,
            "kda": kda,
        },
    )


def fingerprint(category: str, map_name: str, ct_score: int, t_score: int, steam_ids: list[str]) -> str:
    raw = "|".join([category, map_name, f"{ct_score}:{t_score}", ",".join(sorted(steam_ids))])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:FINGERPRINT_CHARS]


def parse(data: Any) -> ParsedMatch:
    if not isinstance(data, dict):
        raise CaptureError("a Counter-Strike 2 GSI payload must be an object")
    started_at = _started_at(data.get("provider"))
    provider_steamid = _steamid64((data.get("provider") or {}).get("steamid"))

    map_obj = data.get("map")
    if not isinstance(map_obj, dict):
        raise CaptureError("CS2 payload has no map block")
    if map_obj.get("phase") != "gameover":
        raise CaptureError("the CS2 match is not over yet")

    map_name = _map_name(map_obj.get("name"))
    mode = _mode_name(map_obj.get("mode"))
    category = mode if mode in CATEGORIES else "other"
    ct_score = _team_score(map_obj, "team_ct")
    t_score = _team_score(map_obj, "team_t")

    raw_players: dict[str, dict] = {}
    allplayers = data.get("allplayers")
    if allplayers is not None:
        if not isinstance(allplayers, dict):
            raise CaptureError("CS2 allplayers must be an object")
        if len(allplayers) > MAX_RAW_PLAYERS:
            raise CaptureError(f"at most {MAX_RAW_PLAYERS} players")
        for sid, pdata in allplayers.items():
            clean_sid = _steamid64(sid)
            if clean_sid and isinstance(pdata, dict):
                raw_players[clean_sid] = pdata

    single_player = data.get("player")
    if isinstance(single_player, dict):
        psid = _steamid64(single_player.get("steamid"))
        if psid:
            if not raw_players and provider_steamid and psid != provider_steamid:
                raise CaptureError("CS2 player block belongs to a spectated teammate")
            raw_players.setdefault(psid, single_player)

    if not raw_players:
        raise CaptureError("this CS2 match has no players with a Steam ID")

    players = [
        _parse_player(sid, raw_players[sid], category, ct_score, t_score)
        for sid in sorted(raw_players)
    ]
    fp = fingerprint(category, map_name, ct_score, t_score, [p.player_key for p in players])
    return ParsedMatch(
        external_id=tracked_games.windowed_external_id(fp, started_at),
        players=players,
        category=category,
        mode=mode or "other",
        map=map_name,
        fingerprint=fp,
        source_started_at=started_at,
    )


CS2 = TrackedGame(
    key=KEY,
    name=NAME,
    identity="steam",
    parse=parse,
    stats=STATS,
    categories=CATEGORIES,
    sort="kills",
    same_match_within_s=SAME_MATCH_WITHIN_S,
)


def register() -> None:
    tracked_games.register(CS2)
