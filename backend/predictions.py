"""Tournament XP predictions — pure odds & settlement math (1.7.0).

Same drift-free philosophy as xp.py:
- Only the wager row (`match_predictions`) is stored.
- Outcomes (pending / won / lost / refunded) and payouts are derived on read
  from `Match.status` and `Match.winner_id`, so correcting a score or resetting
  a bracket automatically reconciles every member's spendable XP balance.
- Predictions affect *spendable* XP (`cards.xp_balance`) only, never the
  member's XP level — you can wager freely without risking your rank, and you
  can't farm levels by staging fake matches.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Sequence

from sqlalchemy.orm import Session

from models import Match, MatchPrediction, Team
from router_settings import is_feature_enabled

MIN_WAGER = 10
MAX_WAGER = 50
WAGER_PRESETS = (10, 25, 50)


@dataclass(frozen=True)
class SettledPrediction:
    prediction_id: int
    match_id: int
    user_id: int
    predicted_team_id: int
    wager_xp: int
    status: str       # "pending" | "won" | "lost" | "refunded"
    payout_xp: int    # gross XP returned (0 while pending/lost; wager if refunded; share if won)
    net_xp: int       # spendable XP delta (-wager while pending/lost; 0 if refunded; payout - wager if won)


def _team_has_linked_member(team: Optional[Team]) -> bool:
    if team is None:
        return False
    return any(m.user_id is not None for m in (team.members or ()))


def is_match_open_for_prediction(match: Match) -> bool:
    """True only while pending, unstarted (no games, scores or pending report),
    and both teams have at least one linked member account."""
    if match.status != "pending":
        return False
    if match.reported_at is not None or match.reported_games is not None:
        return False
    if getattr(match, "games", None):
        return False
    if (match.score_a or 0) > 0 or (match.score_b or 0) > 0:
        return False
    if match.team_a_id is None or match.team_b_id is None:
        return False
    return _team_has_linked_member(match.team_a) and _team_has_linked_member(match.team_b)


def settle_match_predictions(match: Match, rows: Sequence[MatchPrediction]) -> List[SettledPrediction]:
    """Compute status, gross payout and net spendable XP delta for every bet on `match`."""
    if not rows:
        return []

    if match.status != "completed":
        return [
            SettledPrediction(
                prediction_id=r.id,
                match_id=r.match_id,
                user_id=r.user_id,
                predicted_team_id=r.predicted_team_id,
                wager_xp=r.wager_xp,
                status="pending",
                payout_xp=0,
                net_xp=-r.wager_xp,
            )
            for r in rows
        ]

    # Completed as a draw (no winner) -> full refund.
    if match.winner_id is None:
        return [
            SettledPrediction(
                prediction_id=r.id,
                match_id=r.match_id,
                user_id=r.user_id,
                predicted_team_id=r.predicted_team_id,
                wager_xp=r.wager_xp,
                status="refunded",
                payout_xp=r.wager_xp,
                net_xp=0,
            )
            for r in rows
        ]

    winners = [r for r in rows if r.predicted_team_id == match.winner_id]
    losers = [r for r in rows if r.predicted_team_id != match.winner_id]

    # Nobody backed the winner -> refund everyone so nobody loses into a void.
    if not winners:
        return [
            SettledPrediction(
                prediction_id=r.id,
                match_id=r.match_id,
                user_id=r.user_id,
                predicted_team_id=r.predicted_team_id,
                wager_xp=r.wager_xp,
                status="refunded",
                payout_xp=r.wager_xp,
                net_xp=0,
            )
            for r in rows
        ]

    total_pot = sum(r.wager_xp for r in rows)
    winning_pot = sum(r.wager_xp for r in winners)
    unanimous = len(losers) == 0

    out: List[SettledPrediction] = []
    for r in rows:
        if r.predicted_team_id == match.winner_id:
            if unanimous:
                # Zero-sum: with no opposing pot, return the wager without minting XP.
                payout = r.wager_xp
            else:
                # Strictly non-inflationary pro-rata share of the full pot.
                payout = (total_pot * r.wager_xp) // winning_pot
            out.append(
                SettledPrediction(
                    prediction_id=r.id,
                    match_id=r.match_id,
                    user_id=r.user_id,
                    predicted_team_id=r.predicted_team_id,
                    wager_xp=r.wager_xp,
                    status="won",
                    payout_xp=payout,
                    net_xp=payout - r.wager_xp,
                )
            )
        else:
            out.append(
                SettledPrediction(
                    prediction_id=r.id,
                    match_id=r.match_id,
                    user_id=r.user_id,
                    predicted_team_id=r.predicted_team_id,
                    wager_xp=r.wager_xp,
                    status="lost",
                    payout_xp=0,
                    net_xp=-r.wager_xp,
                )
            )
    return out


def user_prediction_net_xp(db: Session, user_id: int) -> int:
    """Net spendable XP impact of all predictions made by `user_id`.
    Returns 0 when predictions are switched off (nothing lost if re-enabled)."""
    if not is_feature_enabled(db, "predictions"):
        return 0

    match_ids = [
        mid
        for (mid,) in db.query(MatchPrediction.match_id)
        .filter(MatchPrediction.user_id == user_id)
        .distinct()
        .all()
    ]
    if not match_ids:
        return 0

    matches = {
        m.id: m for m in db.query(Match).filter(Match.id.in_(match_ids)).all()
    }
    by_match: Dict[int, List[MatchPrediction]] = defaultdict(list)
    for row in db.query(MatchPrediction).filter(MatchPrediction.match_id.in_(match_ids)).all():
        by_match[row.match_id].append(row)

    total = 0
    for mid, rows in by_match.items():
        match = matches.get(mid)
        if not match:
            continue
        for settled in settle_match_predictions(match, rows):
            if settled.user_id == user_id:
                total += settled.net_xp
    return total


def match_odds_dict(
    match: Match,
    rows: Sequence[MatchPrediction],
    viewer_user_id: Optional[int] = None,
    viewer_is_participant: bool = False,
    viewer_is_staff: bool = False,
) -> dict:
    """Public/member summary of odds on one match."""
    team_a_xp = sum(r.wager_xp for r in rows if r.predicted_team_id == match.team_a_id)
    team_b_xp = sum(r.wager_xp for r in rows if r.predicted_team_id == match.team_b_id)
    total_xp = team_a_xp + team_b_xp
    if total_xp > 0:
        team_a_pct = round((team_a_xp / total_xp) * 100)
        team_b_pct = 100 - team_a_pct
    else:
        team_a_pct = 50
        team_b_pct = 50

    settled_map = {s.user_id: s for s in settle_match_predictions(match, rows)}
    mine = settled_map.get(viewer_user_id) if viewer_user_id is not None else None

    return {
        "match_id": match.id,
        "total_xp": total_xp,
        "count": len(rows),
        "team_a_xp": team_a_xp,
        "team_b_xp": team_b_xp,
        "team_a_pct": team_a_pct,
        "team_b_pct": team_b_pct,
        "is_open": is_match_open_for_prediction(match) and not viewer_is_participant and not viewer_is_staff,
        "viewer_is_participant": viewer_is_participant,
        "my_prediction": (
            {
                "predicted_team_id": mine.predicted_team_id,
                "wager_xp": mine.wager_xp,
                "status": mine.status,
                "payout_xp": mine.payout_xp,
                "net_xp": mine.net_xp,
            }
            if mine
            else None
        ),
    }


def kiosk_odds_by_match(db: Session, matches: Iterable[Match]) -> Dict[int, dict]:
    """Compact anonymous odds map for the big-screen kiosk (no player names)."""
    if not is_feature_enabled(db, "predictions"):
        return {}
    match_map = {m.id: m for m in matches if m.team_a_id and m.team_b_id}
    if not match_map:
        return {}
    by_match: Dict[int, List[MatchPrediction]] = defaultdict(list)
    for row in db.query(MatchPrediction).filter(MatchPrediction.match_id.in_(list(match_map.keys()))).all():
        by_match[row.match_id].append(row)
    result: Dict[int, dict] = {}
    for mid, rows in by_match.items():
        if not rows:
            continue
        summary = match_odds_dict(match_map[mid], rows)
        result[mid] = {
            "total_xp": summary["total_xp"],
            "count": summary["count"],
            "team_a_pct": summary["team_a_pct"],
            "team_b_pct": summary["team_b_pct"],
        }
    return result
