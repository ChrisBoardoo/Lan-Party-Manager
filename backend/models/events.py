from sqlalchemy import Column, Integer, String, Boolean, Date, DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class LanEvent(Base):
    __tablename__ = "lan_events"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    location = Column(String, nullable=True)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    capacity = Column(Integer, nullable=True)
    cover_image_url = Column(String, nullable=True)
    # Planning ("Calendar View") per-event overrides of the two toggles. NULL =
    # inherit the global default (app_settings planning_default_can_*). See
    # router_planning._effective_toggles.
    planning_can_propose = Column(Boolean, nullable=True)
    planning_can_vote = Column(Boolean, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    # At most one pinned Craving Chat message per event — NULL (every event
    # by default) means nothing is pinned. See router_chat.py's pin/unpin
    # endpoints. No sa.ForeignKey() enforced at the DB level (see
    # 0027_chat_pinned_message.py), same convention as every other
    # cross-table integer column added post-creation in this app.
    # use_alter: lan_events ↔ chat_messages reference each other, and without
    # it SQLAlchemy warned "Can't sort tables for DROP" at every drop_all (818
    # times per test run) and could one day refuse to drop them at all.
    pinned_message_id = Column(
        Integer, ForeignKey("chat_messages.id", use_alter=True, name="fk_lan_events_pinned_message"), nullable=True,
    )

    creator = relationship("User", foreign_keys=[created_by])
    rsvps = relationship("EventRSVP", back_populates="event", cascade="all, delete-orphan")
    sponsors = relationship("Sponsor", back_populates="event", cascade="all, delete-orphan")
    prizes = relationship("Prize", back_populates="event", cascade="all, delete-orphan")
    schedule_blocks = relationship("ScheduleBlock", back_populates="event", cascade="all, delete-orphan")
    # Explicit foreign_keys on both sides of this pair of relationships:
    # lan_events and chat_messages are now connected by two independent FK
    # columns in opposite directions (chat_messages.event_id and this
    # pinned_message_id), and SQLAlchemy can't auto-resolve which one a bare
    # relationship() between the two tables means without being told.
    pinned_message = relationship("ChatMessage", foreign_keys=[pinned_message_id])
    trophy_editions = relationship("EventTrophy", back_populates="event", cascade="all, delete-orphan")
    meals = relationship("EventMeal", back_populates="event", cascade="all, delete-orphan")
    # No delete cascade: deleting an event keeps its captured games, which
    # fall back to the global stats (SQLAlchemy nulls their event_id).
    lol_matches = relationship("LolMatch", back_populates="event")
    # Same for game time: the sessions stay, counted outside any LAN.
    game_sessions = relationship("GameSession", back_populates="event")


class Sponsor(Base):
    __tablename__ = "sponsors"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    name = Column(String, nullable=False)
    banner_url = Column(String, nullable=True)
    banner_type = Column(String, nullable=True)  # "image" (png/gif) | "video" (webm)
    link_url = Column(String, nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="sponsors")


class Prize(Base):
    __tablename__ = "prizes"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    photo_url = Column(String, nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="prizes")


class Announcement(Base):
    """An admin-posted PA message shown as a dismissible banner across the app
    (and optionally fanned out to Discord). `event_id` is informational context;
    NULL = a global announcement. Expired rows are filtered out at read time."""
    __tablename__ = "announcements"

    id = Column(Integer, primary_key=True, index=True)
    message = Column(Text, nullable=False)
    level = Column(String, nullable=False, default="info")  # "info" | "alert"
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)  # null = global
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    expires_at = Column(DateTime, nullable=True)

    creator = relationship("User", foreign_keys=[created_by])


class EventRSVP(Base):
    __tablename__ = "event_rsvps"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    status = Column(String, nullable=False)  # "in" or "out"
    arrival_date = Column(Date, nullable=True)
    departure_date = Column(Date, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, onupdate=func.now())

    event = relationship("LanEvent", back_populates="rsvps")
    user = relationship("User", back_populates="event_rsvps")

    __table_args__ = (UniqueConstraint("event_id", "user_id"),)

class EventInvite(Base):
    __tablename__ = "event_invites"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    code = Column(String, unique=True, index=True, nullable=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    creator = relationship("User", foreign_keys=[created_by])


class ScheduleBlock(Base):
    """A game slot on an event's planning — the unit of the Planning calendar.
    Proposed (the crew answers "I'm in" / "can't make it" on its slot, see
    BlockVote) or locked (it's set: the kiosk's "up next" reads it). Since
    1.6.0 every slot is on the half hour, within one day of the planning
    (10:00 to 04:00 the next morning, router_planning). Hour granularity lives
    only here and in BlockVote — LanEvent/EventRSVP stay day-granular."""
    __tablename__ = "schedule_blocks"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    game = Column(String, nullable=False)  # free text for the MVP (future: FK into a Game Library)
    # The proposal's slot, the one the crew answers on. NULL on proposals made
    # before 1.6.0 (a game name without a time, "to place"). While locked it
    # follows the locked slot, so unlocking puts the proposal back there.
    proposed_start = Column(DateTime, nullable=True)
    proposed_end = Column(DateTime, nullable=True)
    status = Column(String, nullable=False, default="proposed")  # "proposed" | "locked"
    # Set when the slot is locked; surfaces on the kiosk ("up next", countdown).
    locked_start = Column(DateTime, nullable=True)
    locked_end = Column(DateTime, nullable=True)
    # Calendar-view palette key (e.g. "peacock"). NULL = not explicitly
    # chosen — the frontend derives a deterministic default from `game` (see
    # calendarColors.ts) so older blocks still get a color.
    color = Column(String, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="schedule_blocks")
    creator = relationship("User", foreign_keys=[created_by])
    votes = relationship("BlockVote", back_populates="block", cascade="all, delete-orphan")


class BlockVote(Base):
    """One member's answer to a proposal's slot: `slot_start` is the block's
    `proposed_start` when they answered, `available` is "I'm in" (true) or
    "can't make it" (false). Only the answers given to the block's current
    slot count; moving the proposal leaves the others in place (stale, never
    deleted for the member: the monthly contract counts rows by `created_at`).

    Before 1.6.0 a row approved one hour of a per-game heatmap. Those rows
    are kept with `hour_vote` set (migration 0048) and count for nothing."""
    __tablename__ = "block_votes"

    id = Column(Integer, primary_key=True, index=True)
    block_id = Column(Integer, ForeignKey("schedule_blocks.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    slot_start = Column(DateTime, nullable=False)  # the proposed_start answered (an hour, for an hour vote)
    available = Column(Boolean, nullable=False, default=True, server_default="1")
    hour_vote = Column(Boolean, nullable=False, default=False, server_default="0")
    created_at = Column(DateTime, server_default=func.now())

    block = relationship("ScheduleBlock", back_populates="votes")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("block_id", "user_id", "slot_start"),)

class RecapShare(Base):
    """A revocable public link to one event's recap. Token-only auth, mirroring
    the kiosk — but per-event, so it lives in a table rather than app_settings.

    The payload served against this token NEVER includes money: a public URL is
    the internet. See router_recap."""
    __tablename__ = "recap_shares"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    token = Column(String, nullable=False, unique=True, index=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", foreign_keys=[event_id])
    creator = relationship("User", foreign_keys=[created_by])

class EventReminderSent(Base):
    __tablename__ = "event_reminders_sent"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    sent_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "user_id"),)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class LanCountdownSent(Base):
    """One row per countdown reminder delivered (J-10, J-7, J-1 before an
    event): the daily job's idempotency gate, so a restart or a second run on
    the same day never notifies anyone twice. See lan_reminders.py."""
    __tablename__ = "lan_countdown_sent"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    days_before = Column(Integer, nullable=False)
    sent_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "user_id", "days_before"),)


class EventBingoCell(Base):
    """One cell of a collaborative LAN Bingo board (1.8.0-rc2 Jalon 4)."""
    __tablename__ = "event_bingo_cells"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    grid_size = Column(Integer, nullable=False, default=4, server_default="4")
    position = Column(Integer, nullable=False)
    label = Column(String(100), nullable=False)
    status = Column(String(16), nullable=False, default="open", server_default="open")  # open | pending | validated
    claimed_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    claimed_note = Column(String(200), nullable=True)
    claimed_at = Column(DateTime, nullable=True)
    media_id = Column(Integer, ForeignKey("media_items.id"), nullable=True)
    validated_at = Column(DateTime, nullable=True)

    event = relationship("LanEvent")
    claimer = relationship("User", foreign_keys=[claimed_by])
    media = relationship("MediaItem", foreign_keys=[media_id])
    votes = relationship("EventBingoVote", back_populates="cell", cascade="all, delete-orphan")

    __table_args__ = (
        UniqueConstraint("event_id", "position", name="uq_event_bingo_cell_pos"),
    )


class EventBingoVote(Base):
    """Peer validation vote for a pending LAN Bingo claim."""
    __tablename__ = "event_bingo_votes"

    id = Column(Integer, primary_key=True, index=True)
    cell_id = Column(Integer, ForeignKey("event_bingo_cells.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    cell = relationship("EventBingoCell", back_populates="votes")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint("cell_id", "user_id", name="uq_event_bingo_vote"),
    )
