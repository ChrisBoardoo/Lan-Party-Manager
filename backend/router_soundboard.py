"""Kiosk Soundboard — /api/soundboard (1.7.0 Lot 4.1).

Crew members trigger short synth jingles on the Kiosk big screen (victory,
dinner bell, airhorn, "Ok Let's Go!", GG, match ready) with an admin-tunable
anti-spam cooldown. Zero audio files to host and zero extra DB tables: the
latest trigger lives in AppSetting under `kiosk_soundboard_last` and is
exposed on `/api/kiosk/summary` for 60 seconds.
"""
from __future__ import annotations

import json
import secrets
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

import achievements
from auth import get_current_user
from database import get_db
from models import AppSetting, User
from router_settings import get_setting, is_feature_enabled

router = APIRouter()

LAST_KEY = "kiosk_soundboard_last"
COOLDOWN_KEY = "soundboard_cooldown_s"
DEFAULT_COOLDOWN_S = 15
MIN_COOLDOWN_S = 3
MAX_COOLDOWN_S = 120
KIOSK_FRESH_WINDOW_S = 60

SOUNDS = ("airhorn", "victory", "dinner", "letsgo", "gg", "ready")


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "soundboard"):
        raise HTTPException(404, "Kiosk soundboard is not enabled")


def _cooldown_seconds(db: Session) -> int:
    raw = get_setting(db, COOLDOWN_KEY)
    try:
        val = int(raw) if raw is not None else DEFAULT_COOLDOWN_S
    except (ValueError, TypeError):
        val = DEFAULT_COOLDOWN_S
    return max(MIN_COOLDOWN_S, min(MAX_COOLDOWN_S, val))


def _read_last(db: Session) -> Optional[dict]:
    raw = get_setting(db, LAST_KEY)
    if not raw:
        return None
    try:
        data = json.loads(raw)
        if not isinstance(data, dict) or not data.get("id") or data.get("sound_id") not in SOUNDS:
            return None
        return data
    except (ValueError, TypeError):
        return None


def _remaining_cooldown(last: Optional[dict], cooldown_s: int, now: datetime) -> int:
    if not last or not last.get("triggered_at"):
        return 0
    try:
        ts = datetime.fromisoformat(last["triggered_at"])
    except (ValueError, TypeError):
        return 0
    elapsed = (now - ts).total_seconds()
    if elapsed < 0:
        return 0
    rem = cooldown_s - elapsed
    return int(rem + 0.999) if rem > 0 else 0


def kiosk_last_sound(db: Session) -> Optional[dict]:
    """Return the latest sound trigger if fresh (< 60 s) and soundboard is ON."""
    if not is_feature_enabled(db, "soundboard"):
        return None
    last = _read_last(db)
    if not last or not last.get("triggered_at"):
        return None
    try:
        ts = datetime.fromisoformat(last["triggered_at"])
    except (ValueError, TypeError):
        return None
    if datetime.utcnow() - ts > timedelta(seconds=KIOSK_FRESH_WINDOW_S):
        return None
    return {
        "id": last["id"],
        "sound_id": last["sound_id"],
        "triggered_by": last.get("triggered_by") or "Crew",
        "triggered_at": ts,
    }


@router.get("/status")
def get_soundboard_status(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    _require_enabled(db)
    now = datetime.utcnow()
    cooldown_s = _cooldown_seconds(db)
    last = _read_last(db)
    return {
        "sounds": list(SOUNDS),
        "cooldown_s": cooldown_s,
        "remaining_s": _remaining_cooldown(last, cooldown_s, now),
        "last": last,
    }


@router.post("/play/{sound_id}")
def trigger_sound(
    sound_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if sound_id not in SOUNDS:
        raise HTTPException(400, f"Unknown sound (allowed: {', '.join(SOUNDS)})")

    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))

    now = datetime.utcnow()
    cooldown_s = _cooldown_seconds(db)
    last = _read_last(db)
    rem = _remaining_cooldown(last, cooldown_s, now)
    if rem > 0:
        raise HTTPException(429, f"Soundboard cooling down ({rem}s remaining)")

    payload = {
        "id": secrets.token_hex(6),
        "sound_id": sound_id,
        "triggered_by": current_user.username,
        "triggered_at": now.isoformat(),
    }
    row = db.query(AppSetting).filter(AppSetting.key == LAST_KEY).first()
    if row:
        row.value = json.dumps(payload, ensure_ascii=False)
    else:
        db.add(AppSetting(key=LAST_KEY, value=json.dumps(payload, ensure_ascii=False)))
    achievements.unlock(db, current_user, "soundboard_dj")
    db.commit()

    return {
        "sounds": list(SOUNDS),
        "cooldown_s": cooldown_s,
        "remaining_s": cooldown_s,
        "last": payload,
    }
