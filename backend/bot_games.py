"""Chess against the computer, with an Elo (1.6.0, lot E.6; plan
md/2.features/duels/ia_locale.md).

The bot plays in the member's browser (frontend/src/lib/chessBot): the server
never runs it. It keeps the games and the member's Elo against the bot. The
rules, decided 2026-12-04:

- **A ladder of bots**, LEVEL_MIN to LEVEL_MAX by LEVEL_STEP; the first game is
  against START. The member picks the next one (up after a win, down after a
  loss, in the app).
- **Only the Elo moves.** No win/draw/loss tally, no XP, no booster, no line in
  the crew's feed, nothing in the duels' record or leaderboard: there is
  nothing to farm. Kept: the Elo, the number of games (for K only) and the
  strongest bot beaten (a maximum, not a count).
- **Standard Elo against the bot's number**: K_NEW for the first NEW_GAMES
  games, then K, never below FLOOR. A win against a bot more than NO_GAIN_GAP
  under the member's Elo pays nothing; a loss always costs.
- **A started game counts.** Starting another while one is open closes it as
  lost ("abandoned"): reloading the page must not wipe a defeat. The same
  start twice within DOUBLE_START (a double click) is the same game.
- **The server replays the game** with python-chess when it ends: every move
  legal, and the end it is told must be true on the final position. A win is
  a checkmate given by the member. It can't check that the bot's moves are the
  bot's (it runs in the browser): a crafted request can fake a win, one more
  reason nothing is won here but the number.

Every write takes SQLite's write lock before it reads (duels.lock): a double
click on "Play" or on the last move sends the same request twice.
"""
import math
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

import chess
from fastapi import HTTPException
from sqlalchemy.orm import Session

import duels
from models import BotGame, BotRating, User

LEVEL_MIN = 400
LEVEL_MAX = 1600
LEVEL_STEP = 100
LEVELS = tuple(range(LEVEL_MIN, LEVEL_MAX + 1, LEVEL_STEP))
START = 600
K_NEW = 40
K = 20
NEW_GAMES = 10
FLOOR = 100
NO_GAIN_GAP = 400
HISTORY_KEEP = 50
DOUBLE_START = timedelta(seconds=10)
LEADERBOARD_MAX = 100
# How a game can end, as the client reports it. The bot never resigns.
END_REASONS = (
    "checkmate", "stalemate", "insufficient_material", "repetition", "fifty_moves", "move_limit", "resignation",
)
SCORE = {"win": 1.0, "draw": 0.5, "loss": 0.0}


def _now() -> datetime:
    return datetime.utcnow()


# ── The Elo ──────────────────────────────────────────────────────────────────

def k_factor(games: int) -> int:
    """K_NEW while the member finds their level, then K."""
    return K_NEW if games < NEW_GAMES else K


def expected(rating: int, bot_elo: int) -> float:
    return 1 / (1 + 10 ** ((bot_elo - rating) / 400))


def change(rating: int, games: int, bot_elo: int, result: str) -> int:
    """The points a result brings (rounded half up: +24.5 is +25, -15.5 is
    -15), never taking the rating under FLOOR."""
    if result == "win" and rating - bot_elo > NO_GAIN_GAP:
        return 0
    delta = math.floor(k_factor(games) * (SCORE[result] - expected(rating, bot_elo)) + 0.5)
    return max(FLOOR, rating + delta) - rating


def stakes(rating: int, games: int) -> List[Dict[str, int]]:
    """What each bot of the ladder is worth now, win, draw or loss."""
    return [
        {"bot_elo": level, **{result: change(rating, games, level, result) for result in SCORE}}
        for level in LEVELS
    ]


def is_provisional(rating: Optional[BotRating]) -> bool:
    return rating is None or rating.games < NEW_GAMES


# ── Reading ──────────────────────────────────────────────────────────────────

def get_rating(db: Session, user_id: int) -> Optional[BotRating]:
    return db.query(BotRating).filter(BotRating.user_id == user_id).first()


def open_game(db: Session, user_id: int) -> Optional[BotGame]:
    return (
        db.query(BotGame)
        .filter(BotGame.user_id == user_id, BotGame.status == "playing")
        .order_by(BotGame.id.desc())
        .first()
    )


def last_finished(db: Session, user_id: int) -> Optional[BotGame]:
    return (
        db.query(BotGame)
        .filter(BotGame.user_id == user_id, BotGame.status == "finished")
        .order_by(BotGame.id.desc())
        .first()
    )


def next_color(db: Session, user_id: int) -> str:
    """Colours alternate; White for the first game."""
    last = db.query(BotGame.color).filter(BotGame.user_id == user_id).order_by(BotGame.id.desc()).first()
    return "black" if last is not None and last[0] == "white" else "white"


def leaderboard(db: Session, limit: int) -> List[Tuple[User, BotRating]]:
    """The crew's Elo against the bot, best first, among the members still in
    the crew who finished at least one game."""
    return (
        db.query(User, BotRating)
        .join(BotRating, BotRating.user_id == User.id)
        .filter(BotRating.games > 0, User.is_active.is_(True), User.deleted_at.is_(None))
        .order_by(BotRating.rating.desc(), BotRating.best_win.desc(), User.username)
        .limit(limit)
        .all()
    )


# ── Writing ──────────────────────────────────────────────────────────────────

def _rating_row(db: Session, user_id: int) -> BotRating:
    row = get_rating(db, user_id)
    if row is None:
        row = BotRating(user_id=user_id, rating=START, games=0)
        db.add(row)
        db.flush()
    return row


def _close(
    game: BotGame, row: BotRating, result: str, reason: str, moves: Optional[List[str]], now: datetime,
) -> None:
    before = row.rating
    row.rating = before + change(before, row.games, game.bot_elo, result)
    row.games += 1
    if result == "win":
        row.best_win = max(row.best_win or 0, game.bot_elo)
    row.updated_at = now
    game.status = "finished"
    game.result = result
    game.end_reason = reason
    game.finished_at = now
    game.rating_before = before
    game.rating_after = row.rating
    if moves is not None:
        game.moves = " ".join(moves)
        game.plies = len(moves)


def _prune(db: Session, user_id: int) -> None:
    """Keep the member's HISTORY_KEEP latest finished games."""
    old = [
        game_id
        for (game_id,) in db.query(BotGame.id)
        .filter(BotGame.user_id == user_id, BotGame.status == "finished")
        .order_by(BotGame.id.desc())
        .offset(HISTORY_KEEP)
        .all()
    ]
    if old:
        db.query(BotGame).filter(BotGame.id.in_(old)).delete(synchronize_session=False)


def start(db: Session, user: User, bot_elo: int) -> Tuple[BotGame, Optional[BotGame]]:
    """A new game against `bot_elo`: (the game, the open one it closed as lost
    or None)."""
    if bot_elo not in LEVELS:
        raise HTTPException(400, f"Choose a bot from {LEVEL_MIN} to {LEVEL_MAX}, by {LEVEL_STEP}")
    duels.lock(db)
    now = _now()
    row = _rating_row(db, user.id)
    current = open_game(db, user.id)
    abandoned = None
    if current is not None:
        if current.bot_elo == bot_elo and now - current.started_at <= DOUBLE_START:
            db.commit()  # a double click on "Play": the same game
            return current, None
        _close(current, row, "loss", "abandoned", None, now)
        abandoned = current
    game = BotGame(
        user_id=user.id, bot_elo=bot_elo, color=next_color(db, user.id), status="playing", started_at=now,
    )
    db.add(game)
    db.flush()
    _prune(db, user.id)
    db.commit()
    return game, abandoned


def replay(moves: List[str]) -> chess.Board:
    """The game from the start, every move checked; nothing after its end."""
    board = chess.Board()
    for number, uci in enumerate(moves, start=1):
        if duels._outcome(board) is not None:
            raise HTTPException(400, f"Move {number} comes after the end of the game")
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            raise HTTPException(400, f"Move {number} isn't a move")
        if move not in board.legal_moves:
            raise HTTPException(400, f"Move {number} ({uci}) isn't legal")
        board.push(move)
    return board


def finish(db: Session, user: User, game_id: int, moves: List[str], end: str) -> BotGame:
    """The end of a game, as the member's browser saw it. Replayed before the
    lock (python-chess only, no database), then checked against the game."""
    if end not in END_REASONS:
        raise HTTPException(400, "Unknown end of game")
    board = replay(moves)
    duels.lock(db)
    game = db.query(BotGame).filter(BotGame.id == game_id, BotGame.user_id == user.id).first()
    if game is None:
        raise HTTPException(404, "Game not found")
    if game.status == "finished":
        db.commit()  # a double click: the result is already in, once
        return game
    outcome = duels._outcome(board)
    if outcome is None:
        if end != "resignation":
            raise HTTPException(409, "The game isn't over on the board")
        result, reason = "loss", "resignation"
    else:
        winner, reason = outcome
        # Resigning a game that is already over: the board's ending stands.
        if end not in (reason, "resignation"):
            raise HTTPException(409, "The game didn't end that way")
        result = "draw" if winner == "draw" else "win" if winner == game.color else "loss"
    _close(game, _rating_row(db, user.id), result, reason, moves, _now())
    import achievements

    db.flush()
    achievements.sync_user_achievements(db, user, notify=True)
    db.commit()
    return game


def on_member_deleted(db: Session, user: User) -> None:
    """A deleted account takes its games and its Elo with it. The caller holds
    the write lock and commits."""
    db.query(BotGame).filter(BotGame.user_id == user.id).delete(synchronize_session=False)
    db.query(BotRating).filter(BotRating.user_id == user.id).delete(synchronize_session=False)
