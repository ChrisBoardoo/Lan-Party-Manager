"""Achievements API — /api/achievements (1.8.0 Jalon 5)."""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

import achievements
from database import get_db
from limiter import account_key, limiter
from models import User
from router_settings import require_feature
from schemas import AchievementClientEventIn, AchievementSummaryOut

router = APIRouter()


@router.get("/me", response_model=AchievementSummaryOut)
def my_achievements(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_feature("achievements")),
):
    return achievements.build_showcase(db, current_user)


@router.get("/user/{user_id}", response_model=AchievementSummaryOut)
def user_achievements(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_feature("achievements")),
):
    target = (
        db.query(User)
        .filter(User.id == user_id, User.is_active.is_(True), User.deleted_at.is_(None))
        .first()
    )
    if not target:
        raise HTTPException(404, "User not found")
    return achievements.build_showcase(db, target)


@router.post("/client-event")
@limiter.limit("30/minute", key_func=account_key)
def record_client_event(
    request: Request,
    payload: AchievementClientEventIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_feature("achievements")),
):
    if payload.event not in achievements.ALLOWED_CLIENT_EVENTS:
        raise HTTPException(400, "Unknown achievement client event")
    earned = achievements.unlock(db, current_user, payload.event, notify=True)
    db.commit()
    return {"unlocked": earned}
