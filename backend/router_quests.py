"""Monthly contract & weekly challenge endpoints — /api/quests."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import quests
import weekly_challenge
from auth import get_current_user
from database import get_db
from models import User
from router_settings import is_feature_enabled
from schemas import QuestContractOut, WeeklyChallengeOut

router = APIRouter()


@router.get("/current", response_model=QuestContractOut)
def current(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """This month's contract and my progress. The first look of the month
    draws it. 404 while the feature is off, admins included: a contract drawn
    while it's off would pay out the day it's switched on."""
    if not is_feature_enabled(db, "quests"):
        raise HTTPException(404, "This feature is not enabled")
    for attempt in range(2):
        try:
            contract = quests.current_contract(db)
            db.commit()
            break
        except IntegrityError:
            db.rollback()
            if attempt:
                raise
    return quests.contract_view(db, contract, user.id)


@router.get("/weekly-challenge", response_model=WeeklyChallengeOut)
def get_weekly_challenge(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Rotating weekly crew community challenge (1.9.0-rc3). 404 while disabled."""
    if not is_feature_enabled(db, "weekly_challenge"):
        raise HTTPException(404, "Weekly challenge is not enabled")
    return weekly_challenge.get_current_weekly_challenge(db, viewer=user)
