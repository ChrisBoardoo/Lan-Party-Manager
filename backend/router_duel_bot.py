"""Chess against the computer — /api/duels/bot

The HTTP side of bot_games.py (1.6.0, lot E.6). Mounted before the duels'
router: `/api/duels/bot/...` must never be read as a duel id.

Behind `duels_enabled`, like the duels: members get 404 while it's off. A
member sees and writes their own games only; the crew sees everyone's Elo
(leaderboard, player page). The Elo arithmetic stays here on the server: the
ladder answers with what each bot is worth, win, draw or loss.
"""
from datetime import datetime
from typing import Annotated, List, Literal, Optional

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

import bot_games
import duels
from database import get_db
from limiter import account_key, limiter
from models import User
from router_settings import require_feature
from schemas import UserPublic

router = APIRouter()

# A game takes minutes: thirty an hour is already a long evening.
START_RATE = "30/hour"
FINISH_RATE = "20/minute"

member = require_feature("duels")

Uci = Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]


class BotGameOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    bot_elo: int
    color: str  # white | black: the member's
    status: str  # playing | finished
    result: Optional[str] = None  # win | draw | loss
    end_reason: Optional[str] = None
    plies: int
    rating_before: Optional[int] = None
    rating_after: Optional[int] = None
    started_at: datetime
    finished_at: Optional[datetime] = None


class BotLevelOut(BaseModel):
    bot_elo: int
    # Points the member would win or lose against this bot now.
    win: int
    draw: int
    loss: int


class BotMeOut(BaseModel):
    rating: int
    # The first bot_games.NEW_GAMES games: the Elo still moves fast.
    provisional: bool
    best_win: Optional[int] = None
    open_game: Optional[BotGameOut] = None
    last_game: Optional[BotGameOut] = None
    next_color: str
    start: int
    levels: List[BotLevelOut]


class BotStartIn(BaseModel):
    bot_elo: int = Field(..., ge=bot_games.LEVEL_MIN, le=bot_games.LEVEL_MAX)


class BotStartOut(BaseModel):
    game: BotGameOut
    # The game that was still open, now counted lost.
    abandoned: Optional[BotGameOut] = None
    rating: int


class BotFinishIn(BaseModel):
    moves: List[Uci] = Field(default_factory=list, max_length=duels.MAX_PLY)
    end: Literal[bot_games.END_REASONS]  # type: ignore[valid-type]


class BotFinishOut(BaseModel):
    game: BotGameOut
    rating: int
    provisional: bool
    best_win: Optional[int] = None


class BotLeaderboardEntry(BaseModel):
    user: UserPublic
    rating: int
    provisional: bool
    best_win: Optional[int] = None


def _game(game: Optional[object]) -> Optional[BotGameOut]:
    return BotGameOut.model_validate(game) if game is not None else None


@router.get("/me", response_model=BotMeOut)
def me(db: Session = Depends(get_db), user: User = Depends(member)):
    """My Elo against the bot, my open game, my last one, and the ladder."""
    row = bot_games.get_rating(db, user.id)
    rating = row.rating if row else bot_games.START
    games = row.games if row else 0
    return BotMeOut(
        rating=rating,
        provisional=bot_games.is_provisional(row),
        best_win=row.best_win if row else None,
        open_game=_game(bot_games.open_game(db, user.id)),
        last_game=_game(bot_games.last_finished(db, user.id)),
        next_color=bot_games.next_color(db, user.id),
        start=bot_games.START,
        levels=[BotLevelOut(**line) for line in bot_games.stakes(rating, games)],
    )


@router.get("/leaderboard", response_model=List[BotLeaderboardEntry])
def leaderboard(
    limit: int = Query(20, ge=1, le=bot_games.LEADERBOARD_MAX),
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """The crew's Elo against the computer, best first."""
    return [
        BotLeaderboardEntry(
            user=UserPublic.model_validate(member_), rating=row.rating,
            provisional=bot_games.is_provisional(row), best_win=row.best_win,
        )
        for member_, row in bot_games.leaderboard(db, limit)
    ]


@router.post("/start", response_model=BotStartOut, status_code=201)
@limiter.limit(START_RATE, key_func=account_key)
def start(request: Request, data: BotStartIn, db: Session = Depends(get_db), user: User = Depends(member)):
    """A new game against a bot of the ladder. A game still open is counted
    lost first; the same start twice in a row is the same game."""
    game, abandoned = bot_games.start(db, user, data.bot_elo)
    row = bot_games.get_rating(db, user.id)
    return BotStartOut(game=_game(game), abandoned=_game(abandoned), rating=row.rating)


@router.post("/{game_id}/finish", response_model=BotFinishOut)
@limiter.limit(FINISH_RATE, key_func=account_key)
def finish(
    request: Request,
    game_id: int,
    data: BotFinishIn,
    db: Session = Depends(get_db),
    user: User = Depends(member),
):
    """The game's moves from the start and how it ended. The server replays
    them; the Elo moves once, whatever the number of times this is sent."""
    game = bot_games.finish(db, user, game_id, data.moves, data.end)
    row = bot_games.get_rating(db, user.id)
    return BotFinishOut(
        game=_game(game), rating=row.rating, provisional=bot_games.is_provisional(row), best_win=row.best_win,
    )
