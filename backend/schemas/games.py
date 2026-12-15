from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Any, Dict, Literal, Optional, List
from datetime import date, datetime
from .auth import UserPublic


# ── Mini-games ────────────────────────────────────────────────────────────────

class MiniGameInfo(BaseModel):
    """One entry of the server-side registry (`minigames_registry.GAMES`).

    The frontend renders its game picker from this rather than keeping its own
    catalogue — with up to 8 games planned, two lists that can disagree is exactly
    the bug we don't want."""
    slug: str
    metric: str
    max_score: int
    higher_is_better: bool
    detail_fields: List[str] = []


class MiniGameRunStart(BaseModel):
    game: str


class MiniGameRunToken(BaseModel):
    token: str
    game: str


class MiniGameSubmit(BaseModel):
    """`score` is the single ranked number; what it counts is per-game (see
    MiniGameInfo.metric). `details` is that game's extra stats — shown next to the
    score, never ranked on, and filtered to the game's declared fields on arrival."""
    score: int
    details: dict = {}


class MiniGameScoreOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    game: str
    score: int
    details: dict = {}
    created_at: datetime
    user: UserPublic


class MiniGameSubmitResult(BaseModel):
    """Returned to the game itself, which uses `personal_best` to show a toast."""
    accepted: bool
    personal_best: bool = False
    rank: Optional[int] = None
    score: Optional[MiniGameScoreOut] = None


# ── Games (library / wishlist / finder) ─────────────────────────────────────────

class GameOut(BaseModel):
    """One catalog entry — either seeded from the crew's game list or added by a
    member (`is_custom`). `default_max_players` is the catalog's own number; a
    member's own copy may override it (see GameLibraryEntryOut.max_players)."""
    id: int
    name: str
    genre: Optional[str] = None
    default_max_players: Optional[int] = None
    is_custom: bool = False


class GameLibraryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    max_players_override: Optional[int] = Field(None, ge=1, le=999)


class GameLibraryUpdate(BaseModel):
    max_players_override: Optional[int] = Field(None, ge=1, le=999)


class GameFavoriteUpdate(BaseModel):
    is_favorite: bool


class HubBlock(BaseModel):
    """One block of the Hub as a member arranged it. `id` names a block the
    frontend knows (lib/hubLayout.ts): kept to a slug, not an enum, so a new
    block ships without a backend change — the frontend drops ids it doesn't
    know and appends the blocks a saved layout doesn't mention."""
    id: str = Field(..., pattern=r"^[a-z][a-zA-Z0-9]{0,31}$")
    zone: Literal["full", "main", "side"]
    hidden: bool = False


class HubLayout(BaseModel):
    """The Hub's arrangement, saved on the account (User.hub_layout)."""
    blocks: List[HubBlock] = Field(..., max_length=32)

    @field_validator("blocks")
    @classmethod
    def _unique_ids(cls, blocks: List[HubBlock]) -> List[HubBlock]:
        ids = [b.id for b in blocks]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate block id")
        return blocks


class HubLayoutOut(BaseModel):
    # None = never customized (or unreadable): the frontend uses its default.
    blocks: Optional[List[HubBlock]] = None


class GameLibraryFilters(BaseModel):
    """The profile library's filter bar, saved on the account (see
    User.games_library_filters). Every field defaults to "no filter", which is
    also what a member who never touched the bar gets back."""
    sort: Optional[Literal["asc", "desc"]] = None
    min_players: Optional[int] = Field(None, ge=1, le=999)
    max_players: Optional[int] = Field(None, ge=1, le=999)
    playable_only: bool = False
    favorites_only: bool = False


class GameWishlistCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)


class GameLibraryEntryOut(BaseModel):
    """A library row with the effective max player count already resolved
    (override if set, else the catalog default) — the frontend never needs to
    do that fallback itself."""
    game_id: int
    name: str
    genre: Optional[str] = None
    max_players: Optional[int] = None
    is_custom: bool = False
    # Only ever true on the member's own library — other members' rows (finder
    # matches/session) always report False, a star being a private preference.
    is_favorite: bool = False


class GameWishlistEntryOut(BaseModel):
    game_id: int
    name: str
    genre: Optional[str] = None


class GameMeOut(BaseModel):
    library: List[GameLibraryEntryOut] = []
    wishlist: List[GameWishlistEntryOut] = []
    filters: GameLibraryFilters = GameLibraryFilters()


class GameMatchOut(BaseModel):
    """One other member ranked by how many library games they share with the
    current user — powers the "players like me" list on the games-finder page."""
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    shared_count: int
    shared_games: List[GameLibraryEntryOut] = []


class GameSessionRequest(BaseModel):
    """"We're these people tonight — what can we all play?" `min_players`
    optionally raises the bar above the selected group's own size (e.g. picking 2
    people but wanting only games that scale to 4+)."""
    user_ids: List[int] = Field(..., min_length=1, max_length=100)
    min_players: Optional[int] = Field(None, ge=1, le=999)


class GameSessionMemberOut(BaseModel):
    user_id: int
    username: str


class GameSessionNearOut(GameLibraryEntryOut):
    """A game the whole group owns but one member: libraries are rarely
    complete (a free game nobody adds, a Steam import next to a list typed by
    hand), so one gap no longer hides a game. `missing` says who lacks it."""
    missing: List[GameSessionMemberOut] = []


class GameSessionResultOut(BaseModel):
    games: List[GameLibraryEntryOut] = []
    # Only for a group of three or more (NEAR_MIN_GROUP in router_games.py):
    # for two, "all but one" would be everything either of them owns.
    near: List[GameSessionNearOut] = []


class GameImportResultOut(BaseModel):
    """Result of importing a linked Steam account's owned games.
    `games_visible=False` means Steam's game list for this account is private
    — distinct from a successful import that simply found nothing new."""
    games_visible: bool
    imported: int = 0
    already_owned: int = 0
    added_custom: int = 0

# ── League of Legends LAN stats (router_lol.py) ───────────────────────────────

class LolCaptureIn(BaseModel):
    """What the desktop app sends at the end of a game: the League Client's
    end-of-game block and the game session, both untouched — lol_capture.py
    does the parsing, so a Riot field rename is a server-side fix."""
    eog: Dict[str, Any]
    session: Optional[Dict[str, Any]] = None


class LolCaptureResultOut(BaseModel):
    match_id: int
    created: bool  # False = this game was already sent by another member


class LolCaptureStatusOut(BaseModel):
    enabled: bool          # the crew's lol_stats flag
    lan_in_progress: bool  # a LAN this member RSVP'd "in" to runs today


LolCategory = Literal["custom", "aram", "aram_chaos", "matchmade"]


# ── Game time (see router_gametime.py) ────────────────────────────────────────

class GametimeGameIn(BaseModel):
    # The app's own id for the game: "steam:730", "epic:<app name>", "exe:cs2".
    key: str = Field(..., pattern=r"^[a-z0-9][a-z0-9:._-]{0,63}$")
    name: str = Field(..., min_length=1, max_length=80)


class GametimeBeatIn(BaseModel):
    games: List[GametimeGameIn] = Field(..., max_length=3)
    visible: bool = True   # the member's "show what I'm playing" choice


class GametimeBeatOut(BaseModel):
    counted: int                    # games this heartbeat counted
    event_id: Optional[int] = None  # the LAN it counted for, None outside any


class GametimeStatusOut(BaseModel):
    enabled: bool          # the crew's gametime flag
    lan_in_progress: bool  # a LAN this member RSVP'd "in" to runs today


class GametimeCatalogGame(BaseModel):
    key: str
    name: str
    exes: List[str]
    catalog: Optional[str] = None  # the shared catalog's name for it, when it differs


class GametimeCatalogOut(BaseModel):
    games: List[GametimeCatalogGame]
    ignore_exes: List[str]
    ignore_steam_apps: List[int]


class GametimeGameLine(BaseModel):
    game_key: str
    game_name: str
    game_id: Optional[int] = None
    seconds: int
    players: int


class GametimeMemberGame(BaseModel):
    game_key: str
    game_name: str
    seconds: int


class GametimeMemberLine(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    seconds: int
    games: List[GametimeMemberGame]


class GametimeHeatCell(BaseModel):
    day: date   # in the instance's timezone
    hour: int   # 0–23, same timezone
    seconds: int


class GametimeNowPlaying(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    game_name: str
    since: datetime


class GametimeLongest(BaseModel):
    user_id: int
    username: str
    game_name: str
    seconds: int


class GametimeEventOut(BaseModel):
    event_id: int
    total_seconds: int
    games: List[GametimeGameLine]
    members: List[GametimeMemberLine]
    heatmap: List[GametimeHeatCell]
    now_playing: List[GametimeNowPlaying]
    longest: Optional[GametimeLongest] = None


class LolPlayerLine(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    games: int
    wins: int
    losses: int
    win_rate: Optional[float] = None  # None below MIN_MATCHES_FOR_RATE
    kills: int
    deaths: int
    assists: int
    damage: int
    kda: float
    avg_kills: float
    avg_deaths: float
    avg_assists: float
    avg_damage: float


class LolRecordOut(BaseModel):
    """Best single-game line of one kind (kills / assists / damage)."""
    kind: Literal["kills", "assists", "damage"]
    value: int
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    champion: Optional[str] = None
    match_id: int


class LolStatsOut(BaseModel):
    game_id: Optional[int] = None  # the catalog's League of Legends row
    matches: int
    players: List[LolPlayerLine] = []
    records: List[LolRecordOut] = []


class LolMatchPlayerOut(BaseModel):
    user_id: Optional[int] = None
    username: Optional[str] = None  # None = a custom-game player nobody has claimed yet
    riot_id: str
    champion: Optional[str] = None
    team_id: Optional[int] = None
    win: bool
    kills: int
    deaths: int
    assists: int
    damage: int


class LolMatchOut(BaseModel):
    id: int
    event_id: Optional[int] = None  # None: played outside any LAN, global stats only
    category: LolCategory
    game_mode: Optional[str] = None
    duration_s: Optional[int] = None
    played_at: datetime
    submitted_by: Optional[str] = None
    players: List[LolMatchPlayerOut] = []
