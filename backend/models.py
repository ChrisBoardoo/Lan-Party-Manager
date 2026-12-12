from datetime import datetime

from sqlalchemy import (
    JSON, Column, Integer, String, Float, Boolean, Date,
    DateTime, ForeignKey, Index, Text, UniqueConstraint, text
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    role = Column(String, default="user")  # "admin", "treasurer", "user"
    avatar_url = Column(String, nullable=True)
    phone = Column(String, nullable=True)  # optional contact for settling shared costs
    clothing_size = Column(String, nullable=True)
    is_meal_prep_volunteer = Column(Boolean, default=False)
    is_tournament_organizer = Column(Boolean, default=False)
    profile_complete = Column(Boolean, default=False)
    is_active = Column(Boolean, default=True)
    # NULL = never deleted. Set by an admin's full account deletion (which
    # anonymizes rather than removes the row — see alembic 0015). Separate
    # from is_active: deleted implies inactive, but inactive (a reversible
    # deactivation) doesn't imply deleted.
    deleted_at = Column(DateTime, nullable=True)
    # The username as it was *before* deletion scrubbed it — `username`
    # itself gets freed for reuse, so this is the only queryable record of
    # who a deleted row used to be (admin history view — see alembic 0016).
    deleted_username = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    # Last browser heartbeat (POST /api/presence/ping). Drives the "online now"
    # green dot on the HUB roster; NULL until a user's first ping.
    last_seen = Column(DateTime, nullable=True)
    # Planning "Calendar View" display preference — "list" | "calendar". NULL =
    # no preference saved yet, frontend falls back to "list". See md/2.features/calendarview.md.
    planning_schedule_view = Column(String, nullable=True)

    # Discord SSO — set when an account is created via, or linked to, Discord.
    # `discord_id` is the Discord user snowflake (unique); the other two are for display.
    discord_id = Column(String, unique=True, index=True, nullable=True)
    discord_username = Column(String, nullable=True)
    discord_avatar = Column(String, nullable=True)

    # Steam link — link-only (no sign-up via Steam, see md/2.features/Steam_Link.md):
    # `steam_id` is the SteamID64 (unique); the other two are for display, set
    # from GetPlayerSummaries on link. Unlike Discord's avatar (a hash you build
    # a URL from), `steam_avatar` is already a full URL — Steam's API returns
    # one directly.
    steam_id = Column(String, unique=True, index=True, nullable=True)
    steam_username = Column(String, nullable=True)
    steam_avatar = Column(String, nullable=True)

    # Riot ID ("GameName#TAG") — typed on the profile, not OAuth-verified (see
    # riot_id.py). `riot_id` is the display form as the member typed it;
    # `riot_id_key` its case-folded matching form, unique so two members can't
    # claim the same Riot account. Both NULL until set.
    riot_id = Column(String, nullable=True)
    riot_id_key = Column(String, unique=True, index=True, nullable=True)

    # Profile game library filter bar (sort, player range, playable/favorites
    # only), as JSON — saved on the account like planning_schedule_view, so it
    # follows the member between the browser and the desktop app. NULL = never
    # touched, frontend shows the defaults. Shape: schemas.GameLibraryFilters.
    games_library_filters = Column(Text, nullable=True)

    # The Hub's block arrangement (order, column, hidden) from its "Customize"
    # mode, as JSON — on the account for the same reason as the filters above.
    # NULL = never customized, frontend shows the default layout.
    # Shape: schemas.HubLayout.
    hub_layout = Column(Text, nullable=True)

    # Copied into every session token (`tv` claim). Bumping it — password
    # change or reset, deactivation, deletion — invalidates every token issued
    # before, see auth.revoke_sessions.
    token_version = Column(Integer, nullable=False, default=0, server_default="0")

    # Cards (see cards.py). `cards_level_base`: the XP level the member had when
    # cards first looked at them — level-up boosters start above it, so
    # switching the feature on doesn't pay out past levels. `cards_opt_out` is
    # unused: the opt-out was dropped on 2026-10-18 (see cards.scrub_faces). The
    # column, added by 0035 and already deployed, stays rather than costing a
    # migration that rebuilds `users` on the Pi's SQLite.
    cards_opt_out = Column(Boolean, nullable=False, default=False, server_default="0")
    cards_level_base = Column(Integer, nullable=True)
    # What the member wears (cosmetics.py, since 1.6.0): one of the avatar frames
    # they bought, and a colour on their name (NULL: none). name_effect keeps its
    # rc1 name but holds a cosmetics.NAME_COLORS key since rc4; an rc1–rc3 value
    # (holo, gold, rainbow) reads as cosmetics.LEGACY_NAME_EFFECTS says.
    avatar_frame = Column(String, nullable=True)
    name_effect = Column(String, nullable=True)

    expenses = relationship("Expense", foreign_keys="Expense.created_by", back_populates="creator")
    tournaments = relationship("Tournament", back_populates="organizer")
    team_memberships = relationship("TeamMember", back_populates="user")
    event_rsvps = relationship("EventRSVP", back_populates="user", cascade="all, delete-orphan")
    game_library = relationship(
        "UserGameLibrary", back_populates="user", cascade="all, delete-orphan"
    )
    game_wishlist = relationship(
        "UserGameWishlist", back_populates="user", cascade="all, delete-orphan"
    )

    @property
    def has_password(self) -> bool:
        """False for Discord-only accounts (stored with the unusable-password
        sentinel). Derived purely from the column, so it's stable per row — read
        by UserOut via getattr. A real bcrypt hash always starts with '$2'."""
        return bool(self.hashed_password) and self.hashed_password.startswith("$2")


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    description = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    category = Column(String, default="general")
    date = Column(Date, nullable=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    # Who actually fronted the money. Nullable for legacy rows (fall back to
    # created_by). Drives the pro-rata who-owes-whom settlement.
    paid_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by], back_populates="expenses")
    payer = relationship("User", foreign_keys=[paid_by])
    event = relationship("LanEvent", foreign_keys=[event_id])


class SettlementPayment(Base):
    """What a debtor declared sending to a creditor for one event ("payment
    sent"). `amount` is the money sent, accumulated over successive marks for
    the same pair (one row per pair, see the unique constraint); it counts in
    the balances, so whatever changes afterwards (a late receipt, new dates)
    shows up as what's still owed. Deleting the row reverses it.

    Rows from before 1.3.4 have no amount: they stay plain "paid" flags on the
    matching line, the way they always worked (see prorata._normalize_payments)."""
    __tablename__ = "settlement_payments"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)  # debtor
    to_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)    # creditor
    amount = Column(Float, nullable=True)
    marked_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "from_user_id", "to_user_id"),)


class Transfer(Base):
    """Money that went from one member to another for an event's split (1.4.2,
    Trésorerie 2.0) — one row per transfer, not one per pair: date, note and who
    entered it are kept, and several transfers on the same pair add up. Written
    by "payment sent" (the debtor, amount = their line) and by the treasurer or
    an admin (any amount, any two members, the real date). Counts in the
    balances like a SettlementPayment with an amount used to; those rows were
    copied here by migration 0040, and only the amount-less legacy flags are
    still read from settlement_payments."""
    __tablename__ = "transfers"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    to_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    amount_cents = Column(Integer, nullable=False)
    # When the money moved (the bank date), not when it was entered.
    transferred_on = Column(Date, nullable=False)
    note = Column(String, nullable=True)
    recorded_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    from_user = relationship("User", foreign_keys=[from_user_id])
    to_user = relationship("User", foreign_keys=[to_user_id])
    recorder = relationship("User", foreign_keys=[recorded_by])


class SettlementPlan(Base):
    """An event's "who owes whom" plan as it was shown, frozen so that a payment
    only changes the lines of the people it concerns (treso2.0.md § 2.3 bis).
    `lines` is JSON [[from_user_id, to_user_id, cents], …]; `baked_transfer_ids`
    the transfers already counted in it; `fingerprint` the split it was
    computed on (a changed expense or stay makes it stale); `frozen_on` the
    local day it started being shown — a transfer dated before that was made
    against an older plan and triggers a recompute instead."""
    __tablename__ = "settlement_plans"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    lines = Column(Text, nullable=False)
    baked_transfer_ids = Column(Text, nullable=False)
    fingerprint = Column(String, nullable=False)
    frozen_on = Column(Date, nullable=False)
    created_at = Column(DateTime, server_default=func.now())


class Tournament(Base):
    __tablename__ = "tournaments"

    id = Column(Integer, primary_key=True, index=True)
    # Display snapshot, copied from Game.name whenever game_id is set — the
    # kiosk, recap, bracket and activity feed all read this directly.
    game_name = Column(String, nullable=False)
    # The shared catalog entry per-game stats group by. NULL = a legacy
    # tournament the 0028 backfill couldn't match; an admin attaches it from
    # the Arena stats tab. ORM-level FK only (see 0028_tournament_game_id.py).
    game_id = Column(Integer, ForeignKey("games.id"), nullable=True, index=True)
    bracket_type = Column(String, default="single_elimination")
    event_type = Column(String, default="team")  # "team" | "individual"
    organizer_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)
    status = Column(String, default="pending")
    max_team_size = Column(Integer, default=2)
    # Best-of format (1, 3 or 5), copied onto each match when the brackets are
    # generated (Match.best_of): changing it later can't rewrite matches already
    # played. `final_best_of` is the final's own format in a knockout, NULL =
    # same as `best_of`. `allow_draws` only in a round robin played best-of-1.
    # All three locked once the brackets exist, like bracket_type (0046).
    best_of = Column(Integer, nullable=False, default=1, server_default="1")
    final_best_of = Column(Integer, nullable=True)
    allow_draws = Column(Boolean, nullable=False, default=False, server_default="0")
    created_at = Column(DateTime, server_default=func.now())

    organizer = relationship("User", back_populates="tournaments")
    event = relationship("LanEvent", foreign_keys=[event_id])
    game = relationship("Game", foreign_keys=[game_id])
    teams = relationship("Team", back_populates="tournament", cascade="all, delete-orphan")
    matches = relationship("Match", back_populates="tournament", cascade="all, delete-orphan")


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False)
    team_name = Column(String, nullable=False)
    score = Column(Integer, default=0)
    color = Column(String, nullable=True)
    seed = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    tournament = relationship("Tournament", back_populates="teams")
    members = relationship("TeamMember", back_populates="team", cascade="all, delete-orphan")
    matches_as_a = relationship("Match", foreign_keys="Match.team_a_id", back_populates="team_a")
    matches_as_b = relationship("Match", foreign_keys="Match.team_b_id", back_populates="team_b")


class TeamMember(Base):
    __tablename__ = "team_members"

    id = Column(Integer, primary_key=True, index=True)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False)
    player_name = Column(String, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    team = relationship("Team", back_populates="members")
    user = relationship("User", back_populates="team_memberships")


class Match(Base):
    __tablename__ = "matches"

    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False)
    round = Column(String, nullable=False)
    round_number = Column(Integer, default=1)
    match_number = Column(Integer, default=1)
    team_a_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    team_b_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    # Games won since 1.6.0 (0046): a match with rows in match_games is decided
    # by them, and the score only counts them. A match decided before keeps the
    # score it was given — often kills, which is how a LoL match was once won
    # with 10 kills against 11 — and has no games: that's how to tell them apart.
    score_a = Column(Integer, default=0)
    score_b = Column(Integer, default=0)
    winner_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    status = Column(String, default="pending")  # "pending", "in_progress", "completed"
    played_at = Column(DateTime, nullable=True)
    # Copied from the tournament when the brackets are generated (the final gets
    # Tournament.final_best_of). Decided once a side wins best_of // 2 + 1 games.
    best_of = Column(Integer, nullable=False, default=1, server_default="1")
    # Self-service score reporting: a participant submits a proposed result that
    # an organizer confirms. `reported_games` is the declaration, JSON in the
    # shape PUT …/result takes ([{winner, points_a, points_b}]), and
    # reported_score_a/b the games it gives each side. They stay set (report
    # pending) until confirm applies them like a result, or a reject clears
    # them. The live score/winner/advancement is never touched until then.
    reported_score_a = Column(Integer, nullable=True)
    reported_score_b = Column(Integer, nullable=True)
    reported_games = Column(Text, nullable=True)
    reported_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    reported_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    tournament = relationship("Tournament", back_populates="matches")
    team_a = relationship("Team", foreign_keys=[team_a_id], back_populates="matches_as_a")
    team_b = relationship("Team", foreign_keys=[team_b_id], back_populates="matches_as_b")
    games = relationship(
        "MatchGame", back_populates="match", order_by="MatchGame.game_number", cascade="all, delete-orphan"
    )


class MatchGame(Base):
    """One game of a match (0046): who won it, and an optional free score —
    kills, goals — shown next to it, with no effect on the bracket. NULL
    winner = a draw (round robin, best-of-1, draws allowed)."""
    __tablename__ = "match_games"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("matches.id"), nullable=False, index=True)
    game_number = Column(Integer, nullable=False)
    winner_team_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    points_a = Column(Integer, nullable=True)
    points_b = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    match = relationship("Match", back_populates="games")
    # Not read anywhere: it tells the unit of work a game goes before its team,
    # so deleting a tournament (teams and matches by cascade) deletes the games
    # first under the enforced foreign keys.
    winner_team = relationship("Team", foreign_keys=[winner_team_id])

    __table_args__ = (UniqueConstraint("match_id", "game_number", name="uq_match_game"),)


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


class GearItem(Base):
    """A piece of BYO kit for an event — either a member's **pledge** ("I'm
    bringing a switch") or an admin **request** ("we need a 4th monitor") that a
    member can claim. Per-event + per-user, mirroring the EventRSVP pattern;
    surfaces on the event card and the kiosk. Gated by the `gear` feature flag.

    `pledged_by` NULL = an open request nobody has committed to yet; claiming a
    request just sets `pledged_by`. `is_request` distinguishes an admin-posted
    need from a member's spontaneous bring. The personal "gear locker" (carryover
    suggestions) is derived by grouping a user's past pledges by name."""
    __tablename__ = "gear_items"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    category = Column(String, nullable=True)  # loose: network|power|display|peripheral|consumable|misc
    quantity = Column(Integer, default=1)
    note = Column(String, nullable=True)
    pledged_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    is_request = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    pledger = relationship("User", foreign_keys=[pledged_by])
    creator = relationship("User", foreign_keys=[created_by])


class GroceryItem(Base):
    """A food/drink shopping item for an event — a shared, collaborative list any
    attendee can add to (mirrors GearItem's per-event shape, but simpler: no
    claim/request workflow, just a direct "who's buying this" assignment plus a
    bought/not-bought checkbox). Gated by the `groceries` feature flag. No price
    field on purpose — actual cost splitting stays in Treasury, entered by hand
    by the treasurer once the shopping is done.

    `assigned_to` NULL = nobody's picked it up yet. `quantity` is a free-text
    string (not an int) so it can hold units groceries actually need ("2kg",
    "1 pack", "6") rather than just a bare count."""
    __tablename__ = "grocery_items"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    category = Column(String, nullable=True)  # free text, e.g. "Snacks", "Boissons"
    name = Column(String, nullable=False)
    quantity = Column(String, nullable=True)
    assigned_to = Column(Integer, ForeignKey("users.id"), nullable=True)
    is_bought = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    assignee = relationship("User", foreign_keys=[assigned_to])
    creator = relationship("User", foreign_keys=[created_by])


class EventChecklist(Base):
    """A member's **private** packing checklist for one event — nobody else, not
    even an admin, can read another user's row. One per (event, user).

    The 9 fixed items are columns rather than data, mirroring `UserSetup`: the
    vocabulary is fixed and translated (`checklist.field.computer` etc.), so
    column names ARE the i18n keys. Member-invented extras live in
    `EventChecklistField`, capped at 10 in the router — same split as
    UserSetup/UserSetupField."""
    __tablename__ = "event_checklists"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    computer = Column(Boolean, default=False)
    screen = Column(Boolean, default=False)
    screen_psu = Column(Boolean, default=False)
    keyboard_mouse = Column(Boolean, default=False)
    cables = Column(Boolean, default=False)
    mousepad = Column(Boolean, default=False)
    headset = Column(Boolean, default=False)
    vanity = Column(Boolean, default=False)
    backpack = Column(Boolean, default=False)

    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_checklist_event_user"),)

    event = relationship("LanEvent")
    user = relationship("User")
    fields = relationship(
        "EventChecklistField", back_populates="checklist",
        cascade="all, delete-orphan", order_by="EventChecklistField.sort_order",
    )


class EventChecklistField(Base):
    """A member-invented checklist row ("Passport", "Chair") — custom ONLY, same
    split as UserSetupField. Capped in the router, not the schema."""
    __tablename__ = "event_checklist_fields"

    id = Column(Integer, primary_key=True, index=True)
    checklist_id = Column(Integer, ForeignKey("event_checklists.id"), nullable=False, index=True)
    label = Column(String, nullable=False)
    checked = Column(Boolean, default=False)
    sort_order = Column(Integer, default=0)

    checklist = relationship("EventChecklist", back_populates="fields")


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


# NOTE: the old crew-wide `Invite` model was removed here (replaced by the
# per-event `EventInvite` above). Its `invites` table is intentionally left
# orphaned in existing databases — dropping it on SQLite means a table rebuild,
# which we avoid. Nothing maps to it anymore.


class ActivityLog(Base):
    __tablename__ = "activity_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    action = Column(String, nullable=False)
    entity_type = Column(String, nullable=True)
    entity_id = Column(Integer, nullable=True)
    description = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    # NULL (every entry before this column existed, and every add_activity()
    # call that doesn't pass it) = broadcast, visible to everyone, unchanged
    # behavior. Set = visible only to that one user — router_activity.py's
    # list_activity/activity_ws filter on it. Lets a targeted notification
    # (e.g. a chat @mention) reuse the desktop app's existing activity
    # poll/toast/click pipeline instead of a second, parallel one.
    recipient_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    user = relationship("User", foreign_keys=[user_id])
    # Named reaction_rows, not reactions — same reason as MediaItem: the router
    # attaches a `reactions` attribute holding the aggregated per-emoji counts
    # that ActivityLogOut serialises, and that name has to stay free for it.
    reaction_rows = relationship("ActivityReaction", back_populates="activity", cascade="all, delete-orphan")


class ActivityReaction(Base):
    """One member's emoji reaction to one activity feed entry — the MediaReaction
    shape applied to ActivityLog. Row existence = the reaction; the same emoji
    again removes it (a toggle)."""
    __tablename__ = "activity_reactions"

    id = Column(Integer, primary_key=True, index=True)
    activity_id = Column(Integer, ForeignKey("activity_logs.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    emoji = Column(String, nullable=False)  # validated against router_media.REACTION_EMOJI
    created_at = Column(DateTime, server_default=func.now())

    activity = relationship("ActivityLog", back_populates="reaction_rows")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("activity_id", "user_id", "emoji"),)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    admin_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    action = Column(String, nullable=False)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    admin = relationship("User", foreign_keys=[admin_id])


class AppSetting(Base):
    __tablename__ = "app_settings"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String, unique=True, nullable=False)
    value = Column(Text, nullable=True)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    token = Column(String, unique=True, index=True, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    user = relationship("User")


class MiniGameRun(Base):
    """An opened, not-yet-submitted mini-game run.

    Exists only so a submitted score can be tied to a server-issued token with a known
    start time — without it, `score` is just a number a client asserted. `submitted_at`
    makes the token single-use, so replaying the same request can't duplicate a row.
    """

    __tablename__ = "minigame_runs"

    id = Column(Integer, primary_key=True, index=True)
    token = Column(String, unique=True, index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game = Column(String, nullable=False)
    started_at = Column(DateTime, server_default=func.now())
    submitted_at = Column(DateTime, nullable=True)

    user = relationship("User")


class MiniGameScore(Base):
    """One finished, accepted run.

    `score` is deliberately generic: what it counts is defined per game in
    `minigames_registry.py`, because the planned games don't share a metric. `details`
    is that game's extra stats as a JSON object (kills/wave/level for NeonSurvivor) —
    displayed beside the score, never ranked on. Keeping them out of columns is what
    lets a new game ship without a migration.
    """

    __tablename__ = "minigame_scores"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game = Column(String, nullable=False, index=True)
    # Only solo runs are ever stored; the column exists so a future team-based game
    # can share this table instead of needing its own.
    mode = Column(String, nullable=False, default="solo")
    score = Column(Integer, nullable=False)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    user = relationship("User")

    # The leaderboard query is always "this game, best first".
    __table_args__ = (Index("ix_minigame_scores_game_score", "game", "score"),)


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


class Game(Base):
    """One entry in the shared game catalog — seeded at install time from a curated
    list (`games_catalog_seed.json`, ~100 LAN-friendly titles) and grown by members
    adding a game the seed doesn't have. `is_custom` distinguishes the two, but both
    live in the same table/namespace on purpose: a member-added game is looked up by
    name (case-insensitive) before creating a new row, so two members typing the same
    title land on the same `Game` and "games in common" matching works on it too —
    the whole point of a *shared* catalog instead of per-user free text like GearItem.

    `default_max_players` is the catalog's own number (from the seed, or unset for a
    custom addition); a member can override it for their own copy via
    `UserGameLibrary.max_players_override` (e.g. they only own 2 controllers for a
    4-player game). `notes` carries the seed's "style/points forts" blurb — stored but
    not surfaced in the UI yet."""
    __tablename__ = "games"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    genre = Column(String, nullable=True)
    default_max_players = Column(Integer, nullable=True)
    notes = Column(String, nullable=True)
    is_custom = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by])


class UserGameLibrary(Base):
    """A game a member owns/can host for the LAN. `max_players_override` is optional —
    when unset, the effective max is `Game.default_max_players`. `is_favorite` is the
    member's own "we play this at LANs" star, private to their library."""
    __tablename__ = "user_game_library"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    max_players_override = Column(Integer, nullable=True)
    is_favorite = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "game_id", name="uq_game_library_user_game"),)

    user = relationship("User", back_populates="game_library")
    game = relationship("Game")


class UserGameWishlist(Base):
    """A game a member wants to play at the LAN — doesn't need to own it. Kept
    separate from the library (rather than a boolean flag on one table) since the
    two lists are managed and displayed independently, and a game can be in both
    (e.g. wanting more copies/controllers for a game you already own)."""
    __tablename__ = "user_game_wishlist"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "game_id", name="uq_game_wishlist_user_game"),)

    user = relationship("User", back_populates="game_wishlist")
    game = relationship("Game")


class GameServer(Base):
    """A game server the crew plays on, typed in by an admin (Settings › Game
    servers, `servers_enabled`, default OFF): which game, and where to connect.
    Members read it on a LAN's page; the kiosk shows it without its password.

    `event_id` NULL = a permanent server, shown on every LAN's page; set = only
    that LAN's (deleted with it, router_events._DELETED). LPM never contacts the
    server itself: the instance usually can't reach the venue's network, and an
    admin-typed address probed from the backend would need its own security
    review. Generic on purpose — a crew's own server manager (CSM…) would be an
    add-on later, never a requirement."""
    __tablename__ = "game_servers"

    id = Column(Integer, primary_key=True, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    name = Column(String, nullable=True)  # "CS2 compé", when one game has two servers
    address = Column(String, nullable=False)  # IPv4, IPv6 or a host name; no scheme, no port
    port = Column(Integer, nullable=False)
    # The game server's own password, shown to signed-in members (never on the
    # kiosk). Stored like wifi_password: it's handed out, not a credential of LPM.
    password = Column(String, nullable=True)
    # Offer a "Join" link (steam://connect/…) — the admin knows which games
    # Steam can connect to; the catalog doesn't say.
    steam_join = Column(Boolean, nullable=False, default=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    created_at = Column(DateTime, server_default=func.now())

    game = relationship("Game")
    event = relationship("LanEvent")


# ── Crew merch (1.6.0, roadmap piste B) ──────────────────────────────────────
# A permanent showcase, switched on by an admin (`merch_enabled`, default OFF):
# each item links out to the crew's own shop (print on demand). LPM never takes
# an order or a payment and knows nothing of what anyone bought; the only member
# data is a self-declared "I own one". No event_id: merch belongs to no LAN.

class MerchItem(Base):
    __tablename__ = "merch_items"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)  # ≤ 80, rendered as text
    description = Column(Text, nullable=True)  # ≤ 500
    # Indicative "from" price in integer cents, in the instance's currency: the
    # real price is the shop's.
    price_cents = Column(Integer, nullable=True)
    link_url = Column(String, nullable=False)  # https only, opened with noopener
    sort_order = Column(Integer, nullable=False, default=0)
    featured = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, server_default=func.now())

    photos = relationship("MerchItemPhoto", order_by="MerchItemPhoto.sort_order", viewonly=True)


class MerchItemPhoto(Base):
    """Uploaded into LPM, never hot-linked from the shop (members' IPs, CSP)
    nor fetched server-side from a typed URL (SSRF). Re-encoded on upload, so
    no metadata survives. The first two are the front and the back."""
    __tablename__ = "merch_item_photos"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("merch_items.id"), nullable=False, index=True)
    url = Column(String, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, server_default=func.now())


class MerchOwned(Base):
    """"I own one": declared by the member, with a size or colour if they like.
    One row per member and item, so a double click can't make two."""
    __tablename__ = "merch_owned"
    __table_args__ = (UniqueConstraint("user_id", "item_id", name="uq_merch_owned_user_item"),)

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("merch_items.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    size = Column(String, nullable=True)
    color = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())


class UserCosmetic(Base):
    """A cosmetic bought with spendable XP (cosmetics.py, since 1.6.0): an
    avatar frame, which also unlocks the same effect on the name. Bought once,
    kept for good; `cost_xp` is what it took from the balance (cards.xp_spent).
    One row per member and item, so a double click can't buy twice."""
    __tablename__ = "user_cosmetics"
    __table_args__ = (UniqueConstraint("user_id", "item", name="uq_user_cosmetics_user_item"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    item = Column(String, nullable=False)  # frame_holo | frame_gold | frame_rainbow
    cost_xp = Column(Integer, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

# ── Trophies ─────────────────────────────────────────────────────────────────
# Crew-defined honours awarded per event. Deliberately NOT badges.py: badges are
# facts derivable from other data, recomputed on read and labelled by i18n code.
# A trophy is a human decision (a vote, or an admin's pick) — not derivable from
# anything — so it is stored, and its name/description are free text written by
# the crew in their own language, like an event title.

class Trophy(Base):
    """A trophy definition in the instance's "trophy cabinet". Reusable across
    editions: the same "Golden Rage-Quit" awarded every year builds a lineage of
    winners. Archived (never deleted) once someone has won it."""
    __tablename__ = "trophies"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    emoji = Column(String, nullable=True)
    image_url = Column(String, nullable=True)
    description = Column(Text, nullable=True)
    sort_order = Column(Integer, default=0)
    archived_at = Column(DateTime, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    editions = relationship("EventTrophy", back_populates="trophy", cascade="all, delete-orphan")


class EventTrophy(Base):
    """One trophy put in play at one event — an "edition".

    mode:   "vote" (attendees elect the winner) | "direct" (an admin picks)
    status: "draft" (admins only) → "voting" (vote mode) → "closed" (tally in,
            winners proposed, still hidden) → "revealed" (public, permanent).
            Direct mode goes draft → revealed."""
    __tablename__ = "event_trophies"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    trophy_id = Column(Integer, ForeignKey("trophies.id"), nullable=False, index=True)
    mode = Column(String, nullable=False, default="vote")
    status = Column(String, nullable=False, default="draft")
    revealed_at = Column(DateTime, nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "trophy_id", name="uq_event_trophy"),)

    event = relationship("LanEvent", back_populates="trophy_editions")
    trophy = relationship("Trophy", back_populates="editions")
    winners = relationship("EventTrophyWinner", back_populates="edition", cascade="all, delete-orphan")
    votes = relationship("TrophyVote", back_populates="edition", cascade="all, delete-orphan")


class EventTrophyWinner(Base):
    """A winner of one edition. Several rows = co-winners (a tied vote, or an
    admin naming a duo). `vote_count` is set when the winner came from a vote."""
    __tablename__ = "event_trophy_winners"

    id = Column(Integer, primary_key=True, index=True)
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    citation = Column(String, nullable=True)
    vote_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_trophy_id", "user_id", name="uq_event_trophy_winner"),)

    edition = relationship("EventTrophy", back_populates="winners")
    user = relationship("User")


class TrophyVote(Base):
    """One attendee's ballot for one edition — one vote each, changeable until
    the vote closes. Secret: the API never exposes voter → nominee to anyone
    but the voter themself."""
    __tablename__ = "trophy_votes"

    id = Column(Integer, primary_key=True, index=True)
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=False, index=True)
    voter_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    nominee_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("event_trophy_id", "voter_id", name="uq_trophy_vote"),)

    edition = relationship("EventTrophy", back_populates="votes")


# ── League of Legends LAN stats ──────────────────────────────────────────────
# Every LoL game that ends during a LAN — fun customs, ARAM, tournament
# matches alike — sent by a member's desktop app from the League Client's own
# end-of-game block (see lol_capture.py for the shape, router_lol.py for the
# rules). Stored, unlike tournament stats: a finished game is a fact nothing
# else in the app could re-derive. Aggregates are still computed on read.

class LolMatch(Base):
    """One captured game. `riot_game_id` is Riot's own id, unique, so the same
    game sent by several members' apps is kept once. `event_id` is the LAN it
    was played during, or NULL for a game played outside any LAN (0032)."""
    __tablename__ = "lol_matches"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    riot_game_id = Column(String, nullable=False, unique=True, index=True)
    game_mode = Column(String, nullable=True)   # Riot's own: CLASSIC, ARAM, ...
    queue_type = Column(String, nullable=True)
    is_custom = Column(Boolean, default=False, nullable=False)
    duration_s = Column(Integer, nullable=True)
    submitted_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="lol_matches")
    submitter = relationship("User", foreign_keys=[submitted_by])
    players = relationship("LolMatchPlayer", back_populates="match", cascade="all, delete-orphan")
    submitters = relationship("LolMatchSubmitter", cascade="all, delete-orphan")


class LolMatchPlayer(Base):
    """One player's line in a captured game. `user_id` is resolved from the
    Riot ID at capture time, and back-filled when a member sets their Riot ID
    later (router_users.update_user) — so it's NULL only for a custom-game
    player nobody has claimed yet. Players of a matchmade game who aren't crew
    members are never stored at all."""
    __tablename__ = "lol_match_players"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("lol_matches.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    riot_id = Column(String, nullable=False)
    riot_id_key = Column(String, nullable=False, index=True)
    champion = Column(String, nullable=True)
    team_id = Column(Integer, nullable=True)
    win = Column(Boolean, default=False, nullable=False)
    kills = Column(Integer, default=0, nullable=False)
    deaths = Column(Integer, default=0, nullable=False)
    assists = Column(Integer, default=0, nullable=False)
    damage = Column(Integer, default=0, nullable=False)  # to champions

    __table_args__ = (UniqueConstraint("match_id", "riot_id_key", name="uq_lol_match_player"),)

    match = relationship("LolMatch", back_populates="players")
    user = relationship("User")


class LolMatchSubmitter(Base):
    """Which members' apps sent a given game (0038). The game is kept once
    (riot_game_id is unique), so `submitted_by` only names the first sender;
    this keeps every one of them. The monthly contract (quests._lol_squad)
    counts a game for a member only when their own app sent it — a block
    typed by hand can't fill someone else's objective (D-3 of the 2026-10-20
    review). Stats stay declarative, as router_lol documents."""
    __tablename__ = "lol_match_submitters"

    match_id = Column(Integer, ForeignKey("lol_matches.id"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, server_default=func.now())


# ── Game tracking beyond LoL (see tracked_games.py, router_tracking.py) ──────
# The generic model of 1.6.0 (roadmap item 1.1): one set of tables for every
# tracked game, the game-specific part living in the registry. LoL keeps its
# own tables above (decided 2026-11-02).

class CapturedMatch(Base):
    """One captured match of a tracked game. (game_key, external_id) is the
    game's own id for it, unique, so the same match sent by several members'
    apps is kept once. `event_id` is the LAN it was played during, NULL outside
    any LAN. `private`: a custom / private match, whose unlinked players are
    kept (they may link their account later)."""
    __tablename__ = "captured_matches"

    id = Column(Integer, primary_key=True, index=True)
    game_key = Column(String, nullable=False, index=True)
    external_id = Column(String, nullable=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    category = Column(String, nullable=True)
    mode = Column(String, nullable=True)
    map = Column(String, nullable=True)
    duration_s = Column(Integer, nullable=True)
    private = Column(Boolean, default=False, nullable=False)
    submitted_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    # A game without a match id of its own (World of Warships, 0049): what the
    # players' copies have in common, hashed, and the game's own start time in
    # the first sender's clock (naive) — only to recognise the same match sent
    # again by another member whose clock differs by a few seconds.
    fingerprint = Column(String, nullable=True)
    source_started_at = Column(DateTime, nullable=True)

    __table_args__ = (
        UniqueConstraint("game_key", "external_id", name="uq_captured_match"),
        Index("ix_captured_matches_fingerprint", "game_key", "fingerprint"),
    )

    players = relationship("CapturedMatchPlayer", back_populates="match", cascade="all, delete-orphan")
    submitters = relationship("CapturedMatchSubmitter", cascade="all, delete-orphan")


class CapturedMatchPlayer(Base):
    """One player's line. `player_key` is the game's identity, normalized
    (a SteamID64, "eu:nickname"…); `user_id` the member it resolves to at
    capture time, back-filled when a member links that identity later.
    `result` is "win", "loss", "draw" or NULL when the source doesn't say.
    `stats` holds only the keys the registry declares for the game, bounded.
    `pick` is what they played as, in the game's own words (a ship's id), or
    NULL (0049)."""
    __tablename__ = "captured_match_players"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("captured_matches.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    player_key = Column(String, nullable=False, index=True)
    player_name = Column(String, nullable=False)
    team = Column(Integer, nullable=True)
    result = Column(String, nullable=True)
    stats = Column(JSON, nullable=False, default=dict)
    pick = Column(String, nullable=True)

    __table_args__ = (UniqueConstraint("match_id", "player_key", name="uq_captured_match_player"),)

    match = relationship("CapturedMatch", back_populates="players")


class CapturedMatchSubmitter(Base):
    """Which members' apps sent a match — every one of them, not only the
    first (same reason as LolMatchSubmitter: a member's own app is what a
    future objective may trust)."""
    __tablename__ = "captured_match_submitters"

    match_id = Column(Integer, ForeignKey("captured_matches.id"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, server_default=func.now())


class GameAccount(Base):
    """A member's in-game identity for a tracked game that isn't on Steam
    (World of Warships: nickname + server). `account_key` is normalized
    ("eu:nickname"), unique per game: one account, one member."""
    __tablename__ = "game_accounts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_key = Column(String, nullable=False)
    account_key = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    region = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("game_key", "account_key", name="uq_game_account"),
        UniqueConstraint("user_id", "game_key", name="uq_game_account_user"),
    )


class GameSession(Base):
    """One stretch of a member playing one game, built from the heartbeats
    their desktop app sends while the game runs (0041, router_gametime.py).
    Time is the server's own clock: `started_at` is the first heartbeat,
    `last_seen_at` the latest, so a session lasts last_seen_at − started_at and
    sending heartbeats faster can't make it longer. `event_id` is the LAN it
    was played during, NULL outside any LAN (only when the member's app is set
    to count outside LANs too). `visible` is the member's "show what I'm
    playing" choice, sent with every heartbeat."""
    __tablename__ = "game_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    # The catalog row of the same name, when there is one — looked up, never
    # created: detection must not fill the shared catalog with whatever runs.
    game_id = Column(Integer, ForeignKey("games.id"), nullable=True)
    game_key = Column(String, nullable=False)    # the app's own id: "steam:730", "exe:cs2"
    game_name = Column(String, nullable=False)
    visible = Column(Boolean, default=True, nullable=False)
    started_at = Column(DateTime, nullable=False)
    last_seen_at = Column(DateTime, nullable=False, index=True)

    event = relationship("LanEvent", back_populates="game_sessions")
    user = relationship("User")


# ── Cards & boosters (see cards.py) ───────────────────────────────────────────
# Unlike XP and badges, a booster is not derivable from other data: its content
# is drawn once, server-side, when it's granted, and must never be redrawn.

class CardFace(Base):
    """What a card shows, for one edition (one LAN). Two kinds:

    - "member": a member's face, the photo copied into uploads/cards/ when
      their first card of that edition is drawn, so changing avatar later never
      changes (or deletes) the cards already out there;
    - "souvenir": one card of the LAN's Souvenir deck (souvenirs.py), composed
      by an admin from the LAN's photos and revealed trophies. No member
      (`user_id` NULL, so it never meets uq_card_face: SQLite holds NULLs
      distinct). Its image is copied into uploads/cards/ when the deck is
      locked; until then the editor previews the photo or the winner's avatar.

    With the rarity, a face is a card's *type*: trades work the same for both."""
    __tablename__ = "card_faces"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="member", server_default="member")  # member | souvenir
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)  # NULL: a souvenir
    username = Column(String, nullable=True)  # NULL: a souvenir
    image_url = Column(String, nullable=True)  # NULL: no avatar at the time, deleted since, or withdrawn
    xp_level = Column(Integer, nullable=True)  # NULL when XP was off
    created_at = Column(DateTime, server_default=func.now())
    # Souvenirs only.
    caption = Column(String, nullable=True)
    emoji = Column(String, nullable=True)
    position = Column(Integer, nullable=True)  # the card's number in its deck, 1 to N once locked
    # The gallery photo it was made from. No foreign key: deleting the photo
    # withdraws the card, in code (souvenirs.on_media_deleted).
    media_id = Column(Integer, nullable=True, index=True)
    # A trophy's card: the edition, whose winners show on read.
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=True)
    # Where the portrait card centres the (often landscape) photo, 0 to 1.
    focus_x = Column(Float, nullable=True)
    focus_y = Column(Float, nullable=True)
    # Withdrawn from a locked deck: its image is gone, its number stays.
    withdrawn_at = Column(DateTime, nullable=True)
    # JSON: the card's look as the deck's editor composed it — frame, foil,
    # filter, zoom, type line, flavor text, corner stat (schemas.SouvenirDesign:
    # named values only, never free CSS).
    design = Column(Text, nullable=True)

    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_card_face"),)

    event = relationship("LanEvent")
    user = relationship("User", foreign_keys=[user_id])
    trophy_edition = relationship("EventTrophy")


class CardBooster(Base):
    """A booster a member received. Its cards are drawn at grant time and
    stored; opening it only reveals them. `source_type` + `source_id` make a
    grant idempotent (an event id, a trophy edition id, an XP level); a
    purchase has no source_id and may repeat."""
    __tablename__ = "card_boosters"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    source_type = Column(String, nullable=False)  # attendance | trophy | xp_level | purchase | souvenir | daily
    source_id = Column(Integer, nullable=True)  # souvenir: the deck's id; daily: the local day's ordinal
    # members: drawn from the LAN's attendees; souvenirs: from its locked deck.
    kind = Column(String, nullable=False, default="members", server_default="members")
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)  # the edition
    size = Column(Integer, nullable=False)
    epic_rate = Column(Float, nullable=False)
    cost_xp = Column(Integer, nullable=False, default=0, server_default="0")
    granted_at = Column(DateTime, server_default=func.now())
    opened_at = Column(DateTime, nullable=True)

    __table_args__ = (UniqueConstraint("owner_id", "source_type", "source_id", name="uq_card_booster_source"),)

    event = relationship("LanEvent")
    cards = relationship("Card", back_populates="booster", cascade="all, delete-orphan", order_by="Card.slot")


class Card(Base):
    """One card a member owns. `kind` = "pulled" (from a booster, in `slot`
    order; an Epic is always the last slot) or "signature" (their own card,
    given once, never in a booster)."""
    __tablename__ = "cards"

    id = Column(Integer, primary_key=True, index=True)
    booster_id = Column(Integer, ForeignKey("card_boosters.id"), nullable=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False)
    slot = Column(Integer, nullable=False, default=1)
    rarity = Column(String, nullable=False, default="common")  # common | epic
    kind = Column(String, nullable=False, default="pulled")  # pulled | signature
    created_at = Column(DateTime, server_default=func.now())
    # When the current owner got it by a trade; NULL = still the one who drew it.
    acquired_at = Column(DateTime, nullable=True)
    # When its owner recycled this duplicate into spendable XP (cards.recycle,
    # since 1.6.0): it's out of the collection and of every trade, but the row
    # stays — card_trade_items may point at it, and foreign keys are enforced.
    recycled_at = Column(DateTime, nullable=True)

    booster = relationship("CardBooster", back_populates="cards")
    face = relationship("CardFace")


class CardListing(Base):
    """A duplicate put up for trade in the crew's market. It's about a card
    *type* (face, rarity), not one card: duplicates are identical. Closed by its
    author, or on read once they no longer have a duplicate of that type."""
    __tablename__ = "card_listings"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False)
    rarity = Column(String, nullable=False)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    closed_at = Column(DateTime, nullable=True)

    face = relationship("CardFace")
    owner = relationship("User", foreign_keys=[owner_id])


class CardTrade(Base):
    """An offer between two members: cards from each side (card_trade_items).
    Nothing is reserved while it's pending — everything is checked again when
    it's accepted. Expiry is computed on read.

    status: pending | accepted | declined | cancelled | expired
    closed_reason (cancelled only): "proposer" (withdrawn by its author) |
    "unavailable" (a card left, a duplicate ran out, a member left)."""
    __tablename__ = "card_trades"

    id = Column(Integer, primary_key=True, index=True)
    proposer_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    recipient_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    listing_id = Column(Integer, ForeignKey("card_listings.id"), nullable=True)
    status = Column(String, nullable=False, default="pending", index=True)
    closed_reason = Column(String, nullable=True)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    decided_at = Column(DateTime, nullable=True)
    expires_at = Column(DateTime, nullable=False)
    # Set when it's accepted (card_trades.accept, since 1.6.0): it brought a
    # card type new to at least one of the two, so it pays both of them XP
    # (xp.TRADE_XP, capped per month). False: nothing new for anyone — a round
    # trip. NULL: accepted before the rule; no XP, still counted for the
    # monthly contract as it was.
    pays_xp = Column(Boolean, nullable=True)

    proposer = relationship("User", foreign_keys=[proposer_id])
    recipient = relationship("User", foreign_keys=[recipient_id])
    items = relationship("CardTradeItem", back_populates="trade", cascade="all, delete-orphan")


class CardTradeItem(Base):
    """One card in a trade, and whose side it's on. Once the trade is accepted,
    also the card's provenance ("got it from Powet")."""
    __tablename__ = "card_trade_items"

    id = Column(Integer, primary_key=True, index=True)
    trade_id = Column(Integer, ForeignKey("card_trades.id"), nullable=False, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)

    trade = relationship("CardTrade", back_populates="items")
    card = relationship("Card")


class SouvenirDeck(Base):
    """A LAN's Souvenir deck (souvenirs.py): its cards are the `card_faces` of
    kind "souvenir" of that LAN. A draft is for admins only; locking it is
    final (the list, the order and the numbers no longer move) and gives every
    attendee a Souvenir booster. One deck per LAN."""
    __tablename__ = "souvenir_decks"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    status = Column(String, nullable=False, default="draft")  # draft | locked
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    locked_at = Column(DateTime, nullable=True)
    locked_by = Column(Integer, ForeignKey("users.id"), nullable=True)

    event = relationship("LanEvent")


class SouvenirWithdrawalRequest(Base):
    """A member asking the admins to withdraw a locked Souvenir card (a photo
    they'd rather not see collected). Never in the activity feed, which the
    whole crew reads: the admins see it in the deck's editor. One pending
    request per member and card — a partial unique index, so a double click
    can't file two."""
    __tablename__ = "souvenir_withdrawal_requests"

    id = Column(Integer, primary_key=True, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    reason = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    resolved_at = Column(DateTime, nullable=True)
    resolved_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    outcome = Column(String, nullable=True)  # withdrawn | kept

    __table_args__ = (
        Index("uq_souvenir_request_pending", "face_id", "user_id", unique=True,
              sqlite_where=text("resolved_at IS NULL")),
    )

    face = relationship("CardFace")
    user = relationship("User", foreign_keys=[user_id])


class MonthlyContract(Base):
    """A month's contract (quests.py): the objectives drawn for it, the first
    time anyone looked at it that month, and kept as drawn — so what's asked
    never changes mid-month. While the month runs, progress is computed from
    the facts, like the rest of the XP; once it's over, its outcome is frozen
    here (quests.freeze_closed_months) and never computed again."""
    __tablename__ = "monthly_contracts"

    month = Column(String, primary_key=True)  # "YYYY-MM", instance timezone
    # JSON: [{"code", "target", "event_id"?, "min_score"?}] — an objective's
    # rules are drawn with it (minigame: the score a run needs, per game)
    objectives = Column(Text, nullable=False)
    required = Column(Integer, nullable=False)  # objectives to meet: 2, fewer if fewer were drawn
    created_at = Column(DateTime, server_default=func.now())
    # Frozen once the month is over: {"met": [user ids], "progress": {"<user id>":
    # {"<code>": n}}}. NULL while it runs. A rule changed later, an account
    # linked after the fact (a Riot ID) or a fact deleted can't move it, nor
    # the XP members may have spent since (1.6.0, roadmap item 1.6 C).
    results = Column(Text, nullable=True)
    closed_at = Column(DateTime, nullable=True)


class PushSubscription(Base):
    """One device's Web Push subscription (push.py, router_push.py; 1.6.0
    piste M): the browser's push-service URL and the two keys its payloads
    are encrypted to. A member has at most push.MAX_PER_USER of them, the
    oldest leaving first; they go with the account (deactivation, deletion).

    `kind` is "webpush" today; a future native app (Expo, 2.0.0) would add its
    own kind next to it instead of a second table. `announcements`: this
    device also wants the crew's announcements, not only what's addressed to
    the member. `last_used_at`: the last push the service accepted."""
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="webpush", server_default="webpush")
    endpoint = Column(String, nullable=False)
    p256dh = Column(String, nullable=False)
    auth = Column(String, nullable=False)
    announcements = Column(Boolean, nullable=False, default=False, server_default="0")
    user_agent = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    last_used_at = Column(DateTime, nullable=True)

    __table_args__ = (UniqueConstraint("endpoint", name="uq_push_subscription_endpoint"),)


# ── Duels ────────────────────────────────────────────────────────────────────
# Two members, one board, a move at a time (duels.py, router_duels.py; 1.6.0
# piste E). Chess is the only game; `game` is there so another turn-based
# two-player game shares the challenge, the queue and the deadlines.

class Duel(Base):
    """A challenge, then the game it becomes once accepted.

    status: pending | active | finished | declined | cancelled. A pending
    challenge past `expires_at` reads as "expired" (computed on read, like a
    card trade). A member has one active duel at most; that is checked under
    the write lock when a challenge is accepted, not by the schema (the member
    is in one of two columns).

    result (finished only): white | black | draw. end_reason: checkmate |
    stalemate | insufficient_material | repetition | fifty_moves | move_limit |
    agreement | resignation | timeout | abandoned | left.

    `fen` is the position after `ply` half-moves; the moves themselves are in
    duel_moves. `rev` goes up with every change of state, so a client that
    polls says which one it has and gets nothing back when that is still it.
    """
    __tablename__ = "duels"

    id = Column(Integer, primary_key=True, index=True)
    game = Column(String, nullable=False, default="chess", server_default="chess")
    challenger_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    opponent_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    white_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    black_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    status = Column(String, nullable=False, default="pending", server_default="pending", index=True)
    result = Column(String, nullable=True)
    end_reason = Column(String, nullable=True)
    # Days each player has for a move, chosen with the challenge.
    move_days = Column(Integer, nullable=False, default=3, server_default="3")
    fen = Column(String, nullable=True)
    ply = Column(Integer, nullable=False, default=0, server_default="0")
    rev = Column(Integer, nullable=False, default=0, server_default="0")
    draw_offered_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    # The half-move whose "your time is running out" reminder already went:
    # one reminder per move (duels.send_reminders).
    reminded_ply = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    expires_at = Column(DateTime, nullable=False)
    started_at = Column(DateTime, nullable=True)
    last_move_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    challenger = relationship("User", foreign_keys=[challenger_id])
    opponent = relationship("User", foreign_keys=[opponent_id])
    white = relationship("User", foreign_keys=[white_id])
    black = relationship("User", foreign_keys=[black_id])
    moves = relationship("DuelMove", back_populates="duel", order_by="DuelMove.ply")
    messages = relationship("DuelMessage", back_populates="duel", order_by="DuelMessage.id")


class DuelMove(Base):
    """One half-move. A row each rather than a text column on the duel: the
    daily booster needs the day of every move (cards.active_days), and the
    unique (duel_id, ply) is what settles two requests playing the same move."""
    __tablename__ = "duel_moves"
    __table_args__ = (UniqueConstraint("duel_id", "ply", name="uq_duel_moves_duel_ply"),)

    id = Column(Integer, primary_key=True, index=True)
    duel_id = Column(Integer, ForeignKey("duels.id"), nullable=False, index=True)
    ply = Column(Integer, nullable=False)  # 1 is White's first move
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    uci = Column(String, nullable=False)
    san = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    duel = relationship("Duel", back_populates="moves")


class DuelMessage(Base):
    """A line the two players write each other during a game (decided
    2026-11-24): short, a bounded number per game (duels.CHAT_MAX_*), kept with
    the game. The crew watching reads them and writes none."""
    __tablename__ = "duel_messages"

    id = Column(Integer, primary_key=True, index=True)
    duel_id = Column(Integer, ForeignKey("duels.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    content = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    duel = relationship("Duel", back_populates="messages")
    user = relationship("User")


# ── Chess against the computer ───────────────────────────────────────────────
# The bot plays in the member's browser; the server keeps the games and the
# member's Elo against it (bot_games.py; 1.6.0 lot E.6). Only the Elo moves:
# no win/draw/loss tally, no XP, nothing in the crew's feed.

class BotGame(Base):
    """One game against the bot. status: playing | finished. result (finished
    only), the member's: win | draw | loss. end_reason: checkmate | stalemate |
    insufficient_material | repetition | fifty_moves | move_limit | resignation
    | abandoned (another game was started while this one was open).

    `moves` are the game's UCI moves, space-separated, as replayed by the
    server at the end (NULL for an abandoned game, whose moves it never got).
    A member keeps their last bot_games.HISTORY_KEEP finished games."""
    __tablename__ = "bot_games"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    bot_elo = Column(Integer, nullable=False)
    color = Column(String, nullable=False)  # white | black: the member's
    status = Column(String, nullable=False, default="playing", server_default="playing")
    result = Column(String, nullable=True)
    end_reason = Column(String, nullable=True)
    plies = Column(Integer, nullable=False, default=0, server_default="0")
    moves = Column(Text, nullable=True)
    rating_before = Column(Integer, nullable=True)
    rating_after = Column(Integer, nullable=True)
    started_at = Column(DateTime, nullable=False)
    finished_at = Column(DateTime, nullable=True)


class BotRating(Base):
    """A member's Elo against the bot. `games` only sets K (bot_games.k_factor);
    `best_win` is the strongest bot they beat, a maximum and not a count."""
    __tablename__ = "bot_ratings"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    rating = Column(Integer, nullable=False, default=600, server_default="600")
    games = Column(Integer, nullable=False, default=0, server_default="0")
    best_win = Column(Integer, nullable=True)
    updated_at = Column(DateTime, nullable=True)

    user = relationship("User")
