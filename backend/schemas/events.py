from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Literal, Optional, List
from datetime import date, datetime
from .auth import UserPublic


# ── Event Invites ─────────────────────────────────────────────────────────────

class EventInviteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_id: int
    code: str
    event_title: str
    capacity: Optional[int] = None
    rsvp_count: int
    seats_left: Optional[int] = None
    created_by: int
    created_at: datetime


class EventInviteValidate(BaseModel):
    valid: bool
    full: Optional[bool] = None
    event_id: Optional[int] = None
    event_title: Optional[str] = None
    event_start: Optional[date] = None
    event_end: Optional[date] = None

# ── LAN Events ────────────────────────────────────────────────────────────────

class EventCreate(BaseModel):
    title: str = Field(..., min_length=1)
    description: Optional[str] = None
    location: Optional[str] = None
    start_date: date
    end_date: date
    capacity: Optional[int] = None
    # Planning per-event toggle overrides; None = inherit the global default.
    planning_can_propose: Optional[bool] = None
    planning_can_vote: Optional[bool] = None


class EventUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    location: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    capacity: Optional[int] = None
    planning_can_propose: Optional[bool] = None
    planning_can_vote: Optional[bool] = None


class EventAttendeeOut(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None


class EventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: Optional[str] = None
    location: Optional[str] = None
    start_date: date
    end_date: date
    capacity: Optional[int] = None
    cover_image_url: Optional[str] = None
    planning_can_propose: Optional[bool] = None
    planning_can_vote: Optional[bool] = None
    rsvp_count: int = 0
    my_rsvp: Optional[str] = None
    my_arrival_date: Optional[date] = None
    my_departure_date: Optional[date] = None
    # True from the event's first day (instance timezone): members can no
    # longer change their own attendance, only a treasurer or an admin can.
    attendance_locked: bool = False
    attendees: List[EventAttendeeOut] = []
    created_by: int
    created_at: datetime
    creator: UserPublic


class EventRSVPIn(BaseModel):
    arrival_date: date
    departure_date: date


class EventRSVPAdjust(BaseModel):
    """A treasurer's or admin's correction of a member's attendance."""
    status: Literal["in", "out"]
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None


class EventRSVPOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_id: int
    user_id: int
    status: str
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None
    created_at: datetime

# ── Sponsors ──────────────────────────────────────────────────────────────────

class SponsorCreate(BaseModel):
    event_id: int
    name: str = Field(..., min_length=1)
    link_url: Optional[str] = None


class SponsorUpdate(BaseModel):
    name: Optional[str] = None
    link_url: Optional[str] = None
    sort_order: Optional[int] = None


class SponsorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_id: int
    name: str
    banner_url: Optional[str] = None
    banner_type: Optional[str] = None
    link_url: Optional[str] = None
    sort_order: int
    created_at: datetime


# ── Prizes ────────────────────────────────────────────────────────────────────

class PrizeCreate(BaseModel):
    event_id: int
    title: str = Field(..., min_length=1)
    description: Optional[str] = None


class PrizeUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    sort_order: Optional[int] = None


class PrizeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_id: int
    title: str
    description: Optional[str] = None
    photo_url: Optional[str] = None
    sort_order: int
    created_at: datetime


# ── Planning ("Calendar View") ─────────────────────────────────────────────────

def _planning_game(v: Optional[str]) -> Optional[str]:
    # "   " passes min_length: a slot would show up with no name on the grid.
    if v is None:
        return v
    v = v.strip()
    if not v:
        raise ValueError("A slot needs a game")
    return v


# Times below are naive, in the instance's local time (never a UTC instant):
# router_planning refuses one that carries a timezone.

class ScheduleBlockCreate(BaseModel):
    """A slot selected on the calendar: proposed to the crew, or locked
    straight away (`lock`). A proposal without a time isn't accepted any more."""
    game: str = Field(..., min_length=1, max_length=120)
    color: Optional[str] = Field(None, max_length=40)   # palette key; None = derive from game name
    start: datetime
    end: datetime
    lock: bool = False

    _validate_game = field_validator("game")(_planning_game)


class ScheduleBlockUpdate(BaseModel):
    """Move, resize, rename or recolor the current slot (the locked one for a
    locked block, the proposed one otherwise). A field left out keeps its
    value: `start` alone moves the start and keeps the end. `color: null`
    clears the color (derived from the game name again)."""
    game: Optional[str] = Field(None, min_length=1, max_length=120)
    color: Optional[str] = Field(None, max_length=40)
    start: Optional[datetime] = None
    end: Optional[datetime] = None

    _validate_game = field_validator("game")(_planning_game)


class BlockLock(BaseModel):
    """The body of a lock, optional as a whole: the proposed slot by default.
    `color` left out keeps the block's color; `null` clears it."""
    start: Optional[datetime] = None
    end: Optional[datetime] = None
    color: Optional[str] = Field(None, max_length=40)


class BlockResponseSet(BaseModel):
    # "I'm in" (true) / "can't make it" (false) on the proposal's current slot;
    # null takes the answer back. Required, so an empty body is a 422 and not
    # a silent "take it back".
    available: Optional[bool]


class ScheduleBlockOut(BaseModel):
    id: int
    event_id: int
    game: str
    proposed_start: Optional[datetime] = None   # equals the locked slot while locked
    proposed_end: Optional[datetime] = None
    status: str                                 # "proposed" | "locked"
    locked_start: Optional[datetime] = None
    locked_end: Optional[datetime] = None
    color: Optional[str] = None     # palette key; None = derive from game name
    created_by: int
    created_by_username: Optional[str] = None
    created_at: datetime
    # The answers to the current slot (router_planning._counted_answers): from
    # members still "in", never an hour vote of the pre-1.6.0 heatmap.
    yes_count: int = 0
    no_count: int = 0
    my_response: Optional[bool] = None   # the caller's answer to the current slot
    yes_users: List[str] = []            # usernames, one per attending member at most
    # What the caller may do with this block.
    can_edit: bool = False               # move, resize, rename, recolor, delete
    can_lock: bool = False               # lock, unlock


class ViewPreferenceSet(BaseModel):
    view: str = Field(..., pattern="^(list|calendar)$")


class PlanningEventOut(BaseModel):
    """Everything the PLAN page needs for one event in a single call."""
    event_id: int
    event_start: date
    event_end: date
    can_propose: bool               # effective toggle (event override or global default)
    can_vote: bool
    my_arrival_date: Optional[date] = None
    my_departure_date: Optional[date] = None
    is_attending: bool              # do I have an "in" RSVP? (gates voting)
    my_schedule_view: Optional[str] = None   # "list" | "calendar" — saved account preference
    # A day of the planning runs from start_hour to end_hour the next morning
    # (10 and 4): the calendar's axis, and the bounds every slot is checked in.
    planning_day_start_hour: int
    planning_day_end_hour: int
    blocks: List[ScheduleBlockOut] = []


# ── Announcements / PA ─────────────────────────────────────────────────────────

class AnnouncementCreate(BaseModel):
    message: str = Field(..., min_length=1, max_length=500)
    level: str = "info"                       # "info" | "alert"
    event_id: Optional[int] = None            # informational context; null = global
    expires_at: Optional[datetime] = None
    post_to_discord: bool = False


class AnnouncementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    message: str
    level: str
    event_id: Optional[int] = None
    created_by: int
    created_at: datetime
    expires_at: Optional[datetime] = None
