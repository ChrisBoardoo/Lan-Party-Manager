"""Duels — /api/duels

A game of chess between two members (1.6.0, roadmap piste E; ticket
md/2.features/duels/echecs_duels.md). The rules are in duels.py; this module
is the HTTP side: who may see what, and what a client reads back.

Gated by `duels_enabled` (default OFF, and only with mini-games on): members
get 404 while it's off. Any member can watch a game being played or read a
finished one; a challenge is its two members' business only. The legal moves
go to the player whose turn it is and to nobody else — the frontend has no
chess library, it plays what the server lists.

A client that polls sends the `rev` it holds: 204 when the game hasn't moved.
The move deadline is in the answer, so the client works out by itself when
"claim the win" becomes possible; that isn't a change of `rev`.
"""
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

import bot_games
import duels
from database import get_db
from limiter import account_key, limiter
from models import Duel, User
from router_settings import require_feature
from schemas import UserPublic
from xp import DUEL_WIN_XP, DUEL_WIN_XP_PER_MONTH

router = APIRouter()

# A move every second for a minute is already more than two people play.
MOVE_RATE = "60/minute"
# Challenges, answers, draw offers: each one notifies somebody.
ACTION_RATE = "20/minute"
# A line every few seconds is a conversation; more is a flood.
CHAT_RATE = "15/minute"
LIVE_LIMIT = 20
MEMBERS_LIMIT = 200
HISTORY_MAX = 50

member = require_feature("duels")


class ChallengeIn(BaseModel):
    opponent_id: int = Field(..., ge=1)
    move_days: int = duels.DEFAULT_MOVE_DAYS


class MoveIn(BaseModel):
    uci: str = Field(..., pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")
    # The half-move count the client has on screen: a stale board is refused.
    ply: int = Field(..., ge=0, le=duels.MAX_PLY)


class MessageIn(BaseModel):
    # Checked again once cleaned (duels.clean_message): this only bounds the body.
    content: str = Field(..., min_length=1, max_length=duels.CHAT_MAX_LEN * 2)


class DuelMoveOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    ply: int
    uci: str
    san: str
    created_at: datetime


class DuelMessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    # Always one of the two players: the client has both already.
    user_id: int
    content: str
    created_at: datetime


class DuelOut(BaseModel):
    id: int
    game: str
    status: str  # pending | expired | active | finished | declined | cancelled
    challenger: UserPublic
    opponent: UserPublic
    white: Optional[UserPublic] = None
    black: Optional[UserPublic] = None
    result: Optional[str] = None
    end_reason: Optional[str] = None
    move_days: int
    fen: Optional[str] = None
    ply: int
    rev: int
    turn: Optional[str] = None  # white | black, while the game is played
    in_check: bool = False
    draw_offered_by: Optional[int] = None
    pieces_lost: Dict[str, int]
    created_at: datetime
    expires_at: datetime
    started_at: Optional[datetime] = None
    last_move_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    move_deadline: Optional[datetime] = None
    closes_at: Optional[datetime] = None
    # Only in the full view of one game (GET /{id} and what a write returns).
    moves: Optional[List[DuelMoveOut]] = None
    messages: Optional[List[DuelMessageOut]] = None
    # Only for the player whose turn it is.
    legal_moves: List[str] = []
    can_claim_timeout: bool = False
    # One of the two players, while the chat is open (duels.chat_open).
    can_chat: bool = False


class DuelRecord(BaseModel):
    wins: int
    draws: int
    losses: int


class DuelRules(BaseModel):
    max_incoming: int
    max_outgoing: int
    move_days: List[int]
    default_move_days: int
    challenge_days: int
    abandon_days: int
    win_xp: int
    win_xp_per_month: int
    xp_min_ply: int


class DuelsOverview(BaseModel):
    active: Optional[DuelOut] = None
    incoming: List[DuelOut]
    outgoing: List[DuelOut]
    # The crew's other games in progress, to watch.
    live: List[DuelOut]
    record: DuelRecord
    rules: DuelRules


class DuelMemberOut(BaseModel):
    user: UserPublic
    in_game: bool
    waiting: int
    can_challenge: bool
    # Why not: playing_you | challenge_waiting | you_have_one_waiting | queue_full
    reason: Optional[str] = None


class DuelLeaderboardEntry(BaseModel):
    user: UserPublic
    # 1 a win, ½ a draw.
    points: float
    games: int
    wins: int
    draws: int
    losses: int


class BotRatingOut(BaseModel):
    rating: int
    provisional: bool
    best_win: Optional[int] = None


class DuelRecordOut(DuelRecord):
    # The same count against the member who asks (absent on one's own record).
    versus_me: Optional[DuelRecord] = None
    # Their Elo against the computer (bot_games.py), once they finished a game.
    # Kept apart: a game against the bot never counts in the record above.
    bot: Optional[BotRatingOut] = None


def _user(user: Optional[User]) -> Optional[UserPublic]:
    return UserPublic.model_validate(user) if user is not None else None


def _out(duel: Duel, viewer: User, now: datetime, full: bool = False) -> DuelOut:
    active = duel.status == "active"
    to_move = duels.player_to_move(duel)
    deadline = duels.move_deadline(duel) if active else None
    white_lost, black_lost = duels.pieces_lost(duel.fen)
    is_player = viewer.id in (duel.white_id, duel.black_id)
    return DuelOut(
        id=duel.id,
        game=duel.game,
        status=duels.status_of(duel, now),
        challenger=_user(duel.challenger),
        opponent=_user(duel.opponent),
        white=_user(duel.white),
        black=_user(duel.black),
        result=duel.result,
        end_reason=duel.end_reason,
        move_days=duel.move_days,
        fen=duel.fen,
        ply=duel.ply,
        rev=duel.rev,
        turn=("white" if duel.ply % 2 == 0 else "black") if active else None,
        in_check=duels.in_check(duel),
        draw_offered_by=duel.draw_offered_by,
        pieces_lost={"white": white_lost, "black": black_lost},
        created_at=duel.created_at,
        expires_at=duel.expires_at,
        started_at=duel.started_at,
        last_move_at=duel.last_move_at,
        finished_at=duel.finished_at,
        move_deadline=deadline,
        closes_at=duels.closes_at(duel) if active else None,
        moves=[DuelMoveOut.model_validate(m) for m in duel.moves] if full else None,
        messages=[DuelMessageOut.model_validate(m) for m in duel.messages] if full else None,
        legal_moves=duels.legal_moves(duel) if full and to_move == viewer.id else [],
        can_claim_timeout=bool(active and is_player and to_move != viewer.id and now > deadline),
        can_chat=duels.chat_open(duel, viewer.id, now),
    )


def _rules() -> DuelRules:
    return DuelRules(
        max_incoming=duels.MAX_INCOMING,
        max_outgoing=duels.MAX_OUTGOING,
        move_days=list(duels.MOVE_DAYS),
        default_move_days=duels.DEFAULT_MOVE_DAYS,
        challenge_days=duels.CHALLENGE_TTL.days,
        abandon_days=duels.ABANDON_AFTER.days,
        win_xp=DUEL_WIN_XP,
        win_xp_per_month=DUEL_WIN_XP_PER_MONTH,
        xp_min_ply=duels.XP_MIN_PLY,
    )


@router.get("/", response_model=DuelsOverview)
def overview(db: Session = Depends(get_db), user: User = Depends(member)):
    """Everything the Duels block shows: my game, the challenges waiting for
    me and the one I sent, the crew's games in progress, my record."""
    duels.sweep(db)
    now = datetime.utcnow()
    mine = duels.active_duel(db, user.id)
    waiting = duels.pending_challenges(db, now).order_by(Duel.created_at, Duel.id)
    live = (
        db.query(Duel)
        .filter(Duel.status == "active", Duel.white_id != user.id, Duel.black_id != user.id)
        .order_by(func.coalesce(Duel.last_move_at, Duel.started_at).desc(), Duel.id.desc())
        .limit(LIVE_LIMIT)
        .all()
    )
    return DuelsOverview(
        active=_out(mine, user, now) if mine else None,
        incoming=[_out(d, user, now) for d in waiting.filter(Duel.opponent_id == user.id).all()],
        outgoing=[_out(d, user, now) for d in waiting.filter(Duel.challenger_id == user.id).all()],
        live=[_out(d, user, now) for d in live],
        record=DuelRecord(**duels.record(db, user.id)),
        rules=_rules(),
    )


@router.get("/members", response_model=List[DuelMemberOut])
def members(db: Session = Depends(get_db), user: User = Depends(member)):
    """Who can be challenged right now, and why not when they can't."""
    duels.sweep(db)
    now = datetime.utcnow()
    crew = (
        db.query(User)
        .filter(User.is_active.is_(True), User.deleted_at.is_(None), User.id != user.id)
        .order_by(func.lower(User.username))
        .limit(MEMBERS_LIMIT)
        .all()
    )
    in_game: Dict[int, int] = {}
    for white_id, black_id in db.query(Duel.white_id, Duel.black_id).filter(Duel.status == "active").all():
        in_game[white_id], in_game[black_id] = black_id, white_id
    waiting: Dict[int, int] = {}
    mine_sent = 0
    between = set()
    for challenger_id, opponent_id in (
        duels.pending_challenges(db, now).with_entities(Duel.challenger_id, Duel.opponent_id).all()
    ):
        waiting[opponent_id] = waiting.get(opponent_id, 0) + 1
        if challenger_id == user.id:
            mine_sent += 1
            between.add(opponent_id)
        elif opponent_id == user.id:
            between.add(challenger_id)

    out = []
    for other in crew:
        if in_game.get(other.id) == user.id:
            reason = "playing_you"
        elif other.id in between:
            reason = "challenge_waiting"
        elif mine_sent >= duels.MAX_OUTGOING:
            reason = "you_have_one_waiting"
        elif waiting.get(other.id, 0) >= duels.MAX_INCOMING:
            reason = "queue_full"
        else:
            reason = None
        out.append(DuelMemberOut(
            user=_user(other), in_game=other.id in in_game, waiting=waiting.get(other.id, 0),
            can_challenge=reason is None, reason=reason,
        ))
    return out


@router.get("/history", response_model=List[DuelOut])
def history(
    user_id: Optional[int] = Query(None, ge=1),
    limit: int = Query(20, ge=1, le=HISTORY_MAX),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """Finished games, the latest first: the crew's, or one member's."""
    duels.sweep(db)
    query = db.query(Duel).filter(Duel.status == "finished")
    if user_id is not None:
        query = query.filter(or_(Duel.white_id == user_id, Duel.black_id == user_id))
    rows = query.order_by(Duel.finished_at.desc(), Duel.id.desc()).offset(offset).limit(limit).all()
    now = datetime.utcnow()
    return [_out(d, user, now) for d in rows]


@router.get("/leaderboard", response_model=List[DuelLeaderboardEntry])
def leaderboard(
    limit: int = Query(20, ge=1, le=duels.LEADERBOARD_MAX),
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """The crew's chess players, best first (duels.leaderboard)."""
    duels.sweep(db)
    return [
        DuelLeaderboardEntry(
            user=_user(member_), points=line["half_points"] / 2, games=line["games"],
            wins=line["wins"], draws=line["draws"], losses=line["losses"],
        )
        for member_, line in duels.leaderboard(db, limit)
    ]


@router.get("/record/{user_id}", response_model=DuelRecordOut)
def record(user_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duels.sweep(db)
    if db.query(User.id).filter(User.id == user_id).first() is None:
        raise HTTPException(404, "Member not found")
    versus = DuelRecord(**duels.record(db, user_id, versus=user.id)) if user_id != user.id else None
    row = bot_games.get_rating(db, user_id)
    bot = (
        BotRatingOut(rating=row.rating, provisional=bot_games.is_provisional(row), best_win=row.best_win)
        if row is not None and row.games > 0 else None
    )
    return DuelRecordOut(**duels.record(db, user_id), versus_me=versus, bot=bot)


@router.post("/challenges", response_model=DuelOut, status_code=201)
@limiter.limit(ACTION_RATE, key_func=account_key)
def challenge(
    request: Request,
    data: ChallengeIn,
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    duel = duels.challenge(db, user, data.opponent_id, data.move_days)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/accept", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def accept(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.accept(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/decline", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def decline(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.decline(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/cancel", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def cancel(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.cancel(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.get("/{duel_id}", response_model=DuelOut, responses={204: {"description": "Unchanged since `rev`"}})
def get_duel(
    duel_id: int,
    rev: Optional[int] = Query(None, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    duels.sweep(db)
    duel = db.query(Duel).filter(Duel.id == duel_id).first()
    # A challenge is nobody else's business; a game is the crew's to watch.
    if duel is None or (
        duel.status not in ("active", "finished") and user.id not in (duel.challenger_id, duel.opponent_id)
    ):
        raise HTTPException(404, "Game not found")
    now = datetime.utcnow()
    if duel.status == "active" and user.id in (duel.white_id, duel.black_id):
        duels.mark_seen(duel.id, user.id)
    if rev is not None and rev == duel.rev and duels.status_of(duel, now) == duel.status:
        return Response(status_code=204)
    return _out(duel, user, now, full=True)


@router.post("/{duel_id}/moves", response_model=DuelOut)
@limiter.limit(MOVE_RATE, key_func=account_key)
def play(
    request: Request,
    duel_id: int,
    data: MoveIn,
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    duel = duels.play(db, duel_id, user, data.uci, data.ply)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/resign", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def resign(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.resign(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/draw-offer", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def draw_offer(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.offer_draw(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/draw-accept", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def draw_accept(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.answer_draw(db, duel_id, user, accepted=True)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/draw-decline", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def draw_decline(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.answer_draw(db, duel_id, user, accepted=False)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/claim-timeout", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def claim_timeout(request: Request, duel_id: int, db: Session = Depends(get_db), user: User = Depends(member)):
    duel = duels.claim_timeout(db, duel_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.post("/{duel_id}/messages", response_model=DuelOut, status_code=201)
@limiter.limit(CHAT_RATE, key_func=account_key)
def post_message(
    request: Request,
    duel_id: int,
    data: MessageIn,
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """A line in the game's chat, from one of its two players. Answers with the
    whole game, its chat included, like a move."""
    duel = duels.post_message(db, duel_id, user, data.content)
    return _out(duel, user, datetime.utcnow(), full=True)


@router.delete("/{duel_id}/messages/{message_id}", response_model=DuelOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def delete_message(
    request: Request,
    duel_id: int,
    message_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """Its author takes a line back; an admin removes anybody's (audited)."""
    duel = duels.delete_message(db, duel_id, message_id, user)
    return _out(duel, user, datetime.utcnow(), full=True)
