"""Presence — /api/presence

A lightweight browser heartbeat so the HUB roster can show who's currently
online. LAN-first: no external service, just a per-user last_seen timestamp.
"""
from datetime import datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import achievements
from database import get_db
from event_utils import local_today
from models import LanEvent, User
from auth import get_current_user

router = APIRouter()

# A user counts as "online" if their last heartbeat is within this window.
# The frontend pings every ~45s, so 2 minutes tolerates a missed beat.
ONLINE_WINDOW_SECONDS = 120


class PresencePingIn(BaseModel):
    client: Optional[str] = Field(default=None, max_length=20)


LIVE_STATUS_VALUES = ("gaming", "available", "eating", "napping")


class LiveStatusIn(BaseModel):
    status: Optional[Literal["gaming", "available", "eating", "napping"]] = None
    note: Optional[str] = Field(default=None, max_length=40)
    duration_minutes: int = Field(default=120, ge=15, le=240)


def effective_live_status(user: Optional[User], now: Optional[datetime] = None) -> tuple[Optional[str], Optional[str]]:
    if user is None or not user.live_status or not user.live_status_until:
        return None, None
    if (now or datetime.utcnow()) >= user.live_status_until:
        return None, None
    return user.live_status, user.live_status_note


def is_user_online(user: User) -> bool:
    if not user.last_seen:
        return False
    return datetime.utcnow() - user.last_seen < timedelta(seconds=ONLINE_WINDOW_SECONDS)


@router.post("/ping")
def ping(
    payload: Optional[PresencePingIn] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark the current user active now. Called on a timer by the SPA while the
    tab is open/visible."""
    current_user.last_seen = datetime.utcnow()
    achievements.record_daily_visit(
        db,
        current_user,
        client_kind=payload.client if payload else None,
        now=current_user.last_seen,
    )
    db.commit()
    return {"ok": True}


@router.put("/status")
def set_live_status(
    payload: LiveStatusIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Set or clear a member's 1-tap LIVE LAN status (auto-expires in 2h by default)."""
    now = datetime.utcnow()
    current_user.last_seen = now
    if payload.status is None:
        current_user.live_status = None
        current_user.live_status_note = None
        current_user.live_status_until = None
    else:
        note = (payload.note or "").strip()[:40] or None
        current_user.live_status = payload.status
        current_user.live_status_note = note
        current_user.live_status_until = now + timedelta(minutes=payload.duration_minutes)
        today = local_today(db)
        active_lan = (
            db.query(LanEvent.id)
            .filter(LanEvent.start_date <= today, LanEvent.end_date >= today)
            .first()
        )
        if active_lan is not None:
            achievements.unlock(db, current_user, "live_lan_status", notify=True)

    db.commit()
    return {
        "live_status": current_user.live_status,
        "live_status_note": current_user.live_status_note,
        "live_status_until": current_user.live_status_until.isoformat() if current_user.live_status_until else None,
    }
