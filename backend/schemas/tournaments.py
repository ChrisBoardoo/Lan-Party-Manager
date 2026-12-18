import json
from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Literal, Optional, List
from datetime import date, datetime
from .auth import UserPublic


# ── Teams ─────────────────────────────────────────────────────────────────────

class TeamMemberCreate(BaseModel):
    player_name: str
    user_id: Optional[int] = None


class TeamCreate(BaseModel):
    team_name: str = Field(..., min_length=1)
    color: Optional[str] = None
    seed: Optional[int] = None
    members: List[TeamMemberCreate] = []


class TeamMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    player_name: str
    user_id: Optional[int] = None


class TeamOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    team_name: str
    score: int
    color: Optional[str] = None
    seed: Optional[int] = None
    members: List[TeamMemberOut] = []


# ── Matches ───────────────────────────────────────────────────────────────────

class MatchUpdate(BaseModel):
    """The historical route (PUT …/matches/{id}). Bounded since D-6 of the
    2026-10-20 review: the status was free text, the scores unbounded and the
    winner any integer — a team of another tournament included. A result is
    now recorded game by game through PUT …/result."""
    score_a: Optional[int] = Field(None, ge=0, le=999)
    score_b: Optional[int] = Field(None, ge=0, le=999)
    status: Optional[Literal["pending", "in_progress", "completed"]] = None
    winner_id: Optional[int] = None


GAME_POINTS_MAX = 9999


class MatchGameIn(BaseModel):
    """One game of a result or of a report: who won it ("draw" only in a round
    robin played best-of-1 with draws allowed), and an optional free score
    (kills, goals) that is shown and decides nothing."""
    winner: Literal["a", "b", "draw"]
    points_a: Optional[int] = Field(None, ge=0, le=GAME_POINTS_MAX)
    points_b: Optional[int] = Field(None, ge=0, le=GAME_POINTS_MAX)


class MatchResultIn(BaseModel):
    """PUT …/result and POST …/report. Games in order; an empty list reopens
    the match (result only). Five at most: the longest format is best-of-5."""
    games: List[MatchGameIn] = Field(..., max_length=5)


class MatchGameOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    game_number: int
    winner_team_id: Optional[int] = None  # None = a draw
    points_a: Optional[int] = None
    points_b: Optional[int] = None


class MatchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    round: str
    round_number: int
    match_number: int
    team_a_id: Optional[int] = None
    team_b_id: Optional[int] = None
    # Games won when `games` isn't empty; otherwise the raw score a match
    # decided before 1.6.0 was given (often kills).
    score_a: int
    score_b: int
    winner_id: Optional[int] = None
    status: str
    best_of: int = 1
    games: List[MatchGameOut] = []
    team_a: Optional[TeamOut] = None
    team_b: Optional[TeamOut] = None
    # Self-service score reporting — a pending, unconfirmed declaration
    # (reported_games / reported_by are null when there's no pending report).
    # reported_score_a/b are the games it gives each side.
    reported_score_a: Optional[int] = None
    reported_score_b: Optional[int] = None
    reported_games: Optional[List[MatchGameIn]] = None
    reported_by: Optional[int] = None
    notified_ready_at: Optional[datetime] = None
    stage: str = "main"
    group_index: Optional[int] = None
    next_winner_match_id: Optional[int] = None
    next_winner_slot: Optional[str] = None
    next_loser_match_id: Optional[int] = None
    next_loser_slot: Optional[str] = None

    @field_validator("reported_games", mode="before")
    @classmethod
    def _parse_reported_games(cls, v):
        # Stored as JSON text (Match.reported_games).
        if isinstance(v, str):
            try:
                return json.loads(v)
            except ValueError:
                return None
        return v


# ── Tournaments ───────────────────────────────────────────────────────────────

class TournamentFfaEntryIn(BaseModel):
    team_id: int
    placement: Optional[int] = Field(None, ge=1, le=200)
    points: int = Field(0, ge=-1000, le=100000)


class TournamentFfaRoundIn(BaseModel):
    entries: List[TournamentFfaEntryIn] = Field(..., min_length=1)


class TournamentFfaResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    round_number: int
    team_id: int
    placement: Optional[int] = None
    points: int


ALL_BRACKET_TYPES = Literal[
    "single_elimination",
    "round_robin",
    "groups_then_knockout",
    "double_elimination",
    "swiss",
    "ffa_points",
]


class TournamentCreate(BaseModel):
    game_name: str = Field(..., min_length=1)
    # A catalog pick. When absent, game_name is looked up (case-insensitively)
    # or added to the catalog as a custom game — either way the tournament ends
    # up linked, and game_name is rewritten to the catalog's spelling.
    game_id: Optional[int] = None
    bracket_type: ALL_BRACKET_TYPES = "single_elimination"
    event_type: str = "team"
    max_team_size: int = Field(default=2, ge=1, le=10)
    event_id: Optional[int] = None
    # Best-of format. The final's own (knockout only; None = same as best_of),
    # and draws (round robin / swiss / groups best-of-1 only): another combination is a 422.
    best_of: Literal[1, 3, 5] = 1
    final_best_of: Optional[Literal[1, 3, 5]] = None
    allow_draws: bool = False
    third_place_match: bool = False
    group_count: Optional[Literal[2, 4]] = None
    swiss_rounds: Optional[int] = Field(default=None, ge=2, le=7)
    ffa_rounds: Optional[int] = Field(default=None, ge=1, le=12)
    allow_bracket_reset: bool = True


class TournamentUpdate(BaseModel):
    game_name: Optional[str] = None
    game_id: Optional[int] = None
    status: Optional[str] = None
    # Only while the tournament is pending (the random team draw sets both).
    bracket_type: Optional[ALL_BRACKET_TYPES] = None
    max_team_size: Optional[int] = Field(default=None, ge=1, le=10)
    # Only while pending too. An explicit null final_best_of means "same as
    # best_of"; a null best_of or allow_draws is ignored.
    best_of: Optional[Literal[1, 3, 5]] = None
    final_best_of: Optional[Literal[1, 3, 5]] = None
    allow_draws: Optional[bool] = None
    third_place_match: Optional[bool] = None
    group_count: Optional[Literal[2, 4]] = None
    swiss_rounds: Optional[int] = Field(default=None, ge=2, le=7)
    ffa_rounds: Optional[int] = Field(default=None, ge=1, le=12)
    allow_bracket_reset: Optional[bool] = None


class TeamsReplace(BaseModel):
    """Every team of a pending tournament at once — the random team draw."""
    teams: List[TeamCreate] = Field(..., min_length=1)


class TournamentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    game_name: str
    game_id: Optional[int] = None
    bracket_type: str
    event_type: str
    status: str
    max_team_size: int
    best_of: int = 1
    final_best_of: Optional[int] = None
    allow_draws: bool = False
    third_place_match: bool = False
    group_count: Optional[int] = None
    swiss_rounds: Optional[int] = None
    ffa_rounds: Optional[int] = None
    allow_bracket_reset: bool = True
    organizer_id: int
    event_id: Optional[int] = None
    organizer: UserPublic
    teams: List[TeamOut] = []
    matches: List[MatchOut] = []
    ffa_results: List[TournamentFfaResultOut] = []
    created_at: datetime


class RoundRobinStanding(BaseModel):
    team_id: int
    team_name: str
    color: Optional[str] = None
    seed: Optional[int] = None
    wins: int
    losses: int
    draws: int
    points: int
    played: int
    # Games of the decided matches recorded game by game (0 for older ones).
    games_won: int = 0
    games_lost: int = 0
    buchholz: int = 0
    group_index: Optional[int] = None


class HallOfFameEntry(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    wins: int
    participations: int


# ── Per-game stats (derived on read — see tournament_stats.player_game_records) ─

class TournamentGameOut(BaseModel):
    """A catalog game for the tournament game picker, with the hints it's
    ordered by: tournaments already played on it, how many of the event's
    attendees own it, and whether it's on the event's planning."""
    id: int
    name: str
    genre: Optional[str] = None
    default_max_players: Optional[int] = None
    is_custom: bool = False
    tournament_count: int = 0
    owner_count: int = 0
    planned: bool = False


class GameStatsLeader(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    wins: int


class GameStatsSummary(BaseModel):
    game_id: int
    name: str
    genre: Optional[str] = None
    tournaments: int
    matches: int
    players: int
    leader: Optional[GameStatsLeader] = None


class PlayerGameStatsLine(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    played: int
    wins: int
    losses: int
    draws: int
    win_rate: Optional[float] = None  # None below MIN_MATCHES_FOR_RATE
    tournaments: int
    titles: int


class GameStatsDetail(BaseModel):
    game_id: int
    name: str
    genre: Optional[str] = None
    tournaments: int
    matches: int
    players: List[PlayerGameStatsLine]


class UserGameStatsLine(BaseModel):
    game_id: int
    name: str
    played: int
    wins: int
    losses: int
    draws: int
    win_rate: Optional[float] = None
    tournaments: int
    titles: int


class UnlinkedTournamentOut(BaseModel):
    id: int
    game_name: str
    event_id: Optional[int] = None
    status: str
    created_at: datetime

# ── Trophies ──────────────────────────────────────────────────────────────────
# Free text by design (name/description/citation are the crew's own words, in
# their own language) — unlike BadgeOut, which carries only an i18n code.

class TrophyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    emoji: Optional[str] = Field(None, max_length=16)
    description: Optional[str] = Field(None, max_length=300)
    sort_order: Optional[int] = None


class TrophyUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=60)
    emoji: Optional[str] = Field(None, max_length=16)
    description: Optional[str] = Field(None, max_length=300)
    sort_order: Optional[int] = None
    archived: Optional[bool] = None


class TrophyBrief(BaseModel):
    id: int
    name: str
    emoji: Optional[str] = None
    image_url: Optional[str] = None
    description: Optional[str] = None


class TrophyLastAward(BaseModel):
    username: str
    event_title: str


class TrophyOut(TrophyBrief):
    """A cabinet entry, with how often it's been awarded (revealed editions)."""
    sort_order: int = 0
    archived_at: Optional[datetime] = None
    awarded_count: int = 0
    last_award: Optional[TrophyLastAward] = None


class TrophyEditionCreate(BaseModel):
    trophy_id: int
    mode: str = Field("vote", pattern="^(vote|direct)$")


class TrophyEditionUpdate(BaseModel):
    # Only the transitions that don't need a payload of their own: open/close/
    # reopen a vote, un-reveal. Revealing goes through POST .../reveal.
    status: Optional[str] = Field(None, pattern="^(draft|voting|closed)$")
    mode: Optional[str] = Field(None, pattern="^(vote|direct)$")
    sort_order: Optional[int] = None


class TrophyWinnerIn(BaseModel):
    user_id: int
    citation: Optional[str] = Field(None, max_length=200)


class TrophyWinnersIn(BaseModel):
    winners: List[TrophyWinnerIn] = Field(default_factory=list, max_length=10)


class TrophyVoteIn(BaseModel):
    nominee_id: int


class TrophyRevealIn(BaseModel):
    post_to_discord: bool = False


class TrophyWinnerOut(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    citation: Optional[str] = None
    vote_count: Optional[int] = None


class TrophyTallyLine(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    votes: int


class TrophyEditionOut(BaseModel):
    """One edition as the viewer may see it. For a non-admin: `winners` stays
    empty until revealed and `tally` is always None; `my_vote` is the only
    ballot anyone is ever shown, and only their own."""
    id: int
    event_id: int
    trophy: TrophyBrief
    mode: str
    status: str
    revealed_at: Optional[datetime] = None
    winners: List[TrophyWinnerOut] = []
    voters_count: int = 0
    eligible_count: int = 0
    my_vote: Optional[int] = None
    tally: Optional[List[TrophyTallyLine]] = None


class TrophyOpenVotesIn(BaseModel):
    """Trophy night: open every vote-mode draft of an event in one go."""
    notify: bool = True
    post_to_discord: bool = False


class TrophyBulkOut(BaseModel):
    """What a trophy-night action changed, and the event's editions after it."""
    changed: int = 0
    notified: int = 0
    editions: List[TrophyEditionOut] = []


class TrophyNominee(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None


class TrophyBallotOut(BaseModel):
    """The viewer's open trophy votes, for the vote modal: the editions being
    voted on (with their own `my_vote` only) and who they can vote for — the
    event's attendees minus themselves. `nudge_id` is the newest reminder an
    admin sent them, so the modal pops again after one."""
    event_id: int
    event_title: str
    editions: List[TrophyEditionOut]
    nominees: List[TrophyNominee]
    nudge_id: Optional[int] = None


class UserTrophyOut(BaseModel):
    """A trophy in a member's showcase: which edition, and why."""
    edition_id: int
    trophy: TrophyBrief
    event_id: int
    event_title: str
    event_start_date: date
    citation: Optional[str] = None
    revealed_at: Optional[datetime] = None
