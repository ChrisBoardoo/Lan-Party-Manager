"""Cosmetics endpoints — /api/cosmetics. The rules live in cosmetics.py; this
only maps them to HTTP. Gated by `avatar_frames` (admins pass to look, as
everywhere; buying or wearing while it's off is refused by cosmetics.py)."""
from typing import Dict

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

import achievements
import card_trades
import cards
import cosmetics
from database import get_db
from models import User
from router_settings import require_feature
from schemas import CosmeticsShopOut, CosmeticStyleOut, CosmeticsWearIn

router = APIRouter()


@router.get("/me", response_model=CosmeticsShopOut)
def my_cosmetics(db: Session = Depends(get_db), user: User = Depends(require_feature("avatar_frames"))):
    return cosmetics.shop(db, user, cards.xp_ledger(db))


@router.post("/frames/{frame}/buy", response_model=CosmeticsShopOut)
def buy_frame(frame: str, db: Session = Depends(get_db), user: User = Depends(require_feature("avatar_frames"))):
    """Buy a frame with spendable XP and wear it. Under the write lock: two
    purchases at once can't spend the same XP twice."""
    card_trades.lock(db)
    ledger = cards.xp_ledger(db)
    cosmetics.buy(db, user, frame, ledger)
    db.flush()
    achievements.sync_user_achievements(db, user, notify=True)
    db.commit()
    db.refresh(user)
    return cosmetics.shop(db, user, ledger)


@router.put("/wear", response_model=CosmeticsShopOut)
def wear(data: CosmeticsWearIn, db: Session = Depends(get_db), user: User = Depends(require_feature("avatar_frames"))):
    cosmetics.wear(db, user, data.frame, data.name_color)
    db.flush()
    achievements.sync_user_achievements(db, user, notify=True)
    db.commit()
    db.refresh(user)
    return cosmetics.shop(db, user, cards.xp_ledger(db))


@router.get("/crew", response_model=Dict[int, CosmeticStyleOut])
def crew(db: Session = Depends(get_db), _: User = Depends(require_feature("avatar_frames"))):
    """What every member wears, by user id: only those wearing something."""
    return cosmetics.crew_styles(db)
