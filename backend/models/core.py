from sqlalchemy import Column, Integer, String, Boolean, Date, DateTime, ForeignKey, Text, UniqueConstraint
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
    is_architect = Column(Boolean, default=False)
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
    # Daily login streak (1.8.0 Achievements, Jalon 5)
    login_streak = Column(Integer, nullable=False, default=0, server_default="0")
    best_login_streak = Column(Integer, nullable=False, default=0, server_default="0")
    last_streak_day = Column(Date, nullable=True)
    # 1-tap LIVE LAN player status (1.8.0-rc2 Jalon 3, auto-expires at live_status_until)
    live_status = Column(String(16), nullable=True)
    live_status_note = Column(String(40), nullable=True)
    live_status_until = Column(DateTime, nullable=True)
    # Last admin FOMO re-engagement email sent to this member (1.9.0-rc1 Jalon 1.7)
    last_nudge_email_at = Column(DateTime, nullable=True)
    # Opt-in Sunday evening weekly digest email (1.9.0-rc3 Jalon 3.4)
    weekly_digest_opt_in = Column(Boolean, nullable=False, default=False, server_default="0")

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
