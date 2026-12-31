from pydantic import BaseModel
from typing import Optional, List
from datetime import date, datetime
from .social import MediaItemOut
from .tournaments import TrophyBrief


# ── Recap ─────────────────────────────────────────────────────────────────────

class BadgeOut(BaseModel):
    """An earned badge. `code` only — the label and description are i18n keys on
    the frontend (`badges.<code>.label` / `.desc`), so no English lives here."""
    code: str
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    value: Optional[int] = None


class XpLineOut(BaseModel):
    """One source of XP. `code` is an i18n key on the frontend (`xp.source.<code>`);
    `count` is what was counted (matches won, photos, chat messages...)."""
    code: str
    count: int
    xp: int


class XpOut(BaseModel):
    user_id: int
    total: int
    level: int
    level_floor: int
    next_level_at: int
    title: str
    breakdown: list[XpLineOut]


class XpCrewEntry(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    total: int
    level: int
    title: str


class QuestMinRunOut(BaseModel):
    game: str  # the game's name
    score: str  # formatted as the leaderboard shows it ("1:00")


class QuestObjectiveOut(BaseModel):
    """One objective of the month's contract. `code` is an i18n key on the
    frontend (`quests.objective.<code>`); `progress` is capped at `target`."""
    code: str
    target: int
    progress: int
    done: bool
    event_title: Optional[str] = None  # rsvp_next: the LAN to answer
    min_runs: list[QuestMinRunOut] = []  # minigame: the score a run needs, per game


class QuestContractOut(BaseModel):
    month: str  # "YYYY-MM"
    ends_on: date
    days_left: int  # today included
    required: int
    xp: int
    done: bool
    objectives: list[QuestObjectiveOut]


class WeeklyChallengeOut(BaseModel):
    week_key: str
    challenge_key: str
    current: int
    target: int
    completed: bool
    completed_at: Optional[datetime] = None
    days_remaining: int


class RivalrySourceLine(BaseModel):
    source: str  # "tournaments" | "duels" | "tracked"
    wins: int = 0
    losses: int = 0
    draws: int = 0
    played: int = 0


class RivalrySummaryOut(BaseModel):
    viewer_id: int
    opponent_id: int
    opponent_username: str
    opponent_avatar_url: Optional[str] = None
    wins: int = 0
    losses: int = 0
    draws: int = 0
    played: int = 0
    win_rate: Optional[float] = None
    label: Optional[str] = None  # "nemesis" | "punching_bag" | "even" | None
    by_source: list[RivalrySourceLine] = []


class MyRivalriesOut(BaseModel):
    nemesis: Optional[RivalrySummaryOut] = None
    punching_bag: Optional[RivalrySummaryOut] = None
    opponents: list[RivalrySummaryOut] = []


class RecapEvent(BaseModel):
    id: int
    title: str
    start_date: date
    end_date: date
    cover_image_url: Optional[str] = None
    nights: int


class RecapAttendance(BaseModel):
    attendee_count: int
    total_person_nights: int
    longest_stay: int
    first_arrival: Optional[date] = None
    last_departure: Optional[date] = None


class RecapChampionMember(BaseModel):
    id: int
    player_name: str
    user_id: Optional[int] = None
    avatar_url: Optional[str] = None


class RecapChampion(BaseModel):
    team_name: str
    color: Optional[str] = None
    members: List[str] = []
    member_details: List[RecapChampionMember] = []


class RecapTournament(BaseModel):
    tournament_id: int
    game_name: str
    bracket_type: str
    match_count: int
    champion: Optional[RecapChampion] = None


class RecapPlayer(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    wins: int


class RecapMedia(BaseModel):
    total: int
    photo_count: int
    video_count: int
    top: List[MediaItemOut] = []


class RecapMoney(BaseModel):
    """Aggregates only — never `shares` or `settlements`. A recap is a highlight
    card, not the ledger; the Treasury page is where the ledger lives."""
    total_expenses: float
    currency: str
    per_person_avg: float
    settled_lines: int
    total_lines: int


class RecapHighlightPerson(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    count: int


class RecapChatAwards(BaseModel):
    total_messages: int
    top_chatter: Optional[RecapHighlightPerson] = None
    most_reacted_content: Optional[str] = None
    most_reacted_author: Optional[str] = None
    most_reacted_count: int = 0


class RecapCulinary(BaseModel):
    meals_count: int
    total_likes: int
    top_chef: Optional[RecapHighlightPerson] = None
    top_dish_title: Optional[str] = None
    top_dish_photo_url: Optional[str] = None


class RecapBingo(BaseModel):
    grid_size: int
    validated_count: int
    total_cells: int
    lines_completed: int
    top_claimer: Optional[RecapHighlightPerson] = None


class RecapOut(BaseModel):
    event: RecapEvent
    attendance: RecapAttendance
    tournaments: List[RecapTournament] = []
    mvp: Optional[RecapPlayer] = None
    media: RecapMedia
    # None when treasury is off, and ALWAYS None on the public share link.
    money: Optional[RecapMoney] = None
    badges: List[BadgeOut] = []
    # Revealed trophies of this edition (empty when the feature is off). They
    # carry no money, so they ride on the public share link too.
    trophies: List["RecapTrophy"] = []
    # "The crew in its colours": attendees who said they have an item of the
    # crew's merch (empty when merch is off). Who, never what it cost — so it
    # rides on the public share link too.
    merch_owners: List["RecapPerson"] = []
    # LAN Wrapped v2 (1.7.0): Craving Chat awards (member-only, never public share)
    # and Culinary memory / Top Chef (safe on both).
    chat_awards: Optional[RecapChatAwards] = None
    culinary: Optional[RecapCulinary] = None
    bingo: Optional[RecapBingo] = None
    generated_at: datetime
    shared: bool = False
    show_signature: bool = True
    crew_name: Optional[str] = None
    crew_tagline: Optional[str] = None


class RecapShareOut(BaseModel):
    event_id: int
    token: Optional[str] = None

class RecapTrophyWinner(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    citation: Optional[str] = None


class RecapTrophy(BaseModel):
    trophy: TrophyBrief
    winners: List[RecapTrophyWinner] = []


class RecapPerson(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None


class AnnualWrappedEventBrief(BaseModel):
    id: int
    title: str
    start_date: date
    end_date: date
    nights: int


class AnnualWrappedTopPlayer(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    count: int


class AnnualWrappedOut(BaseModel):
    year: int
    available_years: List[int] = []
    crew_name: Optional[str] = None
    crew_tagline: Optional[str] = None
    show_signature: bool = True
    member_count: int = 0
    lan_count: int = 0
    total_lan_nights: int = 0
    total_person_nights: int = 0
    events: List[AnnualWrappedEventBrief] = []
    tournaments_count: int = 0
    matches_completed: int = 0
    photos_count: int = 0
    videos_count: int = 0
    chat_messages_count: int = 0
    cards_pulled_count: int = 0
    trophies_revealed_count: int = 0
    top_winner: Optional[AnnualWrappedTopPlayer] = None
    top_chatter: Optional[AnnualWrappedTopPlayer] = None
    top_photographer: Optional[AnnualWrappedTopPlayer] = None
    highlight_media: List[MediaItemOut] = []
    generated_at: datetime


# RecapOut (above) refers to RecapTrophy and RecapPerson by name — resolve them
# now that they exist.
RecapOut.model_rebuild()
