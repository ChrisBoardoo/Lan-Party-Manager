"""Tournament XP predictions API — /api/predictions (1.7.0)."""
from __future__ import annotations

from collections import defaultdict
from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session, selectinload

import achievements
import cards
import predictions as pred
from auth import get_current_user
from database import get_db
from models import Match, MatchPrediction, Team, Tournament, User
from router_settings import is_feature_enabled

router = APIRouter()


class PredictionIn(BaseModel):
    predicted_team_id: int
    wager_xp: int = Field(..., ge=pred.MIN_WAGER, le=pred.MAX_WAGER)


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "predictions"):
        raise HTTPException(404, "Tournament predictions are not enabled")


def _is_tournament_staff(tournament: Tournament | None, user: User) -> bool:
    if user.role == "admin":
        return True
    return tournament is not None and tournament.organizer_id == user.id


def _participant_user_ids(match: Match) -> set[int]:
    ids: set[int] = set()
    for team in (match.team_a, match.team_b):
        if team is None:
            continue
        for member in team.members:
            if member.user_id is not None:
                ids.add(member.user_id)
    return ids


@router.get("/tournament/{tournament_id}")
def get_tournament_predictions(
    tournament_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    t = (
        db.query(Tournament)
        .options(
            selectinload(Tournament.matches)
            .selectinload(Match.team_a)
            .selectinload(Team.members),
            selectinload(Tournament.matches)
            .selectinload(Match.team_b)
            .selectinload(Team.members),
            selectinload(Tournament.matches)
            .selectinload(Match.games),
        )
        .filter(Tournament.id == tournament_id)
        .first()
    )
    if not t:
        raise HTTPException(404, "Tournament not found")

    match_ids = [m.id for m in t.matches]
    by_match: Dict[int, List[MatchPrediction]] = defaultdict(list)
    if match_ids:
        for row in db.query(MatchPrediction).filter(MatchPrediction.match_id.in_(match_ids)).all():
            by_match[row.match_id].append(row)

    is_staff = _is_tournament_staff(t, current_user)
    items = []
    for m in t.matches:
        if m.team_a_id is None or m.team_b_id is None:
            continue
        is_part = current_user.id in _participant_user_ids(m)
        items.append(pred.match_odds_dict(m, by_match[m.id], current_user.id, is_part, is_staff))

    balance = cards.xp_balance(db, current_user)
    return {
        "tournament_id": tournament_id,
        "xp_balance": balance if balance is not None else 0,
        "min_wager": pred.MIN_WAGER,
        "max_wager": pred.MAX_WAGER,
        "presets": list(pred.WAGER_PRESETS),
        "matches": items,
    }


@router.post("/match/{match_id}")
def place_prediction(
    match_id: int,
    data: PredictionIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))

    match = (
        db.query(Match)
        .options(
            selectinload(Match.tournament),
            selectinload(Match.team_a).selectinload(Team.members),
            selectinload(Match.team_b).selectinload(Team.members),
            selectinload(Match.games),
        )
        .filter(Match.id == match_id)
        .first()
    )
    if not match:
        raise HTTPException(404, "Match not found")
    if _is_tournament_staff(match.tournament, current_user):
        raise HTTPException(403, "Tournament organizers and admins cannot predict matches")
    if not pred.is_match_open_for_prediction(match):
        raise HTTPException(400, "Predictions are closed for this match")
    if data.predicted_team_id not in (match.team_a_id, match.team_b_id):
        raise HTTPException(400, "Selected team is not playing in this match")
    if current_user.id in _participant_user_ids(match):
        raise HTTPException(403, "Participants cannot predict their own match")

    existing = (
        db.query(MatchPrediction)
        .filter(MatchPrediction.match_id == match_id, MatchPrediction.user_id == current_user.id)
        .first()
    )
    prev_wager = existing.wager_xp if existing else 0
    extra_needed = data.wager_xp - prev_wager
    balance = cards.xp_balance(db, current_user)
    if balance is None or extra_needed > balance:
        raise HTTPException(400, "Not enough spendable XP")

    if existing:
        existing.predicted_team_id = data.predicted_team_id
        existing.wager_xp = data.wager_xp
    else:
        db.add(
            MatchPrediction(
                match_id=match_id,
                user_id=current_user.id,
                predicted_team_id=data.predicted_team_id,
                wager_xp=data.wager_xp,
            )
        )
    db.flush()
    achievements.sync_user_achievements(db, current_user, notify=True)
    db.commit()

    rows = db.query(MatchPrediction).filter(MatchPrediction.match_id == match_id).all()
    new_balance = cards.xp_balance(db, current_user)
    return {
        "prediction": pred.match_odds_dict(match, rows, current_user.id, False),
        "xp_balance": new_balance if new_balance is not None else 0,
    }


@router.delete("/match/{match_id}")
def cancel_prediction(
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))
    match = (
        db.query(Match)
        .options(
            selectinload(Match.tournament),
            selectinload(Match.team_a).selectinload(Team.members),
            selectinload(Match.team_b).selectinload(Team.members),
            selectinload(Match.games),
        )
        .filter(Match.id == match_id)
        .first()
    )
    if not match:
        raise HTTPException(404, "Match not found")
    if not pred.is_match_open_for_prediction(match):
        raise HTTPException(400, "Match is already started or completed; prediction is locked")

    existing = (
        db.query(MatchPrediction)
        .filter(MatchPrediction.match_id == match_id, MatchPrediction.user_id == current_user.id)
        .first()
    )
    if not existing:
        raise HTTPException(404, "No prediction found for this match")

    db.delete(existing)
    db.commit()

    rows = db.query(MatchPrediction).filter(MatchPrediction.match_id == match_id).all()
    new_balance = cards.xp_balance(db, current_user)
    return {
        "prediction": pred.match_odds_dict(match, rows, current_user.id, False),
        "xp_balance": new_balance if new_balance is not None else 0,
    }
