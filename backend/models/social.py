from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class ChatMessage(Base):
    """One message in an event's Craving Chat — a single group room per event,
    open to "in" RSVPs only, from 30 days before start to 15 days after end
    (see router_chat.py's _window_open / _is_attendee). Self-service delete
    only for v1 (a user can remove their own message) — no admin-delete
    column needed for that.

    `updated_at` is a poll watermark, not a display field — bumped by both a
    content edit *and* a reaction change (see router_chat.py's react
    endpoint), so the WS loop can detect "this row changed" without a new row
    being inserted. `edited_at` is the display-facing "(edited)" flag, set
    only by an actual content edit — reactions must not touch it.

    `updated_at` uses a client-side `default=` (evaluated by SQLAlchemy at
    INSERT time), not `server_default=func.now()` — a DB-level default here
    would need adding via an ALTER TABLE ADD COLUMN on any database that
    predates it, and SQLite refuses a non-constant (CURRENT_TIMESTAMP-like)
    default on that specific statement (hit live on a Raspberry Pi's older
    SQLite — see alembic/versions/0024_craving_chat_v2.py). A Python-side
    default sidesteps the DB entirely, so it works the same on a fresh
    install and a migrated one, regardless of SQLite version."""
    __tablename__ = "chat_messages"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    content = Column(Text, nullable=False)
    reply_to_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, default=datetime.utcnow, index=True)  # the WS poll's watermark (0056)
    edited_at = Column(DateTime, nullable=True)
    # Best-effort Open Graph unfurl of the first link in the message, fetched
    # once server-side in the background (see router_chat.py / link_preview.py)
    # and cached here — never re-fetched per viewer. All null until the
    # background fetch lands, or forever if the link had nothing to show.
    link_preview_url = Column(String, nullable=True)
    link_preview_title = Column(String, nullable=True)
    link_preview_description = Column(Text, nullable=True)
    link_preview_image_url = Column(String, nullable=True)
    link_preview_site_name = Column(String, nullable=True)
    # Lot 3 (0058): a photo (WebP, no metadata) or a GIF (as sent), under
    # uploads/chat/; the content is then its caption, possibly empty. A poll's
    # content is its question, its choices are poll_options, and
    # poll_expires_at (0060) optionally closes voting after a countdown.
    image_url = Column(String, nullable=True)
    poll_expires_at = Column(DateTime, nullable=True)

    # Explicit foreign_keys: lan_events.pinned_message_id (see LanEvent) is a
    # second, opposite-direction FK between these two tables, so this can't
    # be left to auto-detection.
    event = relationship("LanEvent", foreign_keys=[event_id])
    user = relationship("User")
    reply_to = relationship("ChatMessage", remote_side=[id])
    reactions = relationship(
        "ChatMessageReaction", cascade="all, delete-orphan", passive_deletes=False
    )
    mentions = relationship(
        "ChatMessageMention", cascade="all, delete-orphan", passive_deletes=False
    )
    poll_options = relationship(
        "ChatPollOption", order_by="ChatPollOption.position", cascade="all, delete-orphan", passive_deletes=False
    )
    poll_votes = relationship("ChatPollVote", cascade="all, delete-orphan", passive_deletes=False)
    warmup = relationship("WarmUpSession", foreign_keys="WarmUpSession.chat_message_id", uselist=False)


class ChatMessageReaction(Base):
    """One user's single reaction on one message — WhatsApp-style: at most one
    emoji per (message, user); picking a different emoji replaces it, picking
    the same one again removes it (see router_chat.py's react endpoint). Any
    emoji string is accepted (sourced from the OS's own emoji picker on the
    frontend), unlike Media/Activity reactions' fixed REACTION_EMOJI set."""
    __tablename__ = "chat_message_reactions"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    emoji = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    user = relationship("User")

    __table_args__ = (UniqueConstraint("message_id", "user_id"),)


class ChatMessageMention(Base):
    """One (message, mentioned user) pair — who got @-mentioned in a given
    chat message. Populated by router_chat.py by matching @username tokens
    against the event's own attendee list (never a free-form regex token),
    so this table only ever holds mentions the autocomplete itself could
    have proposed. Drives both the frontend's server-confirmed highlighting
    (ChatMessageOut.mentions) and the targeted "you were mentioned" desktop
    notification (a recipient-scoped ActivityLog row — see router_chat.py's
    post_message)."""
    __tablename__ = "chat_message_mentions"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    user = relationship("User")

    __table_args__ = (UniqueConstraint("message_id", "user_id"),)


class ChatPollOption(Base):
    """A choice of a quick poll in the chat (lot 3 of 1.6.0, 0058): 2 to 6 per
    poll, in `position` order. Written with the message, never edited."""
    __tablename__ = "chat_poll_options"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=False, index=True)
    position = Column(Integer, nullable=False)
    label = Column(String, nullable=False)


class ChatPollVote(Base):
    """A member's vote on a chat poll: one per poll (unique on message, user).
    Voting another choice moves it, voting the same one again takes it back
    (router_chat.vote). Counts only on screen, never names."""
    __tablename__ = "chat_poll_votes"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=False, index=True)
    option_id = Column(Integer, ForeignKey("chat_poll_options.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    # So a flush deletes the votes before the choices they point at.
    option = relationship("ChatPollOption")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_chat_poll_votes_message_user"),)


class ChatRead(Base):
    """Where a member is in the chat thread (router_chat.py, lot 2 of 1.6.0):
    the last message they read — it only moves forward —, whether they want a
    notification for every message (opt-in: the eve of a LAN would drown them
    otherwise) and when the last one left, for its cap. One row per member,
    written the first time they read the thread."""
    __tablename__ = "chat_reads"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    last_read_message_id = Column(Integer, nullable=False, default=0, server_default="0")
    notify_all = Column(Boolean, nullable=False, default=False, server_default="0")
    last_notified_at = Column(DateTime, nullable=True)

class LiveStream(Base):
    __tablename__ = "livestreams"

    id = Column(Integer, primary_key=True, index=True)
    channel_name = Column(String, nullable=False)
    title = Column(String, nullable=True)
    is_active = Column(Boolean, default=True)
    stream_type = Column(String, default="channel")  # "channel" or "clip"
    clip_slug = Column(String, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by])


class MediaItem(Base):
    __tablename__ = "media_items"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String, nullable=False)
    original_name = Column(String, nullable=False)
    file_type = Column(String, nullable=False)   # "image" | "video"
    mime_type = Column(String, nullable=False)
    file_size = Column(Integer, nullable=False)
    url = Column(String, nullable=False)
    thumbnail_url = Column(String, nullable=True)
    caption = Column(String, nullable=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)
    uploaded_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    # "gallery" (default) | "bingo" (isolated to Bingo LAN & Wrapped) | "bingo_shared" (opt-in to gallery)
    source = Column(String(24), nullable=False, default="gallery", server_default="gallery")
    created_at = Column(DateTime, server_default=func.now())

    uploader = relationship("User", foreign_keys=[uploaded_by])
    event = relationship("LanEvent", foreign_keys=[event_id])
    # The cascade is load-bearing, not tidiness: SQLite doesn't enforce foreign
    # keys by default and the delete endpoints call db.delete(item), so without
    # it every deleted photo leaves its reactions behind as orphans.
    #
    # Named reaction_rows, not reactions, deliberately: the router attaches a
    # `reactions` attribute holding the *aggregated* per-emoji counts that
    # MediaItemOut serialises, and that name has to stay free for it.
    reaction_rows = relationship("MediaReaction", back_populates="media", cascade="all, delete-orphan")


class MediaReaction(Base):
    """One member's emoji reaction to one media item. Existence of a row = the
    reaction; re-posting the same emoji removes it (a toggle). Mirrors BlockVote
    — a thin join row with a unique constraint — rather than a score column on
    MediaItem, so "best of" stays derived from the crew's actual votes."""
    __tablename__ = "media_reactions"

    id = Column(Integer, primary_key=True, index=True)
    media_id = Column(Integer, ForeignKey("media_items.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    emoji = Column(String, nullable=False)  # validated against router_media.REACTION_EMOJI
    created_at = Column(DateTime, server_default=func.now())

    media = relationship("MediaItem", back_populates="reaction_rows")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("media_id", "user_id", "emoji"),)

class UserSetup(Base):
    """One member's gaming PC. 1:1 with the user, created lazily on first save.

    **Why the 14 components are columns and not rows.** A generic
    setup_entries(slot, label, value) table would make "Graphic Card" *data* —
    English forever, on every install, seeded at migration time and unfixable
    without a data migration. This app enforces EN/FR parity in CI. So the fixed
    vocabulary is columns whose names ARE the i18n keys (`setup.field.graphics_card`),
    rendered through t(). Custom fields are user-authored and correctly NOT
    translated — which is exactly why they live in a different table with a
    `label` column. Not on `User`, either: 14 nullable columns on the table every
    auth check and every roster page loads, for a feature that ships off.

    **Why share_token lives here.** RecapShare needed its own table because it
    hangs off lan_events, which another feature owns. This table is already 1:1
    with the owner, so a second 1:1 table would be a join for nothing — and
    having no `created_by` column is what makes owner-mints-own-link structural:
    the owner IS user_id, and no route can name anybody else.
    """
    __tablename__ = "user_setups"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, unique=True, index=True)

    motherboard = Column(String, nullable=True)
    cpu = Column(String, nullable=True)
    cooler = Column(String, nullable=True)
    graphics_card = Column(String, nullable=True)
    ram = Column(String, nullable=True)
    power_supply = Column(String, nullable=True)
    fans = Column(String, nullable=True)
    storage = Column(String, nullable=True)
    pc_case = Column(String, nullable=True)  # `case` is a SQL keyword AND shadows sqlalchemy.case
    display = Column(String, nullable=True)
    keyboard = Column(String, nullable=True)
    mouse = Column(String, nullable=True)
    headset = Column(String, nullable=True)
    mic = Column(String, nullable=True)

    share_token = Column(String, nullable=True, unique=True, index=True)
    share_created_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    user = relationship("User", foreign_keys=[user_id])
    # Cascades are load-bearing, not tidiness: SQLite doesn't enforce FKs by
    # default and the routers call db.delete(). Same reason as MediaItem.reaction_rows.
    fields = relationship("UserSetupField", back_populates="setup", cascade="all, delete-orphan")
    photos = relationship("UserSetupPhoto", back_populates="setup", cascade="all, delete-orphan")
    reactions = relationship("SetupReaction", back_populates="setup", cascade="all, delete-orphan")


class UserSetupField(Base):
    """A member-invented field ("Chair", "Deskpad", "Streamdeck"). Custom ONLY —
    the 14 fixed components are columns on UserSetup so their labels can be
    translated. Capped in the router, not the schema."""
    __tablename__ = "user_setup_fields"

    id = Column(Integer, primary_key=True, index=True)
    setup_id = Column(Integer, ForeignKey("user_setups.id"), nullable=False, index=True)
    label = Column(String, nullable=False)
    value = Column(String, nullable=True)
    sort_order = Column(Integer, default=0)

    setup = relationship("UserSetup", back_populates="fields")


class UserSetupPhoto(Base):
    """A photo of the rig. Rows rather than photo_1_url..photo_5_url: five columns
    would make deletion a shuffle and would bake the cap into the schema, where
    changing it later means a migration. Capped at 5 in the router instead."""
    __tablename__ = "user_setup_photos"

    id = Column(Integer, primary_key=True, index=True)
    setup_id = Column(Integer, ForeignKey("user_setups.id"), nullable=False, index=True)
    url = Column(String, nullable=False)
    caption = Column(String, nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, server_default=func.now())

    setup = relationship("UserSetup", back_populates="photos")


class SetupReaction(Base):
    """One member's emoji reaction to one member's rig — the MediaReaction shape
    applied to a setup. Row existence = the reaction; the same emoji again is a
    toggle-off. Unlike MediaItem, the relationship can simply be called
    `reactions`: SetupOut is built by hand in router_setup rather than
    from_attributes, so there's no monkey-patch fighting over the name."""
    __tablename__ = "setup_reactions"

    id = Column(Integer, primary_key=True, index=True)
    setup_id = Column(Integer, ForeignKey("user_setups.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    emoji = Column(String, nullable=False)  # validated against router_media.REACTION_EMOJI
    created_at = Column(DateTime, server_default=func.now())

    setup = relationship("UserSetup", back_populates="reactions")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("setup_id", "user_id", "emoji"),)


class WarmUpSession(Base):
    """An express online gaming session ("WAN Warmup") organized between LANs.

    Auto-links to the upcoming LAN for pre-LAN warm-up counters and optionally
    posts an interactive card in Craving Chat via `chat_message_id`.
    """

    __tablename__ = "warmup_sessions"

    id = Column(Integer, primary_key=True, index=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    chat_message_id = Column(Integer, ForeignKey("chat_messages.id"), nullable=True, index=True)
    game_name = Column(String(60), nullable=False)
    note = Column(String(140), nullable=True)
    starts_at = Column(DateTime, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    max_players = Column(Integer, nullable=True)
    status = Column(String(16), nullable=False, server_default="open")
    reminded_at = Column(DateTime, nullable=True)
    recap_posted_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by])
    rsvps = relationship("WarmUpRSVP", cascade="all, delete-orphan", passive_deletes=False)


class WarmUpRSVP(Base):
    """One member's 1-tap RSVP status ('in' | 'late' | 'out') for a WAN Warmup."""

    __tablename__ = "warmup_rsvps"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("warmup_sessions.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    status = Column(String(12), nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, server_default=func.now())

    user = relationship("User")

    __table_args__ = (UniqueConstraint("session_id", "user_id", name="uq_warmup_rsvp_session_user"),)


class UserAchievement(Base):
    """Persisted Steam/GitHub-style achievements unlocked by a user (1.8.0 Jalon 5)."""

    __tablename__ = "user_achievements"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    code = Column(String(40), nullable=False)
    tier = Column(Integer, nullable=False, default=1, server_default="1")
    times_earned = Column(Integer, nullable=False, default=1, server_default="1")
    xp_awarded = Column(Integer, nullable=False, default=0, server_default="0")
    meta_json = Column(Text, nullable=True)
    unlocked_at = Column(DateTime, default=datetime.utcnow, server_default=func.now(), nullable=False)
    last_unlocked_at = Column(DateTime, default=datetime.utcnow, server_default=func.now(), nullable=False)

    user = relationship("User", foreign_keys=[user_id])

    __table_args__ = (UniqueConstraint("user_id", "code", name="uq_user_achievement"),)
