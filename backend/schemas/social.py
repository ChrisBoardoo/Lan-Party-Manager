from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Optional, List, Literal
from datetime import date, datetime
from .auth import UserOut, UserPublic


# ── LiveStreams ────────────────────────────────────────────────────────────────

class LiveStreamCreate(BaseModel):
    channel_name: str = Field(..., min_length=1, max_length=200)
    title: Optional[str] = None
    is_active: bool = True
    stream_type: str = "channel"
    clip_slug: Optional[str] = None


class LiveStreamUpdate(BaseModel):
    channel_name: Optional[str] = None
    title: Optional[str] = None
    is_active: Optional[bool] = None
    stream_type: Optional[str] = None
    clip_slug: Optional[str] = None


class LiveStreamOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    channel_name: str
    title: Optional[str] = None
    is_active: bool
    stream_type: str = "channel"
    clip_slug: Optional[str] = None
    created_by: int
    created_at: datetime
    creator: UserPublic


# ── Media ─────────────────────────────────────────────────────────────────────

class MediaReactionCount(BaseModel):
    """One emoji's tally on a media item, plus whether the viewer is in it.

    `users` is who reacted (usernames, oldest first) — the hover/long-press
    tooltip. Populated only for a logged-in viewer: the public recap share
    hydrates with viewer_id=None and its tallies carry counts alone, so
    reactor names never reach a public URL."""
    emoji: str
    count: int
    mine: bool
    users: List[str] = []


class MediaItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str
    original_name: str
    file_type: str
    mime_type: str
    file_size: int
    url: str
    thumbnail_url: Optional[str] = None
    caption: Optional[str] = None
    event_id: Optional[int] = None
    uploaded_by: int
    source: str = "gallery"
    created_at: datetime
    # UserPublic, not UserOut: the gallery shows every item to every member (and
    # the recap's photos can reach a public share link), so nesting UserOut here
    # handed out the uploader's email and phone. Only the username is ever read.
    uploader: UserPublic
    # Monkey-patched onto the instance by the router before return — the same
    # convention EventOut uses. Not @property on the model.
    reactions: List[MediaReactionCount] = []
    reaction_total: int = 0


class MediaItemUpdate(BaseModel):
    """Caption / event re-tagging after upload. Both are explicitly nullable —
    clearing a caption and untagging an event are real actions — so the router
    uses model_dump(exclude_unset=True) to tell "set to null" from "not sent"."""
    caption: Optional[str] = Field(None, max_length=500)
    event_id: Optional[int] = None


class MediaReact(BaseModel):
    emoji: str

# ── Activity & Audit ──────────────────────────────────────────────────────────

class ActivityAchievementOut(BaseModel):
    code: str
    times_earned: int = 1
    tier: int = 1
    xp_delta: int = 0


class ActivityLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    action: str
    entity_type: Optional[str] = None
    entity_id: Optional[int] = None
    description: str
    created_at: datetime
    user: UserPublic
    # Populated only for entity_type == "media" (a hydrated MediaItem, attached
    # by the router — see router_activity._hydrate_media). Its reactions are
    # the *real* media_reactions tallies (same ones the gallery shows), mirrored
    # onto this entry's own reactions/reaction_total below — one source of
    # truth per photo, not a second reaction bar per surface it appears on.
    media: Optional[MediaItemOut] = None
    # Populated only for entity_type == "achievement" (via _hydrate_achievements)
    # so `description` stays human-readable for older Desktop clients (1.7.0).
    achievement: Optional[ActivityAchievementOut] = None
    # For a media entry: a mirror of media.reactions/media.reaction_total.
    # For every other activity type (no reaction-bearing entity of its own):
    # this entry's own activity_reactions tally.
    reactions: List[MediaReactionCount] = []
    reaction_total: int = 0


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    admin_id: int
    action: str
    details: Optional[str] = None
    created_at: datetime
    admin: UserOut


# ── Settings ──────────────────────────────────────────────────────────────────

class AppSettingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    key: str
    value: Optional[str] = None


class AppSettingUpdate(BaseModel):
    value: Optional[str] = None

# ── My Setup ──────────────────────────────────────────────────────────────────

# The fixed component vocabulary. These names are BOTH the UserSetup column names
# and the i18n keys the frontend renders (`setup.field.<name>`) — the two must
# stay identical, which is the point: the label lives in the translation bundle,
# never in the database. Mirrored in frontend/src/types/index.ts as SETUP_FIELDS.
SETUP_FIELDS = (
    "motherboard", "cpu", "cooler", "graphics_card", "ram", "power_supply",
    "fans", "storage", "pc_case", "display", "keyboard", "mouse", "headset", "mic",
)

MAX_SETUP_PHOTOS = 5
MAX_SETUP_CUSTOM_FIELDS = 10


class SetupComponents(BaseModel):
    """The 14 fixed components. All optional — a setup is filled in over time."""
    model_config = ConfigDict(from_attributes=True)

    motherboard: Optional[str] = Field(None, max_length=200)
    cpu: Optional[str] = Field(None, max_length=200)
    cooler: Optional[str] = Field(None, max_length=200)
    graphics_card: Optional[str] = Field(None, max_length=200)
    ram: Optional[str] = Field(None, max_length=200)
    power_supply: Optional[str] = Field(None, max_length=200)
    fans: Optional[str] = Field(None, max_length=200)
    storage: Optional[str] = Field(None, max_length=200)
    pc_case: Optional[str] = Field(None, max_length=200)
    display: Optional[str] = Field(None, max_length=200)
    keyboard: Optional[str] = Field(None, max_length=200)
    mouse: Optional[str] = Field(None, max_length=200)
    headset: Optional[str] = Field(None, max_length=200)
    mic: Optional[str] = Field(None, max_length=200)


class SetupFieldIn(BaseModel):
    label: str = Field(..., min_length=1, max_length=60)
    value: Optional[str] = Field(None, max_length=200)


class SetupFieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: str
    value: Optional[str] = None


class SetupPhotoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    url: str
    caption: Optional[str] = None


class SetupPhotoUpdate(BaseModel):
    caption: Optional[str] = Field(None, max_length=200)


class SetupUpdate(BaseModel):
    """The 14 components and the whole custom-field list in one body, so a save
    can't leave "your CPU saved but your custom fields didn't"."""
    components: SetupComponents = SetupComponents()
    custom_fields: List[SetupFieldIn] = []


class SetupOut(BaseModel):
    """A setup as its owner or another logged-in member sees it."""
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    components: SetupComponents
    custom_fields: List[SetupFieldOut] = []
    photos: List[SetupPhotoOut] = []
    has_content: bool = False
    # Same tally shape as media — MediaReactionCount is just (emoji, count, mine).
    # Deliberately absent from SetupSharedOut: the public link stays minimal.
    reactions: List[MediaReactionCount] = []
    reaction_total: int = 0


class SetupSharedOut(BaseModel):
    """The public, token-authorized view.

    Deliberately NOT UserPublic: that carries `role` (telling a stranger who the
    admin is), plus `is_online` / `last_seen` (publishing "this person is at home
    right now" on an unauthenticated URL), `created_at` and `is_active`. Nor any
    user_id — that's a handle into /api/users/{id}. A public URL is the internet;
    this is the recap's money rule applied to PII.
    """
    username: str
    avatar_url: Optional[str] = None
    components: SetupComponents
    custom_fields: List[SetupFieldOut] = []
    photos: List[SetupPhotoOut] = []


class SetupShareOut(BaseModel):
    token: Optional[str] = None

# ── Craving Chat ──────────────────────────────────────────────────────────────

# Lot 3: a quick poll has 2 to 6 choices of at most 60 characters.
CHAT_POLL_MIN_OPTIONS = 2
CHAT_POLL_MAX_OPTIONS = 6
CHAT_POLL_OPTION_MAX_LEN = 60
CHAT_POLL_MIN_DURATION_MINUTES = 5
CHAT_POLL_MAX_DURATION_MINUTES = 7 * 24 * 60


class ChatMessageCreate(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    reply_to_id: Optional[int] = None
    # Lot 3: a quick poll — `content` is its question.
    poll_options: Optional[List[str]] = None
    # Optional countdown in minutes (e.g. 15, 60, 1440); None = no expiry.
    poll_duration_minutes: Optional[int] = Field(
        None, ge=CHAT_POLL_MIN_DURATION_MINUTES, le=CHAT_POLL_MAX_DURATION_MINUTES,
    )

    @field_validator("content")
    @classmethod
    def _check_content(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Message content cannot be blank")
        return cleaned

    @field_validator("poll_options")
    @classmethod
    def _check_poll(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return v
        labels = [" ".join(o.split()) for o in v]
        if not CHAT_POLL_MIN_OPTIONS <= len(labels) <= CHAT_POLL_MAX_OPTIONS:
            raise ValueError(f"A poll has {CHAT_POLL_MIN_OPTIONS} to {CHAT_POLL_MAX_OPTIONS} choices")
        if any(not label or len(label) > CHAT_POLL_OPTION_MAX_LEN for label in labels):
            raise ValueError(f"A choice has 1 to {CHAT_POLL_OPTION_MAX_LEN} characters")
        if len({label.casefold() for label in labels}) != len(labels):
            raise ValueError("Two choices are the same")
        return labels


class ChatVoteIn(BaseModel):
    option_id: int = Field(..., ge=1)


class ChatMessageUpdate(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)

    @field_validator("content")
    @classmethod
    def _check_content(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Message content cannot be blank")
        return cleaned


class ChatReactionIn(BaseModel):
    # Deliberately free text (not a fixed set like Media/Activity's
    # REACTION_EMOJI) — sourced from the OS's own emoji picker on the
    # frontend. Long enough for a ZWJ sequence or a skin-tone modifier
    # (multi-codepoint emoji can run past 4-8 UTF-16 code units).
    emoji: str = Field(..., min_length=1, max_length=16)


class ChatReactionOut(BaseModel):
    emoji: str
    count: int
    mine: bool = False
    users: List[str] = []


class ChatMessageReplyPreview(BaseModel):
    id: int
    username: str
    content: str
    has_image: bool = False  # lot 3: "Photo" when the caption is empty


class ChatMentionOut(BaseModel):
    user_id: int
    username: str


class PinnedMessageOut(BaseModel):
    id: int
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    content: str
    created_at: datetime
    has_image: bool = False


class ChatLinkPreviewOut(BaseModel):
    url: str
    title: Optional[str] = None
    description: Optional[str] = None
    image_url: Optional[str] = None
    site_name: Optional[str] = None


class ChatPollOptionOut(BaseModel):
    id: int
    label: str
    count: int
    voters: List[str] = Field(default_factory=list)


class ChatPollOut(BaseModel):
    """A poll's choices with their counts, voter names, optional expiry and the viewer's choice."""
    options: List[ChatPollOptionOut]
    total: int
    my_option_id: Optional[int] = None
    expires_at: Optional[datetime] = None
    closed: bool = False


class ChatMessageOut(BaseModel):
    id: int
    event_id: int
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    is_admin: bool = False
    content: str
    created_at: datetime
    edited_at: Optional[datetime] = None
    is_mine: bool = False
    reply_to: Optional[ChatMessageReplyPreview] = None
    reactions: List[ChatReactionOut] = []
    link_preview: Optional[ChatLinkPreviewOut] = None
    mentions: List[ChatMentionOut] = []
    image_url: Optional[str] = None
    poll: Optional[ChatPollOut] = None
    warmup: Optional["WarmUpSessionOut"] = None


# ── WAN Warmups ───────────────────────────────────────────────────────────────

class WarmUpCreate(BaseModel):
    game_name: str = Field(..., min_length=1, max_length=60)
    note: Optional[str] = Field(None, max_length=140)
    starts_at: datetime
    max_players: Optional[int] = Field(None, ge=2, le=32)
    notify_crew: bool = True

    @field_validator("game_name")
    @classmethod
    def trim_game(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Game name cannot be empty")
        return s

    @field_validator("note")
    @classmethod
    def trim_note(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = v.strip()
        return s or None


class WarmUpRsvpIn(BaseModel):
    status: Literal["in", "late", "out"]


class WarmUpRsvpOut(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str] = None
    status: str
    updated_at: Optional[datetime] = None


class WarmUpSessionOut(BaseModel):
    id: int
    created_by: int
    creator_username: str
    creator_avatar_url: Optional[str] = None
    event_id: Optional[int] = None
    chat_message_id: Optional[int] = None
    game_name: str
    note: Optional[str] = None
    starts_at: datetime
    expires_at: datetime
    max_players: Optional[int] = None
    status: str
    in_count: int
    late_count: int
    my_status: Optional[str] = None
    rsvps: List[WarmUpRsvpOut] = []
    recap_posted_at: Optional[datetime] = None
    created_at: Optional[datetime] = None


class WarmUpActiveOut(BaseModel):
    sessions: List[WarmUpSessionOut] = []
    pre_lan_count: int = 0
    next_lan_title: Optional[str] = None


# ── Achievements (100 Succès & Streaks, 1.8.0 Jalon 5) ────────────────────────

class AchievementItemOut(BaseModel):
    code: str
    category: str
    xp: int
    repeatable: bool = False
    max_tier: int = 1
    secret: bool = False
    requires_feature: Optional[str] = None
    unlocked: bool = False
    tier: int = 0
    times_earned: int = 0
    xp_awarded: int = 0
    progress: int = 0
    target: int = 1
    unlocked_at: Optional[datetime] = None
    last_unlocked_at: Optional[datetime] = None


class AchievementSummaryOut(BaseModel):
    user_id: int
    username: str
    unlocked_count: int
    total_count: int
    login_streak: int = 0
    best_login_streak: int = 0
    items: List[AchievementItemOut] = []


class AchievementClientEventIn(BaseModel):
    event: str = Field(..., min_length=1, max_length=64)


ChatMessageOut.model_rebuild()


class ChatLanOut(BaseModel):
    """A LAN of the thread: where the screen puts its separator."""
    id: int
    title: str
    start_date: date
    end_date: date


class ChatMemberOut(BaseModel):
    """Someone who can be @-mentioned: every active member."""
    user_id: int
    username: str
    avatar_url: Optional[str] = None


class ChatSeenOut(BaseModel):
    message_id: int
    count: int


class ChatUnreadOut(BaseModel):
    """GET /chat/unread: messages of others past the last one read (capped),
    and whether the member asked for a notification on every message."""
    count: int
    notify_all: bool


class ChatReadIn(BaseModel):
    message_id: int = Field(..., ge=1)


class ChatNotifyIn(BaseModel):
    enabled: bool


class ChatThreadOut(BaseModel):
    """GET /chat/messages: a page of the continuous thread, oldest first; the
    LANs (separators), the members (@-mentions); `can_write` is false until the
    crew has a LAN (a message belongs to one)."""
    messages: List[ChatMessageOut]
    has_more: bool
    lans: List[ChatLanOut]
    members: List[ChatMemberOut]
    can_write: bool
    # Lot 2: where the viewer had read up to when this page was asked for (the
    # "New messages" line), and how many members have read their latest
    # message (a count, never a list of names).
    last_read_id: int = 0
    seen_by: Optional[ChatSeenOut] = None
