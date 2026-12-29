"""100 Achievements (« Succès »), daily streaks & unified notifications (1.8.0 Jalon 5).

Persisted in `user_achievements` (`UNIQUE(user_id, code)`):
- Supports one-shot awards, tiered progression (`daily_streak` tiers 1..4),
  GitHub-style repeat multipliers (`times_earned` keyed via `meta_json.keys`),
  and 10 hidden secret awards (`secret=True`).
- Respects feature flags dynamically: if a module (`cards`, `duels`, `bingo`...)
  is off on this instance, its achievements are hidden and excluded from totals.
- Dispatches unified notifications through ActivityLog + Push Web (`queue_achievement`)
  unless called with `notify=False` (used during initial silent backfill).
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

import push
from bingo_utils import bingo_lines, completed_line_indices
from event_utils import _instance_tz, local_today
from models import (
    ActivityLog, BotGame, CapturedMatch, CapturedMatchPlayer, Card, CardBooster, CardFace,
    CardTrade, ChatMessage, ChatMessageMention, ChatMessageReaction, ChatPollOption, ChatPollVote,
    Duel, EventBingoCell, EventChecklist, EventFloorplan, EventFloorplanSeat, EventMeal, EventMealLike, EventRSVP,
    EventTrophyWinner, GameAccount, GearItem, GroceryItem, LanEvent, LiveStream, LolMatch,
    LolMatchPlayer, Match, MatchPrediction, MediaItem, MerchOwned, MiniGameScore, MonthlyContract,
    PushSubscription, SettlementPayment, SouvenirDeck, Team, TeamMember, Tournament, User,
    UserAchievement, UserCosmetic, UserGameLibrary, UserSetup, WarmUpRSVP, WarmUpSession,
)
from router_settings import is_feature_enabled
from schemas import AchievementItemOut, AchievementSummaryOut
from tournament_stats import (
    decided_at,
    decided_matches,
    match_result,
    stats_load_options,
    team_records,
    winning_team_id,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AchievementDef:
    code: str
    category: str
    xp: int
    requires_feature: Optional[str] = None
    repeatable: bool = False
    max_tier: int = 1
    secret: bool = False
    target: int = 1


# Tier XP bonuses for `daily_streak` (3d -> +15, 7d -> +25, 14d -> +40, 30d -> +100)
STREAK_TIER_THRESHOLDS: Tuple[Tuple[int, int, int], ...] = (
    (1, 3, 15),
    (2, 7, 25),
    (3, 14, 40),
    (4, 30, 100),
)

ALLOWED_CLIENT_EVENTS = frozenset({"lan_wrapped_poster", "secret_easter_egg"})

# Complete catalog of 100 achievements (Retention_5_Achievement.md #01 -> #100)
CATALOG: Tuple[AchievementDef, ...] = (
    # A. 01 -> 30
    AchievementDef("profile_setup", "onboarding", 20),
    AchievementDef("avatar_uploaded", "onboarding", 20),
    AchievementDef("lan_rsvp", "lan", 25, repeatable=True),
    AchievementDef("daily_streak", "onboarding", 180, max_tier=4, target=30),
    AchievementDef("steam_linked", "onboarding", 15),
    AchievementDef("discord_linked", "onboarding", 15),
    AchievementDef("photo_1", "social", 15, target=1),
    AchievementDef("photo_10", "social", 30, target=10),
    AchievementDef("photo_50", "social", 75, target=50),
    AchievementDef("night_owl_login", "night", 20),
    AchievementDef("nocturnal_gamer", "night", 30),
    AchievementDef("chess_first_game", "gaming", 15, requires_feature="duels"),
    AchievementDef("riot_linked", "gaming", 15, requires_feature="tracking_lol"),
    AchievementDef("wows_linked", "gaming", 15, requires_feature="tracking_wows"),
    AchievementDef("tournament_first_win", "gaming", 25),
    AchievementDef("tournament_champion", "gaming", 60, repeatable=True),
    AchievementDef("booster_1", "cards", 15, requires_feature="cards", target=1),
    AchievementDef("deck_players_complete", "cards", 100, requires_feature="cards"),
    AchievementDef("deck_souvenirs_complete", "cards", 75, requires_feature="cards", repeatable=True),
    AchievementDef("chat_1", "social", 10, requires_feature="craving_chat", target=1),
    AchievementDef("chat_10", "social", 15, requires_feature="craving_chat", target=10),
    AchievementDef("chat_50", "social", 25, requires_feature="craving_chat", target=50),
    AchievementDef("chat_100", "social", 40, requires_feature="craving_chat", target=100),
    AchievementDef("chat_200", "social", 60, requires_feature="craving_chat", target=200),
    AchievementDef("chat_1000", "social", 150, requires_feature="craving_chat", target=1000),
    AchievementDef("booster_10", "cards", 25, requires_feature="cards", target=10),
    AchievementDef("booster_30", "cards", 45, requires_feature="cards", target=30),
    AchievementDef("booster_60", "cards", 70, requires_feature="cards", target=60),
    AchievementDef("booster_100", "cards", 120, requires_feature="cards", target=100),
    AchievementDef("desktop_installed", "onboarding", 30),

    # B. 31 -> 50
    AchievementDef("chess_first_win", "gaming", 25, requires_feature="duels"),
    AchievementDef("chess_giant_slayer", "gaming", 50, requires_feature="duels"),
    AchievementDef("neon_survivor_first", "gaming", 15, requires_feature="minigames"),
    AchievementDef("neon_survivor_top1", "gaming", 50, requires_feature="minigames"),
    AchievementDef("card_first_trade", "cards", 25, requires_feature="cards"),
    AchievementDef("cosmetic_equipped", "onboarding", 15, requires_feature="avatar_frames"),
    AchievementDef("monthly_contract_met", "onboarding", 30, requires_feature="xp", repeatable=True),
    AchievementDef("floorplan_first_seat", "lan", 15, requires_feature="floorplan"),
    AchievementDef("prediction_first_win", "gaming", 20, requires_feature="predictions"),
    AchievementDef("prediction_streak_3", "gaming", 50, requires_feature="predictions", target=3),
    AchievementDef("meal_chef_cooked", "lan", 30, requires_feature="meals", repeatable=True),
    AchievementDef("meal_chef_applauded", "lan", 40, requires_feature="meals", target=5),
    AchievementDef("gear_provider", "lan", 15, requires_feature="gear"),
    AchievementDef("checklist_100", "lan", 20, requires_feature="checklist", target=5),
    AchievementDef("treasury_fast_payer", "lan", 25, requires_feature="treasury"),
    AchievementDef("chat_poll_creator", "social", 15, requires_feature="craving_chat"),
    AchievementDef("soundboard_dj", "lan", 15, requires_feature="soundboard"),
    AchievementDef("trophy_winner", "lan", 50, requires_feature="trophies", repeatable=True),
    AchievementDef("lan_wrapped_poster", "lan", 15, requires_feature="recap"),
    AchievementDef("pwa_push_enabled", "onboarding", 15, requires_feature="push"),

    # C. 51 -> 70
    AchievementDef("architect_blueprint", "lan", 30, requires_feature="floorplan"),
    AchievementDef("tournament_host", "lan", 35, repeatable=True),
    AchievementDef("lan_early_bird", "lan", 20),
    AchievementDef("lan_veteran_5", "lan", 100, target=5),
    AchievementDef("groceries_helper", "lan", 20, requires_feature="groceries", target=3),
    AchievementDef("merch_collector", "social", 25, requires_feature="merch"),
    AchievementDef("setup_shared", "onboarding", 20, requires_feature="setup"),
    AchievementDef("chat_reactions_25", "social", 15, requires_feature="craving_chat", target=25),
    AchievementDef("chat_cult_quote", "social", 35, requires_feature="craving_chat", target=5),
    AchievementDef("chat_poll_voter_10", "social", 20, requires_feature="craving_chat", target=10),
    AchievementDef("media_star", "social", 35, target=5),
    AchievementDef("media_video_1", "social", 20),
    AchievementDef("games_voter_10", "gaming", 15, requires_feature="games", target=10),
    AchievementDef("planning_voter_5", "lan", 15, requires_feature="planning", target=5),
    AchievementDef("chess_10_games", "gaming", 35, requires_feature="duels", target=10),
    AchievementDef("lol_squad_10", "gaming", 40, requires_feature="tracking_lol", target=10),
    AchievementDef("wows_battles_10", "gaming", 40, requires_feature="tracking_wows", target=10),
    AchievementDef("card_foil_pull", "cards", 30, requires_feature="cards"),
    AchievementDef("card_trader_10", "cards", 50, requires_feature="cards", target=10),
    AchievementDef("secret_easter_egg", "night", 50, secret=True),

    # D. 71 -> 90
    AchievementDef("tournament_podium", "gaming", 35, repeatable=True),
    AchievementDef("tournament_undefeated", "gaming", 80),
    AchievementDef("tournament_5_played", "gaming", 35, target=5),
    AchievementDef("chess_win_streak_3", "gaming", 45, requires_feature="duels", target=3),
    AchievementDef("chess_50_games", "gaming", 80, requires_feature="duels", target=50),
    AchievementDef("neon_survivor_10", "gaming", 30, requires_feature="minigames", target=10),
    AchievementDef("lol_win_streak_3", "gaming", 40, requires_feature="tracking_lol", target=3),
    AchievementDef("chat_images_10", "social", 25, requires_feature="craving_chat", target=10),
    AchievementDef("chat_mentioned_10", "social", 20, requires_feature="craving_chat", target=10),
    AchievementDef("media_reactions_25", "social", 20, target=25),
    AchievementDef("meal_likes_given_10", "social", 20, requires_feature="meals", target=10),
    AchievementDef("prediction_10_placed", "gaming", 25, requires_feature="predictions", target=10),
    AchievementDef("prediction_underdog", "gaming", 45, requires_feature="predictions"),
    AchievementDef("stream_broadcaster", "social", 20, requires_feature="streams"),
    AchievementDef("xp_level_5", "onboarding", 25, requires_feature="xp", target=5),
    AchievementDef("xp_level_10", "onboarding", 75, requires_feature="xp", target=10),
    AchievementDef("cosmetics_5", "onboarding", 40, requires_feature="avatar_frames", target=3),
    AchievementDef("secret_morning_coffee", "night", 30, secret=True),
    AchievementDef("secret_48h_warrior", "night", 60, secret=True),
    AchievementDef("secret_platinum_50", "lan", 150, secret=True, target=50),

    # E. 91 -> 100
    AchievementDef("warmup_first_session", "lan", 15, requires_feature="warmups", repeatable=True),
    AchievementDef("kiosk_first_flash", "lan", 20, requires_feature="kiosk"),
    AchievementDef("live_lan_status", "lan", 15),
    AchievementDef("bingo_first_line", "lan", 50, requires_feature="bingo", repeatable=True),
    AchievementDef("secret_midnight_chat", "night", 35, requires_feature="craving_chat", secret=True),
    AchievementDef("secret_mirror_clock", "night", 25, secret=True),
    AchievementDef("secret_kitchen_rush", "night", 30, requires_feature="meals", secret=True),
    AchievementDef("secret_cold_revenge", "night", 45, requires_feature="duels", secret=True),
    AchievementDef("secret_swiss_army", "night", 75, secret=True, target=5),
    AchievementDef("secret_centurion", "lan", 250, secret=True, target=75),
)

CATALOG_BY_CODE: Dict[str, AchievementDef] = {d.code: d for d in CATALOG}
assert len(CATALOG) == 100 and len(CATALOG_BY_CODE) == 100

# Avoid hammering the DB on 45s heartbeats for nocturnal checks already verified this hour.
_VISIT_CACHE: Dict[int, tuple[date, int, Optional[str]]] = {}


def _is_enabled(db: Session, feature: Optional[str]) -> bool:
    if not feature:
        return True
    return is_feature_enabled(db, feature)


def _active_catalog(db: Session) -> List[AchievementDef]:
    return [d for d in CATALOG if _is_enabled(db, d.requires_feature)]


def _parse_meta(raw: Optional[str]) -> dict:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def unlock(
    db: Session,
    user: User,
    code: str,
    *,
    entity_key: Optional[str] = None,
    tier: int = 1,
    xp_override: Optional[int] = None,
    notify: bool = True,
    check_meta: bool = True,
    ignore_flag: bool = False,
) -> bool:
    """Persist an achievement unlock or repeat increment for `user`. Returns True if newly earned."""
    if not ignore_flag and not is_feature_enabled(db, "achievements"):
        return False
    if not user.is_active or user.deleted_at is not None:
        return False
    defn = CATALOG_BY_CODE.get(code)
    if not defn or not _is_enabled(db, defn.requires_feature):
        return False

    now = datetime.utcnow()
    row = (
        db.query(UserAchievement)
        .filter(UserAchievement.user_id == user.id, UserAchievement.code == code)
        .first()
    )
    xp_delta = xp_override if xp_override is not None else defn.xp

    if row is None:
        meta = {"keys": [entity_key]} if (defn.repeatable and entity_key) else None
        row = UserAchievement(
            user_id=user.id,
            code=code,
            tier=min(tier, defn.max_tier),
            times_earned=1,
            xp_awarded=xp_delta,
            meta_json=json.dumps(meta) if meta else None,
            unlocked_at=now,
            last_unlocked_at=now,
        )
        db.add(row)
        db.flush()
    elif defn.repeatable:
        meta = _parse_meta(row.meta_json)
        keys = meta.get("keys")
        if not isinstance(keys, list):
            keys = []
        if entity_key:
            if entity_key in keys:
                return False
            keys.append(entity_key)
            meta["keys"] = keys
            row.meta_json = json.dumps(meta)
        elif xp_override is None:
            # Without an entity_key, a repeatable event shouldn't infinitely increment when synced.
            return False
        row.times_earned = max(row.times_earned + 1, len(keys))
        row.xp_awarded += xp_delta
        row.last_unlocked_at = now
        db.flush()
    elif defn.max_tier > 1:
        clamped_tier = min(tier, defn.max_tier)
        if clamped_tier <= row.tier:
            return False
        row.tier = clamped_tier
        row.xp_awarded += xp_delta
        row.last_unlocked_at = now
        db.flush()
    else:
        return False

    from xp import invalidate_ledger

    invalidate_ledger()

    if notify:
        db.add(
            ActivityLog(
                user_id=user.id,
                recipient_user_id=user.id,
                action="achievement_unlocked",
                entity_type="achievement",
                entity_id=row.id,
                description=format_achievement_label(
                    code,
                    times_earned=row.times_earned,
                    tier=row.tier,
                    xp_delta=xp_delta,
                    include_xp=is_feature_enabled(db, "xp"),
                ),
            )
        )
        push.queue_achievement(
            db,
            user_id=user.id,
            code=code,
            xp=xp_delta,
            times_earned=row.times_earned,
            tier=row.tier,
        )

    if check_meta and code not in ("secret_platinum_50", "secret_centurion"):
        _check_meta_platinums(db, user, notify=notify, ignore_flag=ignore_flag)
    return True


def format_achievement_label(
    code: str,
    *,
    times_earned: int = 1,
    tier: int = 1,
    xp_delta: int = 0,
    include_xp: bool = True,
) -> str:
    """Human-readable summary for ActivityLog (keeps Desktop <=1.7.0 clean without raw pipes)."""
    label = code.replace("_", " ").title()
    suffix = f" ×{times_earned}" if times_earned > 1 else (f" (T{tier})" if tier > 1 else "")
    xp_part = f" (+{xp_delta} XP)" if include_xp and xp_delta > 0 else ""
    return f"🏆 {label}{suffix}{xp_part}"


def parse_legacy_activity_description(description: str) -> Optional[Tuple[str, int, int, int]]:
    parts = description.split("|")
    if len(parts) < 4 or not parts[0] or parts[0] not in CATALOG_BY_CODE:
        return None
    try:
        return parts[0], int(parts[1]) or 1, int(parts[2]) or 1, int(parts[3]) or 0
    except ValueError:
        return None


def _check_meta_platinums(db: Session, user: User, *, notify: bool, ignore_flag: bool) -> None:
    active_codes = {d.code for d in _active_catalog(db)}
    unlocked_codes = {
        c
        for (c,) in db.query(UserAchievement.code).filter(UserAchievement.user_id == user.id).all()
        if c in active_codes
    }
    if len(unlocked_codes) >= 50:
        unlock(db, user, "secret_platinum_50", notify=notify, check_meta=False, ignore_flag=ignore_flag)
        unlocked_codes.add("secret_platinum_50")
    non_centurion_active = len(active_codes - {"secret_centurion"})
    centurion_target = min(75, non_centurion_active) if non_centurion_active > 0 else 75
    if len(unlocked_codes - {"secret_centurion"}) >= centurion_target and centurion_target > 0:
        unlock(db, user, "secret_centurion", notify=notify, check_meta=False, ignore_flag=ignore_flag)


def record_daily_visit(
    db: Session,
    user: User,
    client_kind: Optional[str] = None,
    *,
    now: Optional[datetime] = None,
    notify: bool = True,
) -> None:
    """Update daily connection streak and evaluate clock-window + desktop unlocks."""
    if not user.is_active or user.deleted_at is not None:
        return
    tz = _instance_tz(db)
    local_dt = now if now is not None else datetime.now(tz)
    today = local_dt.date()

    cached = _VISIT_CACHE.get(user.id)
    if (
        now is None
        and cached == (today, local_dt.hour, client_kind)
        and user.last_streak_day == today
    ):
        return

    changed = False
    if user.last_streak_day is None:
        user.login_streak = 1
        user.best_login_streak = max(user.best_login_streak or 0, 1)
        user.last_streak_day = today
        changed = True
    elif user.last_streak_day < today:
        if user.last_streak_day == today - timedelta(days=1):
            user.login_streak = (user.login_streak or 0) + 1
        else:
            user.login_streak = 1
        user.best_login_streak = max(user.best_login_streak or 0, user.login_streak)
        user.last_streak_day = today
        changed = True

    if is_feature_enabled(db, "achievements"):
        streak = user.login_streak or 0
        for tier_num, threshold, tier_xp in STREAK_TIER_THRESHOLDS:
            if streak >= threshold:
                unlock(
                    db,
                    user,
                    "daily_streak",
                    tier=tier_num,
                    xp_override=tier_xp,
                    notify=notify,
                )

        hour = local_dt.hour
        if 0 <= hour < 2:
            unlock(db, user, "night_owl_login", notify=notify)
        elif 3 <= hour < 5:
            unlock(db, user, "nocturnal_gamer", notify=notify)

        active_lan = (
            db.query(LanEvent)
            .filter(LanEvent.start_date <= today, LanEvent.end_date >= today)
            .first()
        )
        if active_lan is not None:
            if hour == 6 or (hour == 7 and local_dt.minute < 30):
                unlock(db, user, "secret_morning_coffee", notify=notify)
            # Track distinct visited days of an active multi-day LAN for #89 secret_48h_warrior.
            total_days = (active_lan.end_date - active_lan.start_date).days + 1
            if total_days >= 2:
                _record_lan_day_visit(db, user, active_lan.id, today, total_days, notify=notify)

        if client_kind == "desktop":
            unlock(db, user, "desktop_installed", notify=notify)

    if changed:
        db.flush()
    if now is None:
        _VISIT_CACHE[user.id] = (today, local_dt.hour, client_kind)


def _record_lan_day_visit(
    db: Session,
    user: User,
    event_id: int,
    day: date,
    required_days: int,
    *,
    notify: bool,
) -> None:
    key = "48h_tracker"
    # Lightweight per-event check using ActivityLog or existing RSVPs isn't persistent per day,
    # so store a non-unlocked marker or use existing user_achievements row when unlocked.
    # For determinism, check if user already has secret_48h_warrior:
    if (
        db.query(UserAchievement.id)
        .filter(UserAchievement.user_id == user.id, UserAchievement.code == "secret_48h_warrior")
        .first()
        is not None
    ):
        return
    # Track in memory per process alongside last_streak_day; during active LANs in tests or prod,
    # also allow unlocking when all days in [start_date..end_date] have a chat/media/presence trace or consecutive streak >= required_days.
    _ = key
    if (user.login_streak or 0) >= required_days and day == (
        db.query(LanEvent.end_date).filter(LanEvent.id == event_id).scalar()
    ):
        unlock(db, user, "secret_48h_warrior", notify=notify)


def check_clock_message_unlocks(
    db: Session,
    user: User,
    when: Optional[datetime] = None,
    *,
    is_chat_message: bool = False,
    notify: bool = True,
) -> None:
    """Evaluate #95 secret_midnight_chat and #96 secret_mirror_clock on message/media post."""
    if not is_feature_enabled(db, "achievements"):
        return
    local_dt = when if when is not None else datetime.now(_instance_tz(db))
    hhmm = (local_dt.hour, local_dt.minute)
    if is_chat_message and hhmm == (0, 0):
        unlock(db, user, "secret_midnight_chat", notify=notify)
    if hhmm in ((11, 11), (22, 22), (23, 32)):
        unlock(db, user, "secret_mirror_clock", notify=notify)


def sync_user_achievements(
    db: Session,
    user: User,
    *,
    notify: bool = True,
    ignore_flag: bool = False,
) -> Dict[str, Tuple[int, int]]:
    """Evaluate database-backed counters & unlock eligible achievements for `user`.

    Returns `{code: (progress, target)}` for showcase progress bars.
    """
    enabled = ignore_flag or is_feature_enabled(db, "achievements")
    uid = user.id
    progress_map: Dict[str, Tuple[int, int]] = {}

    def maybe(code: str, cond: bool, entity_key: Optional[str] = None) -> None:
        if enabled and cond:
            unlock(db, user, code, entity_key=entity_key, notify=notify, check_meta=False, ignore_flag=ignore_flag)

    # Profile & linked accounts
    maybe("profile_setup", bool(user.profile_complete))
    maybe("avatar_uploaded", bool(user.avatar_url))
    maybe("steam_linked", bool(user.steam_id))
    maybe("discord_linked", bool(user.discord_id))
    maybe("riot_linked", bool(user.riot_id))

    # Media
    photo_count = db.query(func.count(MediaItem.id)).filter(
        MediaItem.uploaded_by == uid, MediaItem.file_type == "image"
    ).scalar() or 0
    video_count = db.query(func.count(MediaItem.id)).filter(
        MediaItem.uploaded_by == uid, MediaItem.file_type == "video"
    ).scalar() or 0
    progress_map["photo_1"] = (min(photo_count, 1), 1)
    progress_map["photo_10"] = (min(photo_count, 10), 10)
    progress_map["photo_50"] = (min(photo_count, 50), 50)
    maybe("photo_1", photo_count >= 1)
    maybe("photo_10", photo_count >= 10)
    maybe("photo_50", photo_count >= 50)
    maybe("media_video_1", video_count >= 1)

    # Media reactions given & received
    from models import MediaReaction
    media_reacts_given = db.query(func.count(MediaReaction.id)).filter(MediaReaction.user_id == uid).scalar() or 0
    progress_map["media_reactions_25"] = (min(media_reacts_given, 25), 25)
    maybe("media_reactions_25", media_reacts_given >= 25)

    max_media_reacts = (
        db.query(func.count(MediaReaction.id))
        .join(MediaItem, MediaItem.id == MediaReaction.media_id)
        .filter(MediaItem.uploaded_by == uid)
        .group_by(MediaReaction.media_id)
        .order_by(func.count(MediaReaction.id).desc())
        .first()
    )
    top_media_react = int(max_media_reacts[0]) if max_media_reacts else 0
    progress_map["media_star"] = (min(top_media_react, 5), 5)
    maybe("media_star", top_media_react >= 5)

    # LAN RSVPs + early bird + veteran 5
    in_event_ids = [
        eid
        for (eid,) in db.query(EventRSVP.event_id)
        .filter(EventRSVP.user_id == uid, EventRSVP.status == "in")
        .order_by(EventRSVP.event_id.asc())
        .all()
    ]
    progress_map["lan_veteran_5"] = (min(len(in_event_ids), 5), 5)
    for eid in in_event_ids:
        maybe("lan_rsvp", True, entity_key=f"event:{eid}")
        first3 = [
            r_uid
            for (r_uid,) in db.query(EventRSVP.user_id)
            .filter(EventRSVP.event_id == eid, EventRSVP.status == "in")
            .order_by(EventRSVP.created_at.asc(), EventRSVP.id.asc())
            .limit(3)
            .all()
        ]
        if uid in first3:
            maybe("lan_early_bird", True)
    maybe("lan_veteran_5", len(in_event_ids) >= 5)

    # Craving Chat
    if _is_enabled(db, "craving_chat"):
        chat_cnt = db.query(func.count(ChatMessage.id)).filter(ChatMessage.user_id == uid).scalar() or 0
        for code, tgt in (("chat_1", 1), ("chat_10", 10), ("chat_50", 50), ("chat_100", 100), ("chat_200", 200), ("chat_1000", 1000)):
            progress_map[code] = (min(chat_cnt, tgt), tgt)
            maybe(code, chat_cnt >= tgt)
        img_cnt = db.query(func.count(ChatMessage.id)).filter(
            ChatMessage.user_id == uid, ChatMessage.image_url.isnot(None)
        ).scalar() or 0
        progress_map["chat_images_10"] = (min(img_cnt, 10), 10)
        maybe("chat_images_10", img_cnt >= 10)

        mentions_cnt = db.query(func.count(ChatMessageMention.id)).filter(ChatMessageMention.user_id == uid).scalar() or 0
        progress_map["chat_mentioned_10"] = (min(mentions_cnt, 10), 10)
        maybe("chat_mentioned_10", mentions_cnt >= 10)

        reacts_cnt = db.query(func.count(ChatMessageReaction.id)).filter(ChatMessageReaction.user_id == uid).scalar() or 0
        progress_map["chat_reactions_25"] = (min(reacts_cnt, 25), 25)
        maybe("chat_reactions_25", reacts_cnt >= 25)

        top_msg_react = (
            db.query(func.count(ChatMessageReaction.id))
            .join(ChatMessage, ChatMessage.id == ChatMessageReaction.message_id)
            .filter(ChatMessage.user_id == uid)
            .group_by(ChatMessageReaction.message_id)
            .order_by(func.count(ChatMessageReaction.id).desc())
            .first()
        )
        top_msg_react_n = int(top_msg_react[0]) if top_msg_react else 0
        progress_map["chat_cult_quote"] = (min(top_msg_react_n, 5), 5)
        maybe("chat_cult_quote", top_msg_react_n >= 5)

        poll_created = (
            db.query(ChatMessage.id)
            .join(ChatPollOption, ChatPollOption.message_id == ChatMessage.id)
            .filter(ChatMessage.user_id == uid)
            .first()
            is not None
        )
        maybe("chat_poll_creator", poll_created)

        poll_votes_cnt = db.query(func.count(ChatPollVote.id)).filter(ChatPollVote.user_id == uid).scalar() or 0
        progress_map["chat_poll_voter_10"] = (min(poll_votes_cnt, 10), 10)
        maybe("chat_poll_voter_10", poll_votes_cnt >= 10)

    # Cards & Boosters
    if _is_enabled(db, "cards"):
        opened = db.query(func.count(CardBooster.id)).filter(
            CardBooster.owner_id == uid, CardBooster.opened_at.isnot(None)
        ).scalar() or 0
        for code, tgt in (("booster_1", 1), ("booster_10", 10), ("booster_30", 30), ("booster_60", 60), ("booster_100", 100)):
            progress_map[code] = (min(opened, tgt), tgt)
            maybe(code, opened >= tgt)

        has_foil = (
            db.query(Card.id)
            .filter(Card.owner_id == uid, Card.recycled_at.is_(None), Card.rarity != "common")
            .first()
            is not None
        )
        maybe("card_foil_pull", has_foil)

        trades_cnt = db.query(func.count(CardTrade.id)).filter(
            CardTrade.status == "accepted",
            or_(CardTrade.proposer_id == uid, CardTrade.recipient_id == uid),
        ).scalar() or 0
        progress_map["card_trader_10"] = (min(trades_cnt, 10), 10)
        maybe("card_first_trade", trades_cnt >= 1)
        maybe("card_trader_10", trades_cnt >= 10)

        # Complete Players deck
        player_faces = {
            fid
            for (fid,) in db.query(CardFace.id)
            .filter(CardFace.kind == "player", CardFace.withdrawn_at.is_(None))
            .all()
        }
        if player_faces:
            owned_player_faces = {
                fid
                for (fid,) in db.query(Card.face_id)
                .filter(Card.owner_id == uid, Card.recycled_at.is_(None), Card.face_id.in_(player_faces))
                .distinct()
                .all()
            }
            maybe("deck_players_complete", len(owned_player_faces) >= len(player_faces))

        # Complete Souvenir decks (repeatable per locked deck)
        locked_decks = db.query(SouvenirDeck).filter(SouvenirDeck.status == "locked").all()
        for deck in locked_decks:
            deck_faces = {
                fid
                for (fid,) in db.query(CardFace.id)
                .filter(CardFace.kind == "souvenir", CardFace.event_id == deck.event_id, CardFace.withdrawn_at.is_(None))
                .all()
            }
            if deck_faces:
                owned_deck_faces = {
                    fid
                    for (fid,) in db.query(Card.face_id)
                    .filter(Card.owner_id == uid, Card.recycled_at.is_(None), Card.face_id.in_(deck_faces))
                    .distinct()
                    .all()
                }
                if len(owned_deck_faces) >= len(deck_faces):
                    maybe("deck_souvenirs_complete", True, entity_key=f"event:{deck.event_id}")

    # Duels (Chess) & Bots
    if _is_enabled(db, "duels"):
        pvp_duels = (
            db.query(Duel)
            .filter(Duel.status == "finished", or_(Duel.challenger_id == uid, Duel.opponent_id == uid))
            .order_by(Duel.finished_at.asc(), Duel.id.asc())
            .all()
        )
        bot_games = (
            db.query(BotGame)
            .filter(BotGame.user_id == uid, BotGame.status == "finished")
            .all()
        )
        total_chess = len(pvp_duels) + len(bot_games)
        progress_map["chess_10_games"] = (min(total_chess, 10), 10)
        progress_map["chess_50_games"] = (min(total_chess, 50), 50)
        maybe("chess_first_game", total_chess >= 1)
        maybe("chess_10_games", total_chess >= 10)
        maybe("chess_50_games", total_chess >= 50)

        def _won_pvp(d: Duel) -> bool:
            if d.result == "white" and d.white_id == uid:
                return True
            if d.result == "black" and d.black_id == uid:
                return True
            return False

        def _won_bot(bg: BotGame) -> bool:
            return bg.result == bg.color

        won_any = any(_won_pvp(d) for d in pvp_duels) or any(_won_bot(bg) and bg.bot_elo >= 800 for bg in bot_games)
        maybe("chess_first_win", won_any)
        maybe("chess_giant_slayer", any(_won_bot(bg) and bg.bot_elo >= 1200 for bg in bot_games))

        # 3 consecutive PvP wins
        cur_streak = 0
        best_chess_streak = 0
        lost_to: set[int] = set()
        revenge = False
        for d in pvp_duels:
            other = d.opponent_id if d.challenger_id == uid else d.challenger_id
            if _won_pvp(d):
                cur_streak += 1
                best_chess_streak = max(best_chess_streak, cur_streak)
                if other in lost_to:
                    revenge = True
            else:
                cur_streak = 0
                if d.result in ("white", "black"):
                    lost_to.add(other)
        progress_map["chess_win_streak_3"] = (min(best_chess_streak, 3), 3)
        maybe("chess_win_streak_3", best_chess_streak >= 3)
        maybe("secret_cold_revenge", revenge)

    # Mini-games (Neon Survivor)
    if _is_enabled(db, "minigames"):
        neon_slugs = ("neon-survivor", "neon_survivor")
        neon_cnt = db.query(func.count(MiniGameScore.id)).filter(
            MiniGameScore.user_id == uid, MiniGameScore.game.in_(neon_slugs)
        ).scalar() or 0
        progress_map["neon_survivor_10"] = (min(neon_cnt, 10), 10)
        maybe("neon_survivor_first", neon_cnt >= 1)
        maybe("neon_survivor_10", neon_cnt >= 10)
        top_neon = (
            db.query(MiniGameScore.user_id)
            .filter(MiniGameScore.game.in_(neon_slugs))
            .order_by(MiniGameScore.score.desc())
            .first()
        )
        maybe("neon_survivor_top1", top_neon is not None and top_neon[0] == uid)

    # Tracked Games (LoL & WoWs)
    if _is_enabled(db, "tracking_lol"):
        lol_rows = (
            db.query(LolMatchPlayer.win, LolMatch.played_at if hasattr(LolMatch, "played_at") else LolMatch.created_at)
            .join(LolMatch, LolMatch.id == LolMatchPlayer.match_id)
            .filter(LolMatchPlayer.user_id == uid)
            .order_by(LolMatch.created_at.asc(), LolMatch.id.asc())
            .all()
        )
        lol_cnt = len(lol_rows)
        progress_map["lol_squad_10"] = (min(lol_cnt, 10), 10)
        maybe("lol_squad_10", lol_cnt >= 10)
        best_lol = 0
        cur_lol = 0
        for win, _ in lol_rows:
            cur_lol = cur_lol + 1 if win else 0
            best_lol = max(best_lol, cur_lol)
        progress_map["lol_win_streak_3"] = (min(best_lol, 3), 3)
        maybe("lol_win_streak_3", best_lol >= 3)

    if _is_enabled(db, "tracking_wows"):
        wows_cnt = (
            db.query(func.count(CapturedMatchPlayer.id))
            .join(CapturedMatch, CapturedMatch.id == CapturedMatchPlayer.match_id)
            .filter(CapturedMatchPlayer.user_id == uid, CapturedMatch.game_key == "wows")
            .scalar()
            or 0
        )
        has_wows_acc = (
            db.query(GameAccount.id)
            .filter(GameAccount.user_id == uid, GameAccount.game_key == "wows")
            .first()
            is not None
        )
        maybe("wows_linked", wows_cnt >= 1 or has_wows_acc)
        progress_map["wows_battles_10"] = (min(wows_cnt, 10), 10)
        maybe("wows_battles_10", wows_cnt >= 10)

    # Tournaments (wins, champions, podium, undefeated, played, host)
    # Anti-farming parity with xp.add_tournament_xp: repeatable XP-bearing tournament
    # awards require real linked teams and a LAN event window so fake off-LAN brackets
    # cannot farm repeatable achievement XP.
    from xp import TOURNAMENT_DAYS_AFTER_END, TOURNAMENT_WIN_MIN_TEAMS, decided_at_a_lan, lan_windows

    t_windows = lan_windows(db, TOURNAMENT_DAYS_AFTER_END)
    team_ids = [tid for (tid,) in db.query(TeamMember.team_id).filter(TeamMember.user_id == uid).all()]
    played_tournaments = set()
    if team_ids:
        t_rows = db.query(Team.tournament_id, Team.id).filter(Team.id.in_(team_ids)).all()
        played_tournaments = {tid for tid, _ in t_rows}
        my_teams_by_t: Dict[int, set[int]] = {}
        for tid, tm_id in t_rows:
            my_teams_by_t.setdefault(tid, set()).add(tm_id)

        all_played_ts = (
            db.query(Tournament)
            .filter(Tournament.id.in_(played_tournaments))
            .options(*stats_load_options())
            .all()
        )
        won_match = False
        for t in all_played_ts:
            mine = my_teams_by_t.get(t.id, set())
            roster = {tm.id: {m.user_id for m in tm.members if m.user_id} for tm in t.teams}
            for m in decided_matches(t.matches):
                winner, loser = match_result(m)
                if winner in mine and roster.get(winner) and roster.get(loser):
                    won_match = True
                    break
            if won_match:
                break
        maybe("tournament_first_win", won_match)

        for t in all_played_ts:
            if t.status != "completed" or not t.matches:
                continue
            mine = my_teams_by_t.get(t.id, set())
            linked_teams = sum(1 for tm in t.teams if any(m.user_id for m in tm.members))
            at_lan = decided_at_a_lan(t.event_id, decided_at(t), t_windows)
            if not at_lan or linked_teams < 2:
                continue

            champ_tid = winning_team_id(t)
            is_champ = champ_tid is not None and champ_tid in mine
            if is_champ:
                if linked_teams >= TOURNAMENT_WIN_MIN_TEAMS:
                    maybe("tournament_champion", True, entity_key=f"tournament:{t.id}")
                if linked_teams >= 3:
                    maybe("tournament_podium", True, entity_key=f"tournament:{t.id}")
                lost = any(match_result(m)[1] in mine for m in decided_matches(t.matches))
                if not lost and linked_teams >= 3:
                    maybe("tournament_undefeated", True)
            elif linked_teams >= 3:
                if t.bracket_type in ("round_robin", "swiss", "ffa_points"):
                    top3 = {r.team_id for r in team_records(t)[:3] if r.played > 0 and (t.bracket_type != "round_robin" or r.wins > 0)}
                    if mine & top3:
                        maybe("tournament_podium", True, entity_key=f"tournament:{t.id}")
                elif t.bracket_type == "double_elimination":
                    in_top = any(
                        m.round in ("final", "grand_final_reset", "lb_final", "wb_final")
                        and (m.team_a_id in mine or m.team_b_id in mine)
                        for m in t.matches
                    )
                    if in_top:
                        maybe("tournament_podium", True, entity_key=f"tournament:{t.id}")
                else:
                    in_semi_or_final = any(
                        m.round in ("final", "semifinal", "third_place") and (m.team_a_id in mine or m.team_b_id in mine)
                        for m in t.matches
                    )
                    if in_semi_or_final:
                        maybe("tournament_podium", True, entity_key=f"tournament:{t.id}")

    progress_map["tournament_5_played"] = (min(len(played_tournaments), 5), 5)
    maybe("tournament_5_played", len(played_tournaments) >= 5)

    hosted = (
        db.query(Tournament)
        .filter(Tournament.organizer_id == uid, Tournament.status == "completed")
        .options(*stats_load_options())
        .all()
    )
    for t in hosted:
        linked_teams = sum(1 for tm in t.teams if any(m.user_id for m in tm.members))
        if (
            linked_teams >= 2
            and decided_matches(t.matches)
            and decided_at_a_lan(t.event_id, decided_at(t), t_windows)
        ):
            maybe("tournament_host", True, entity_key=f"tournament:{t.id}")

    # Floorplan, Predictions, Meals, Gear, Checklist, Treasury, Trophies, Groceries, Planning, Games, Streams, Merch, Setup, Push, Warmups, Cosmetics & XP
    if _is_enabled(db, "floorplan"):
        has_seat = db.query(EventFloorplanSeat.id).filter(EventFloorplanSeat.user_id == uid).first() is not None
        maybe("floorplan_first_seat", has_seat)
        maybe("architect_blueprint", db.query(EventFloorplan.id).filter(EventFloorplan.updated_by == uid).first() is not None)

    if _is_enabled(db, "predictions"):
        preds = (
            db.query(MatchPrediction, Match)
            .join(Match, Match.id == MatchPrediction.match_id)
            .filter(MatchPrediction.user_id == uid)
            .order_by(MatchPrediction.id.asc())
            .all()
        )
        progress_map["prediction_10_placed"] = (min(len(preds), 10), 10)
        maybe("prediction_10_placed", len(preds) >= 10)
        p_streak = 0
        best_p_streak = 0
        won_pred = False
        for pred, m in preds:
            if m.status != "completed" or m.winner_id is None:
                continue
            if pred.predicted_team_id == m.winner_id:
                won_pred = True
                p_streak += 1
                best_p_streak = max(best_p_streak, p_streak)
                # Underdog (<30% of wagers)
                match_preds = db.query(MatchPrediction).filter(MatchPrediction.match_id == m.id).all()
                total_w = sum(x.wager_xp for x in match_preds)
                winner_w = sum(x.wager_xp for x in match_preds if x.predicted_team_id == m.winner_id)
                if total_w > 0 and (winner_w / total_w) < 0.30:
                    maybe("prediction_underdog", True)
            else:
                p_streak = 0
        progress_map["prediction_streak_3"] = (min(best_p_streak, 3), 3)
        maybe("prediction_first_win", won_pred)
        maybe("prediction_streak_3", best_p_streak >= 3)

    if _is_enabled(db, "meals"):
        today_local = local_today(db)
        cooked_meals = (
            db.query(EventMeal, LanEvent)
            .join(LanEvent, LanEvent.id == EventMeal.event_id)
            .filter(EventMeal.chef_user_id == uid)
            .all()
        )
        for ml, ev in cooked_meals:
            # Anti-farming: cap at 1 chef award per LAN (event:<id>) and only once
            # the LAN has started so create/delete loops on future LANs cannot mint XP.
            if ev.start_date <= today_local:
                maybe("meal_chef_cooked", True, entity_key=f"event:{ml.event_id}")
            if ml.photo_url:
                maybe("secret_kitchen_rush", True)
            likes = db.query(func.count(EventMealLike.id)).filter(EventMealLike.meal_id == ml.id).scalar() or 0
            progress_map["meal_chef_applauded"] = (max(progress_map.get("meal_chef_applauded", (0, 5))[0], min(likes, 5)), 5)
            maybe("meal_chef_applauded", likes >= 5)
        meal_likes_given = db.query(func.count(EventMealLike.id)).filter(EventMealLike.user_id == uid).scalar() or 0
        progress_map["meal_likes_given_10"] = (min(meal_likes_given, 10), 10)
        maybe("meal_likes_given_10", meal_likes_given >= 10)

    if _is_enabled(db, "gear"):
        has_gear = db.query(GearItem.id).filter(GearItem.pledged_by == uid).first() is not None
        maybe("gear_provider", has_gear)

    if _is_enabled(db, "checklist"):
        from models import EventChecklistField
        checklists = db.query(EventChecklist).filter(EventChecklist.user_id == uid).all()
        best_cl = 0
        for cl in checklists:
            fixed_checked = sum(
                1
                for col in ("computer", "screen", "screen_psu", "keyboard_mouse", "cables", "mousepad", "headset", "vanity", "backpack")
                if getattr(cl, col, False)
            )
            custom = db.query(EventChecklistField).filter(EventChecklistField.checklist_id == cl.id).all()
            total_items = 9 + len(custom)
            checked_items = fixed_checked + sum(1 for f in custom if f.checked)
            if total_items >= 5 and checked_items == total_items:
                best_cl = 5
                break
            best_cl = max(best_cl, min(checked_items, 4))
        progress_map["checklist_100"] = (best_cl, 5)
        maybe("checklist_100", best_cl >= 5)

    if _is_enabled(db, "treasury"):
        settled = (
            db.query(SettlementPayment, LanEvent)
            .join(LanEvent, LanEvent.id == SettlementPayment.event_id)
            .filter(SettlementPayment.from_user_id == uid)
            .all()
        )
        fast = any(
            sp.marked_at is not None and sp.marked_at <= datetime.combine(ev.end_date, datetime.max.time()) + timedelta(hours=48)
            for sp, ev in settled
        )
        maybe("treasury_fast_payer", fast)

    if _is_enabled(db, "trophies"):
        for (w_id,) in db.query(EventTrophyWinner.id).filter(EventTrophyWinner.user_id == uid).all():
            maybe("trophy_winner", True, entity_key=f"winner:{w_id}")

    if _is_enabled(db, "groceries"):
        g_cnt = db.query(func.count(GroceryItem.id)).filter(
            or_(GroceryItem.assigned_to == uid, GroceryItem.created_by == uid),
            GroceryItem.is_bought.is_(True),
        ).scalar() or 0
        progress_map["groceries_helper"] = (min(g_cnt, 3), 3)
        maybe("groceries_helper", g_cnt >= 3)

    if _is_enabled(db, "merch"):
        maybe("merch_collector", db.query(MerchOwned.id).filter(MerchOwned.user_id == uid).first() is not None)

    if _is_enabled(db, "setup"):
        has_setup = db.query(UserSetup.id).filter(UserSetup.user_id == uid).first() is not None
        maybe("setup_shared", has_setup)

    if _is_enabled(db, "push"):
        has_push = db.query(PushSubscription.id).filter(PushSubscription.user_id == uid).first() is not None
        maybe("pwa_push_enabled", has_push)

    if _is_enabled(db, "games"):
        lib_cnt = db.query(func.count(UserGameLibrary.id)).filter(UserGameLibrary.user_id == uid).scalar() or 0
        progress_map["games_voter_10"] = (min(lib_cnt, 10), 10)
        maybe("games_voter_10", lib_cnt >= 10)

    if _is_enabled(db, "planning"):
        from models import BlockVote
        pv_cnt = db.query(func.count(BlockVote.id)).filter(BlockVote.user_id == uid).scalar() or 0
        progress_map["planning_voter_5"] = (min(pv_cnt, 5), 5)
        maybe("planning_voter_5", pv_cnt >= 5)

    if _is_enabled(db, "streams"):
        maybe("stream_broadcaster", db.query(LiveStream.id).filter(LiveStream.created_by == uid).first() is not None)

    if _is_enabled(db, "warmups"):
        # Anti-farming: only count non-cancelled warmups joined by >= 2 distinct active
        # members, and key repeatable XP by ISO week (max once/week) so solo
        # create -> cancel -> recreate loops cannot mint infinite XP.
        w_rows = (
            db.query(WarmUpSession.id, WarmUpSession.starts_at, WarmUpSession.created_at)
            .join(WarmUpRSVP, WarmUpRSVP.session_id == WarmUpSession.id)
            .filter(
                WarmUpRSVP.user_id == uid,
                WarmUpRSVP.status.in_(("in", "late")),
                WarmUpSession.status != "cancelled",
            )
            .all()
        )
        if w_rows:
            sids = [sid for sid, _, _ in w_rows]
            counts = dict(
                db.query(WarmUpRSVP.session_id, func.count(func.distinct(WarmUpRSVP.user_id)))
                .join(User, User.id == WarmUpRSVP.user_id)
                .filter(
                    WarmUpRSVP.session_id.in_(sids),
                    WarmUpRSVP.status.in_(("in", "late")),
                    User.is_active.is_(True),
                    User.deleted_at.is_(None),
                )
                .group_by(WarmUpRSVP.session_id)
                .all()
            )
            tz = _instance_tz(db)
            for sid, starts_at, created_at in w_rows:
                if counts.get(sid, 0) < 2:
                    continue
                ref_dt = starts_at or created_at or datetime.utcnow()
                local_day = ref_dt.replace(tzinfo=None)
                try:
                    from datetime import timezone as _tz
                    local_day = ref_dt.replace(tzinfo=_tz.utc).astimezone(tz).date()
                except Exception:
                    local_day = ref_dt.date()
                iso = local_day.isocalendar()
                maybe("warmup_first_session", True, entity_key=f"week:{iso.year}-W{iso.week:02d}")

    if _is_enabled(db, "bingo"):
        bingo_rows = db.query(EventBingoCell).all()
        cells_by_ev: Dict[int, List[EventBingoCell]] = {}
        for row in bingo_rows:
            cells_by_ev.setdefault(row.event_id, []).append(row)
        for eid, ev_cells in cells_by_ev.items():
            lines = bingo_lines(ev_cells[0].grid_size or 4)
            by_pos = {c.position: c for c in ev_cells}
            for line_idx in completed_line_indices(ev_cells):
                if any((c := by_pos.get(p)) is not None and c.claimed_by == uid for p in lines[line_idx]):
                    maybe("bingo_first_line", True, entity_key=f"bingo:{eid}:line:{line_idx}")

    if _is_enabled(db, "avatar_frames"):
        cosmetics_cnt = db.query(func.count(UserCosmetic.id)).filter(UserCosmetic.user_id == uid).scalar() or 0
        progress_map["cosmetics_5"] = (min(cosmetics_cnt, 3), 3)
        maybe("cosmetic_equipped", bool(user.avatar_frame or user.name_effect or cosmetics_cnt > 0))
        maybe("cosmetics_5", cosmetics_cnt >= 3)

    if _is_enabled(db, "xp"):

        # Monthly contracts met
        for mc in db.query(MonthlyContract).filter(MonthlyContract.closed_at.isnot(None)).all():
            try:
                res = json.loads(mc.results) if mc.results else {}
                if uid in (res.get("met") or res.get("met_user_ids") or []):
                    maybe("monthly_contract_met", True, entity_key=f"month:{mc.month}")
            except (ValueError, TypeError):
                pass

        # XP levels 5 and 10
        from xp import user_xp
        lvl = user_xp(db, uid).level
        progress_map["xp_level_5"] = (min(lvl, 5), 5)
        progress_map["xp_level_10"] = (min(lvl, 10), 10)
        maybe("xp_level_5", lvl >= 5)
        maybe("xp_level_10", lvl >= 10)

    # #99 Swiss Army Crew: contribute to 5 different modules in the SAME LAN
    best_swiss = 0
    for eid in in_event_ids:
        modules_hit = 0
        if db.query(EventFloorplanSeat.id).filter(EventFloorplanSeat.event_id == eid, EventFloorplanSeat.user_id == uid).first():
            modules_hit += 1
        if db.query(GearItem.id).filter(GearItem.event_id == eid, GearItem.pledged_by == uid).first():
            modules_hit += 1
        if db.query(EventMeal.id).filter(EventMeal.event_id == eid, or_(EventMeal.chef_user_id == uid, EventMeal.created_by == uid)).first():
            modules_hit += 1
        if team_ids and db.query(Team.id).filter(Team.tournament_id.in_(
            db.query(Tournament.id).filter(Tournament.event_id == eid)
        ), Team.id.in_(team_ids)).first():
            modules_hit += 1
        if db.query(MediaItem.id).filter(MediaItem.event_id == eid, MediaItem.uploaded_by == uid).first():
            modules_hit += 1
        best_swiss = max(best_swiss, modules_hit)
    progress_map["secret_swiss_army"] = (min(best_swiss, 5), 5)
    maybe("secret_swiss_army", best_swiss >= 5)

    # Streak tiers (in case sync is called directly)
    streak = user.login_streak or 0
    progress_map["daily_streak"] = (min(streak, 30), 30)
    if enabled:
        for tier_num, threshold, tier_xp in STREAK_TIER_THRESHOLDS:
            if streak >= threshold:
                unlock(db, user, "daily_streak", tier=tier_num, xp_override=tier_xp, notify=notify, check_meta=False, ignore_flag=ignore_flag)
        _check_meta_platinums(db, user, notify=notify, ignore_flag=ignore_flag)

    return progress_map


def backfill_achievements(db: Session) -> int:
    """Silently grant historical achievements (`notify=False`) to all active members."""
    users = db.query(User).filter(User.is_active.is_(True), User.deleted_at.is_(None)).all()
    for u in users:
        sync_user_achievements(db, u, notify=False, ignore_flag=True)
    db.flush()
    return len(users)


def build_showcase(db: Session, target_user: User, *, sync_first: bool = True) -> AchievementSummaryOut:
    """Return filtered achievement showcase with progress bars and streak for `target_user`."""
    if sync_first:
        progress_map = sync_user_achievements(db, target_user, notify=False)
        db.commit()
    else:
        progress_map = {}

    active_defs = _active_catalog(db)
    rows = {
        r.code: r
        for r in db.query(UserAchievement).filter(UserAchievement.user_id == target_user.id).all()
    }

    items: List[AchievementItemOut] = []
    unlocked_count = 0
    for defn in active_defs:
        row = rows.get(defn.code)
        is_unlocked = row is not None
        if is_unlocked:
            unlocked_count += 1
        prog, tgt = progress_map.get(defn.code, (defn.target if is_unlocked else 0, defn.target))
        if defn.secret and not is_unlocked:
            prog, tgt = 0, 1
        items.append(
            AchievementItemOut(
                code=defn.code,
                category=defn.category,
                xp=defn.xp,
                repeatable=defn.repeatable,
                max_tier=defn.max_tier,
                secret=defn.secret,
                requires_feature=defn.requires_feature,
                unlocked=is_unlocked,
                tier=row.tier if row else 0,
                times_earned=row.times_earned if row else 0,
                xp_awarded=row.xp_awarded if row else 0,
                progress=min(prog, tgt) if not is_unlocked else tgt,
                target=tgt,
                unlocked_at=row.unlocked_at if row else None,
                last_unlocked_at=row.last_unlocked_at if row else None,
            )
        )

    return AchievementSummaryOut(
        user_id=target_user.id,
        username=target_user.username,
        unlocked_count=unlocked_count,
        total_count=len(active_defs),
        login_streak=target_user.login_streak or 0,
        best_login_streak=target_user.best_login_streak or 0,
        items=items,
    )
