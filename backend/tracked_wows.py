"""World of Warships in the tracked games — level 1 (1.6.0, roadmap item 2.2).

What the desktop app sends, once per battle as soon as it appears at battle
start: the game's own replays/tempArenaInfo.json, parsed as JSON, untouched
(POST /api/tracking/wows/matches, {"data": …}). Its shape, validated on a real
random battle (client 15.10, 2026-11-11):

    matchGroup "pvp", gameType "RandomBattle", mapId 12, mapDisplayName
    "19_OC_prey", scenario "domination_3point", dateTime "11.11.2026 10:48:39"
    (the sender PC's local clock at battle loading), duration 1200 (the
    maximum, NOT the time played), playerID 0 (there is no battle id), and
    vehicles: [{id, name, relation, shipId}] — relation 0 = the sender, 1 = an
    ally, 2 = an enemy (relative to whoever's file it is: there is no team
    number). id is NOT a lasting account id: the same account had 805708376
    on 2026-11-11 and 806408661 in both battles of 2026-11-14 (a launcher
    update in between). It's only used within a battle, taken to be the same
    in every player's file (not yet checked with two senders).

A training room (2026-11-14) says matchGroup "pvp" and gameType
"RandomBattle" too. What sets it apart: scenarioConfigId 0 (151 and 372 in
two random battles) and a tournament scenario ("domination_tournament_3point",
map "00_CO_ocean", mapId 0; "domination_3point" and "armsrace" in the random
battles); its bot was ":Riccardi:", id 268369920.

So level 1 knows who sailed which ship together, on which map and mode, and
nothing about the outcome: no result, no damage, no duration (the file is
written before the battle is played). Hence no stats and a board sorted by
battles.

* **The same battle from two members**: no battle id, so the parser hashes
  what every player's file has in common (match group, game type, map,
  scenario, every vehicle's id — strangers' too: a one-way hash, they
  are not stored) and reads the start time; router_tracking takes a battle
  with the same fingerprint started within SAME_MATCH_WITHIN_S as the same
  one (members' clocks differ by a few seconds).
* **Teams** are normalized so both senders compute the same numbers: the
  sender's side (relation 0/1) against the other (2), and team 0 is the side
  holding the smallest vehicle id.
* **Accounts** are the in-game nickname alone: the file doesn't say which
  server, so no region is asked (a member playing on two servers under two
  nicknames picks one).
* **Training rooms are private matches**: the crew among themselves, like a
  LoL custom game, so a member who sets their nickname later gets their lines
  back. Strangers met in matchmaking are never stored (router_tracking). A
  training room is recognised by both signs above, never one alone: a random
  battle taken for one would keep strangers' nicknames, while a training room
  missed only waits for its members' nicknames like a random battle.
* **Ship names** come from the Wargaming API (wargaming.py), in memory only.

Bots are skipped: a nickname wrapped in colons (a WG nickname can't hold one,
ACCOUNT_PATTERN), or an `id` that isn't a positive integer.
"""
from __future__ import annotations

import hashlib
import re
from datetime import datetime
from typing import Any, Optional

import tracked_games
import wargaming
from tracked_games import CaptureError, ParsedMatch, ParsedPlayer, StatField, TrackedGame

KEY = "wows"
# Spelled as the game time catalog spells it (gametime_catalog.json), which is
# the catalog game a crew adds.
NAME = "World of Warships"

# matchGroup -> category, in the order the front lists them.
MATCH_GROUPS = {
    "pvp": "random",
    "ranked": "ranked",
    "pve": "coop",
    "pve_premium": "operation",
    "training": "training",
    "clan": "clan",
    "brawl": "brawl",
    "event": "event",
}
CATEGORIES = ("random", "ranked", "coop", "operation", "training", "clan", "brawl", "event", "other")
# In a "pvp" battle, a training room's scenario (with scenarioConfigId 0).
TRAINING_SCENARIO = "tournament"

# A battle's sender and the others, as relation numbers.
SENDER, ALLY, ENEMY = 0, 1, 2
SIDE_A = {SENDER, ALLY}
SIDE_B = {ENEMY}

MAX_VEHICLES = 64
MAX_ID = 2 ** 63 - 1
MAX_CODE = 64
SAME_MATCH_WITHIN_S = 180
DATE_FORMAT = "%d.%m.%Y %H:%M:%S"
FINGERPRINT_CHARS = 32
# A WG nickname: letters, digits and underscores, 3 to 24 characters. This is
# a belief, not checked against Wargaming's rules (2026-11-11) — loosen it if a
# member's real nickname is refused.
ACCOUNT_PATTERN = r"^[A-Za-z0-9_]{3,24}$"

_CODE_RE = re.compile(r"^[A-Za-z0-9_\-]+$")


def _int(value: Any, what: str, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= MAX_ID:
        raise CaptureError(f"{what} must be a whole number")
    return value


def _code(value: Any, what: str, required: bool = True) -> Optional[str]:
    """A game code ("pvp", "19_OC_prey", "domination_3point"): short, plain."""
    if value is None and not required:
        return None
    if not isinstance(value, str) or not value or len(value) > MAX_CODE or not _CODE_RE.match(value):
        raise CaptureError(f"{what} is missing or isn't a game code")
    return value


def _vehicle_id(vehicle: dict) -> Optional[int]:
    """The vehicle's id in this battle, or None for one to skip."""
    value = vehicle.get("id")
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value <= MAX_ID:
        return None
    return value


def _is_bot(name: str) -> bool:
    return len(name) > 2 and name.startswith(":") and name.endswith(":")


def _category(data: dict, match_group: str, scenario: str) -> str:
    config = data.get("scenarioConfigId")
    if (match_group == "pvp" and not isinstance(config, bool) and isinstance(config, int) and config == 0
            and TRAINING_SCENARIO in scenario):
        return "training"
    return MATCH_GROUPS.get(match_group, "other")


def _started_at(value: Any) -> datetime:
    if not isinstance(value, str) or len(value) > 32:
        raise CaptureError("the battle's date is missing")
    try:
        return datetime.strptime(value.strip(), DATE_FORMAT)
    except ValueError as e:
        raise CaptureError("the battle's date isn't a date") from e


def fingerprint(match_group: str, game_type: str, map_id: int, scenario: str, ids: list) -> str:
    raw = "|".join([match_group, game_type, str(map_id), scenario, ",".join(str(i) for i in sorted(ids))])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:FINGERPRINT_CHARS]


def parse(data: Any) -> ParsedMatch:
    if not isinstance(data, dict):
        raise CaptureError("a World of Warships battle file is an object")
    vehicles = data.get("vehicles")
    if not isinstance(vehicles, list) or not vehicles:
        raise CaptureError("the battle has no vehicles")
    if len(vehicles) > MAX_VEHICLES:
        raise CaptureError(f"at most {MAX_VEHICLES} vehicles")

    match_group = _code(data.get("matchGroup"), "matchGroup")
    game_type = _code(data.get("gameType"), "gameType")
    scenario = _code(data.get("scenario"), "scenario")
    map_code = _code(data.get("mapDisplayName"), "mapDisplayName")
    map_id = _int(data.get("mapId"), "mapId")
    started_at = _started_at(data.get("dateTime"))

    found = []  # (vehicle id, name, relation, ship id)
    for i, vehicle in enumerate(vehicles):
        if not isinstance(vehicle, dict):
            raise CaptureError(f"vehicle {i + 1} isn't an object")
        vehicle_id = _vehicle_id(vehicle)
        if vehicle_id is None:
            continue
        name = vehicle.get("name")
        if not isinstance(name, str) or not name.strip() or len(name) > tracked_games.MAX_NAME:
            raise CaptureError(f"vehicle {i + 1}'s name is missing or too long")
        if _is_bot(name.strip()):
            continue
        relation = vehicle.get("relation")
        if isinstance(relation, bool) or not isinstance(relation, int) or relation not in SIDE_A | SIDE_B:
            raise CaptureError(f"vehicle {i + 1}'s relation must be 0, 1 or 2")
        ship = vehicle.get("shipId")
        ship_id = None if ship is None else _int(ship, f"vehicle {i + 1}'s shipId", minimum=1)
        found.append((vehicle_id, name.strip(), relation, ship_id))
    if not found:
        raise CaptureError("the battle has no player")

    # Team 0 is the side holding the smallest vehicle id: the same number in
    # every player's file, whichever side sent it.
    smallest = min(found, key=lambda v: v[0])
    first_side = SIDE_A if smallest[2] in SIDE_A else SIDE_B
    players = [
        ParsedPlayer(
            player_key=tracked_games.account_key(name, None),
            name=name,
            team=0 if relation in first_side else 1,
            pick=str(ship_id) if ship_id is not None else None,
        )
        for _vehicle_id, name, relation, ship_id in found
    ]

    category = _category(data, match_group, scenario)
    digest = fingerprint(match_group, game_type, map_id, scenario, [v[0] for v in found])
    return ParsedMatch(
        external_id=tracked_games.windowed_external_id(digest, started_at),
        players=players,
        category=category,
        mode=scenario,
        map=map_code,
        duration_s=None,  # the file has the maximum, not the time played
        private=category == "training",
        fingerprint=digest,
        source_started_at=started_at,
    )


STATS = (
    StatField("damage", max=1_000_000, kind="int", total=True, record=True),
    StatField("kills", max=20, kind="int", total=True, record=True),
    StatField("base_xp", max=20_000, kind="int", total=False, record=True),
)

WOWS = TrackedGame(
    key=KEY,
    name=NAME,
    identity="account",
    parse=parse,
    stats=STATS,
    categories=CATEGORIES,
    regions=(),
    account_pattern=ACCOUNT_PATTERN,
    max_players=tracked_games.MAX_PLAYERS,
    sort="games",
    same_match_within_s=SAME_MATCH_WITHIN_S,
    labels=wargaming.ship_labels,
)


def register() -> TrackedGame:
    """Called by main.py, so World of Warships exists in the running app; its
    flag (tracking_wows_enabled) stays off until an admin switches it on."""
    return tracked_games.register(WOWS)
