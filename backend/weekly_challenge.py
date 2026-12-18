"""Rotating community Weekly Challenge (1.9.0-rc3 Jalon 3.2).

Deterministic ISO-week community goal tailored to the features currently enabled
on the instance. Persists first completion in `weekly_challenge_claims` and
broadcasts an ActivityLog entry so the whole crew sees the milestone.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from activity import add_activity
from event_utils import local_day_start_utc, local_today
from models import (
    ActivityReaction,
    CardBooster,
    ChatMessage,
    ChatMessageReaction,
    DuelMove,
    MediaItem,
    MediaReaction,
    MiniGameScore,
    User,
    WarmUpSession,
    WeeklyChallengeClaim,
)
from router_settings import is_feature_enabled
from schemas import WeeklyChallengeOut


@dataclass(frozen=True)
class ChallengeDef:
    key: str
    target: int
    requires_feature: Optional[str] = None


CHALLENGE_POOL: tuple[ChallengeDef, ...] = (
    ChallengeDef("chat_messages", 25, "craving_chat"),
    ChallengeDef("media_uploads", 5, None),
    ChallengeDef("warmup_sessions", 2, "warmups"),
    ChallengeDef("duel_moves", 15, "duels"),
    ChallengeDef("booster_opens", 5, "cards"),
    ChallengeDef("minigame_runs", 10, "minigames"),
    ChallengeDef("crew_reactions", 15, None),
)

_BY_KEY = {c.key: c for c in CHALLENGE_POOL}


def current_week_bounds(db: Session) -> tuple[str, datetime, datetime, int]:
    """Return (week_key, week_start_utc, next_week_start_utc, days_remaining)."""
    today = local_today(db)
    iso = today.isocalendar()
    week_key = f"{iso.year}-W{iso.week:02d}"
    monday = today - timedelta(days=today.weekday())
    next_monday = monday + timedelta(days=7)
    start_utc = local_day_start_utc(db, monday)
    end_utc = local_day_start_utc(db, next_monday)
    days_remaining = max(1, (next_monday - today).days)
    return week_key, start_utc, end_utc, days_remaining


def pick_challenge(db: Session, week_key: str) -> ChallengeDef:
    eligible = [
        c for c in CHALLENGE_POOL
        if c.requires_feature is None or is_feature_enabled(db, c.requires_feature)
    ]
    if not eligible:
        eligible = [CHALLENGE_POOL[-1]]
    digest = hashlib.sha256(f"lpm-weekly:{week_key}".encode("utf-8")).digest()
    idx = int.from_bytes(digest[:4], "big") % len(eligible)
    return eligible[idx]


def measure_progress(db: Session, key: str, start_utc: datetime, end_utc: datetime) -> int:
    if key == "chat_messages":
        return int(
            db.query(func.count(ChatMessage.id))
            .filter(ChatMessage.created_at >= start_utc, ChatMessage.created_at < end_utc)
            .scalar()
            or 0
        )
    if key == "media_uploads":
        return int(
            db.query(func.count(MediaItem.id))
            .filter(
                MediaItem.created_at >= start_utc,
                MediaItem.created_at < end_utc,
                MediaItem.source != "bingo",
            )
            .scalar()
            or 0
        )
    if key == "warmup_sessions":
        return int(
            db.query(func.count(WarmUpSession.id))
            .filter(
                WarmUpSession.created_at >= start_utc,
                WarmUpSession.created_at < end_utc,
                WarmUpSession.status != "cancelled",
            )
            .scalar()
            or 0
        )
    if key == "duel_moves":
        return int(
            db.query(func.count(DuelMove.id))
            .filter(DuelMove.created_at >= start_utc, DuelMove.created_at < end_utc)
            .scalar()
            or 0
        )
    if key == "booster_opens":
        return int(
            db.query(func.count(CardBooster.id))
            .filter(
                CardBooster.opened_at.isnot(None),
                CardBooster.opened_at >= start_utc,
                CardBooster.opened_at < end_utc,
            )
            .scalar()
            or 0
        )
    if key == "minigame_runs":
        return int(
            db.query(func.count(MiniGameScore.id))
            .filter(MiniGameScore.created_at >= start_utc, MiniGameScore.created_at < end_utc)
            .scalar()
            or 0
        )
    # Fallback: crew_reactions (Activity + Media + Chat reactions)
    act = int(
        db.query(func.count(ActivityReaction.id))
        .filter(ActivityReaction.created_at >= start_utc, ActivityReaction.created_at < end_utc)
        .scalar()
        or 0
    )
    med = int(
        db.query(func.count(MediaReaction.id))
        .filter(MediaReaction.created_at >= start_utc, MediaReaction.created_at < end_utc)
        .scalar()
        or 0
    )
    cht = int(
        db.query(func.count(ChatMessageReaction.id))
        .filter(ChatMessageReaction.created_at >= start_utc, ChatMessageReaction.created_at < end_utc)
        .scalar()
        or 0
    )
    return act + med + cht


def get_current_weekly_challenge(db: Session, viewer: Optional[User] = None) -> WeeklyChallengeOut:
    week_key, start_utc, end_utc, days_remaining = current_week_bounds(db)
    claim = (
        db.query(WeeklyChallengeClaim)
        .filter(WeeklyChallengeClaim.week_key == week_key)
        .first()
    )
    if claim and claim.challenge_key in _BY_KEY:
        ch = _BY_KEY[claim.challenge_key]
    else:
        ch = pick_challenge(db, week_key)

    current = measure_progress(db, ch.key, start_utc, end_utc)
    completed = claim is not None or current >= ch.target
    completed_at = claim.completed_at if claim else None

    if completed and claim is None:
        now = datetime.utcnow()
        new_claim = WeeklyChallengeClaim(
            week_key=week_key,
            challenge_key=ch.key,
            completed_at=now,
        )
        db.add(new_claim)
        try:
            db.flush()
            actor_id = viewer.id if viewer else None
            if actor_id is None:
                first_user = db.query(User.id).filter(User.is_active.is_(True), User.deleted_at.is_(None)).first()
                actor_id = first_user[0] if first_user else None
            if actor_id is not None:
                add_activity(
                    db,
                    actor_id,
                    "weekly_challenge_completed",
                    f"Weekly crew challenge completed ({week_key}: {ch.key})",
                    "weekly_challenge",
                    new_claim.id,
                )
            db.commit()
            completed_at = now
        except IntegrityError:
            db.rollback()
            existing = (
                db.query(WeeklyChallengeClaim)
                .filter(WeeklyChallengeClaim.week_key == week_key)
                .first()
            )
            completed_at = existing.completed_at if existing else now

    return WeeklyChallengeOut(
        week_key=week_key,
        challenge_key=ch.key,
        current=min(current, ch.target) if completed else current,
        target=ch.target,
        completed=completed,
        completed_at=completed_at,
        days_remaining=days_remaining,
    )
