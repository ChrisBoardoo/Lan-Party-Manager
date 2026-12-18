"""Duels — a game of chess between two members (1.6.0, roadmap piste E).

A member challenges another; once accepted it is a game played a move at a
time, in half an hour when both are there or over days when they aren't. The
rules of this module, decided 2026-11-23:

- **One game at a time.** A member has one active duel at most. Challenges
  queue up instead: MAX_INCOMING waiting per member (in a game or not), beyond
  which they can't be challenged; MAX_OUTGOING sent at a time. Accepting needs
  both players free.
- **No clock, a deadline per move** (`move_days`, chosen with the challenge).
  Past it the player who is waiting may claim the win, or keep waiting. After
  ABANDON_AFTER without a move the game closes by itself, won by whoever lost
  fewer pieces (a count, not a value; a draw when equal).
- **The server is the only referee** (python-chess): the client sends a move
  and the half-move it believes it is playing, and reads back the position and
  the legal moves. The frontend carries no chess library.
- **A win is worth XP** (xp.DUEL_WIN_XP, capped per month), when the game went
  XP_MIN_PLY half-moves or ended in checkmate: accepting a challenge and
  resigning at once must not be worth a booster.
- **The two players chat** (decided 2026-11-24): short lines, CHAT_MAX_PER_GAME
  a game, kept with it and open a day after the end; the crew watching reads
  and doesn't write. No XP, no booster, no notification for a line.

Every write takes SQLite's write lock before it reads (`lock`): a double click
on "Accept" or on a square sends the same request twice, and both copies would
pass their checks before either one wrote.
"""
import secrets
import time
import unicodedata
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import chess
from fastapi import HTTPException
from sqlalchemy import case, func, or_, text
from sqlalchemy.orm import Session

import push
from activity import add_activity, add_audit
from event_utils import _instance_tz
from models import Duel, DuelMessage, DuelMove, User

GAME_CHESS = "chess"
MOVE_DAYS = (1, 3, 7)
DEFAULT_MOVE_DAYS = 3
# A challenge may wait in a busy member's queue for the length of their game.
CHALLENGE_TTL = timedelta(days=14)
ABANDON_AFTER = timedelta(days=14)
MAX_INCOMING = 3
MAX_OUTGOING = 1
# A game ends by itself long before this (fifty moves, repetition): it only
# bounds the rows one game can write.
MAX_PLY = 1000
XP_MIN_PLY = 10
# "Your time is running out": once per move, this long before its deadline
# (decided 2026-11-24). A day ahead for 3 and 7 days; with 1 day per move a
# day ahead would be the moment the opponent played, so 6 hours.
REMINDER_LEAD = {1: timedelta(hours=6), 3: timedelta(hours=24), 7: timedelta(hours=24)}
# The leaderboard: 1 point a win, half a point a draw.
LEADERBOARD_MAX = 100
# Someone who read the game this recently is looking at the board: no "your
# move" notification on top of it.
SEEN_WINDOW_S = 30.0
SEEN_MAX = 256
# The players' chat (decided 2026-11-24): the two players write, the crew
# reads. Short lines, a bounded number per game, kept with the game; still
# open a day after the end, for the "GG".
CHAT_MAX_LEN = 200
CHAT_MAX_PER_GAME = 100
CHAT_AFTER_END = timedelta(hours=24)
# The same line again this soon is the same click sent twice.
CHAT_REPEAT_WINDOW = timedelta(seconds=5)

_seen: Dict[Tuple[int, int], float] = {}


def lock(db: Session) -> None:
    """SQLite's write lock, taken before anything the checks read."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _now() -> datetime:
    return datetime.utcnow()


# ── Reading ──────────────────────────────────────────────────────────────────

def status_of(duel: Duel, now: Optional[datetime] = None) -> str:
    """The stored status, except that a challenge nobody answered in time reads
    as "expired"."""
    if duel.status == "pending" and duel.expires_at <= (now or _now()):
        return "expired"
    return duel.status


def pending_challenges(db: Session, now: datetime):
    return db.query(Duel).filter(Duel.status == "pending", Duel.expires_at > now)


def active_duel(db: Session, user_id: int) -> Optional[Duel]:
    return (
        db.query(Duel)
        .filter(Duel.status == "active", or_(Duel.white_id == user_id, Duel.black_id == user_id))
        .first()
    )


def turn_started_at(duel: Duel) -> Optional[datetime]:
    return duel.last_move_at or duel.started_at


def move_deadline(duel: Duel) -> Optional[datetime]:
    start = turn_started_at(duel)
    return start + timedelta(days=duel.move_days) if start else None


def closes_at(duel: Duel) -> Optional[datetime]:
    start = turn_started_at(duel)
    return start + ABANDON_AFTER if start else None


def player_to_move(duel: Duel) -> Optional[int]:
    if duel.status != "active":
        return None
    return duel.white_id if duel.ply % 2 == 0 else duel.black_id


def other_player(duel: Duel, user_id: int) -> int:
    return duel.black_id if duel.white_id == user_id else duel.white_id


def pieces_lost(fen: Optional[str]) -> Tuple[int, int]:
    """(White's, Black's) pieces off the board. A promoted pawn is still one
    piece, so sixteen minus what is left is exact."""
    placement = (fen or chess.STARTING_FEN).split(" ", 1)[0]
    white = sum(1 for c in placement if c.isalpha() and c.isupper())
    black = sum(1 for c in placement if c.isalpha() and c.islower())
    return 16 - white, 16 - black


def legal_moves(duel: Duel) -> List[str]:
    if duel.status != "active" or not duel.fen:
        return []
    return sorted(move.uci() for move in chess.Board(duel.fen).legal_moves)


def in_check(duel: Duel) -> bool:
    return bool(duel.fen) and duel.status == "active" and chess.Board(duel.fen).is_check()


def chat_open(duel: Duel, user_id: int, now: datetime) -> bool:
    """Whether this member may write in the game's chat: one of its two
    players, while it is played and for CHAT_AFTER_END after it ended."""
    if user_id not in (duel.white_id, duel.black_id):
        return False
    if duel.status == "active":
        return True
    return duel.status == "finished" and duel.finished_at is not None and now - duel.finished_at <= CHAT_AFTER_END


def mark_seen(duel_id: int, user_id: int) -> None:
    now = time.monotonic()
    if len(_seen) >= SEEN_MAX:
        for key in [k for k, at in _seen.items() if now - at > SEEN_WINDOW_S]:
            del _seen[key]
        if len(_seen) >= SEEN_MAX:
            _seen.clear()
    _seen[(duel_id, user_id)] = now


def _watching(duel_id: int, user_id: int) -> bool:
    at = _seen.get((duel_id, user_id))
    return at is not None and time.monotonic() - at <= SEEN_WINDOW_S


def record(db: Session, user_id: int, versus: Optional[int] = None) -> Dict[str, int]:
    """Wins, draws and losses over the finished games, against everyone or one
    member."""
    query = db.query(Duel.white_id, Duel.black_id, Duel.result).filter(
        Duel.status == "finished", or_(Duel.white_id == user_id, Duel.black_id == user_id),
    )
    if versus is not None:
        query = query.filter(or_(Duel.white_id == versus, Duel.black_id == versus))
    out = {"wins": 0, "draws": 0, "losses": 0}
    for white_id, _black_id, result in query.all():
        if result == "draw":
            out["draws"] += 1
        elif (result == "white") == (white_id == user_id):
            out["wins"] += 1
        else:
            out["losses"] += 1
    return out


def leaderboard(db: Session, limit: int) -> List[Tuple[User, Dict[str, int]]]:
    """The crew's chess players, best first: points (1 a win, ½ a draw), then
    wins, then fewer games (the same points in fewer games is better), then
    name. Members who played at least one finished game and are still in the
    crew. Two grouped queries, whatever the number of games."""
    tally: Dict[int, Dict[str, int]] = {}
    for colour, column in (("white", Duel.white_id), ("black", Duel.black_id)):
        rows = (
            db.query(
                column,
                func.count(Duel.id),
                func.sum(case((Duel.result == colour, 1), else_=0)),
                func.sum(case((Duel.result == "draw", 1), else_=0)),
            )
            .filter(Duel.status == "finished", column.isnot(None))
            .group_by(column)
            .all()
        )
        for user_id, games, wins, draws in rows:
            line = tally.setdefault(user_id, {"games": 0, "wins": 0, "draws": 0})
            line["games"] += games
            line["wins"] += wins or 0
            line["draws"] += draws or 0
    if not tally:
        return []
    users = {
        u.id: u
        for u in db.query(User).filter(User.id.in_(tally), User.is_active.is_(True), User.deleted_at.is_(None))
    }
    board = []
    for user_id, line in tally.items():
        if user_id not in users:
            continue
        line["losses"] = line["games"] - line["wins"] - line["draws"]
        line["half_points"] = 2 * line["wins"] + line["draws"]
        board.append((users[user_id], line))
    board.sort(key=lambda e: (-e[1]["half_points"], -e[1]["wins"], e[1]["games"], e[0].username.lower()))
    return board[:limit]


def paying_wins(db: Session, per_month: int) -> Dict[int, int]:
    """How many of each member's wins pay XP: the first `per_month` of each
    local month, among the games long enough to count."""
    tz = _instance_tz(db)
    rows = (
        db.query(Duel.white_id, Duel.black_id, Duel.result, Duel.finished_at)
        .filter(
            Duel.status == "finished",
            Duel.result.in_(("white", "black")),
            Duel.finished_at.isnot(None),
            or_(Duel.ply >= XP_MIN_PLY, Duel.end_reason == "checkmate"),
        )
        .all()
    )
    months: Counter = Counter()
    for white_id, black_id, result, at in rows:
        local = at.replace(tzinfo=timezone.utc).astimezone(tz)
        months[(white_id if result == "white" else black_id, local.year, local.month)] += 1
    wins: Counter = Counter()
    for (user_id, _year, _month), n in months.items():
        wins[user_id] += min(n, per_month)
    return dict(wins)


# ── Writing ──────────────────────────────────────────────────────────────────

def _get(db: Session, duel_id: int) -> Duel:
    duel = db.query(Duel).filter(Duel.id == duel_id).first()
    if not duel:
        raise HTTPException(404, "Game not found")
    return duel


def _bump(duel: Duel) -> None:
    duel.rev = (duel.rev or 0) + 1


def _name(user: Optional[User]) -> str:
    return user.username if user else "someone"


def _finish(db: Session, duel: Duel, result: str, reason: str, by_user_id: Optional[int], at: datetime) -> None:
    """Close the game and tell the crew. `by_user_id`: the member whose action
    ended it (None when the app closed it), who needs no notification."""
    duel.status = "finished"
    duel.result = result
    duel.end_reason = reason
    duel.finished_at = at
    duel.draw_offered_by = None
    _bump(duel)

    if result == "draw":
        actor, other = duel.white, duel.black
        why = {
            "stalemate": "stalemate", "insufficient_material": "not enough pieces left to win",
            "repetition": "the same position three times", "fifty_moves": "fifty moves without a capture",
            "move_limit": "the game went on too long", "agreement": "by agreement",
            "abandoned": f"closed after {ABANDON_AFTER.days} days without a move",
        }.get(reason, reason)
        description = f"drew with {_name(other)} at chess ({why})"
    else:
        actor, other = (duel.white, duel.black) if result == "white" else (duel.black, duel.white)
        how = {
            "checkmate": f"by checkmate in {(duel.ply + 1) // 2} moves",
            "resignation": "by resignation",
            "timeout": "on time",
            "abandoned": f"on pieces, after {ABANDON_AFTER.days} days without a move",
            "left": "(their opponent left the crew)",
        }.get(reason, "")
        description = f"beat {_name(other)} at chess {how}".rstrip()

    # One line for the whole crew; the players other than the one who ended
    # it get it on their devices too (an addressed copy would show twice).
    add_activity(db, actor.id, "duel_finished", description, "duel", duel.id)
    for player_id in (duel.white_id, duel.black_id):
        if player_id != by_user_id:
            push.queue_activity(
                db, recipient_user_id=player_id, actor_id=actor.id, action="duel_finished",
                description=description, entity_type="duel", entity_id=duel.id,
            )
    import achievements

    db.flush()
    for p in (duel.white, duel.black):
        if p is not None and not getattr(p, "deleted_at", None):
            achievements.sync_user_achievements(db, p, notify=True)


def _stale(db: Session, now: datetime):
    return db.query(Duel).filter(
        Duel.status == "active",
        func.coalesce(Duel.last_move_at, Duel.started_at) <= now - ABANDON_AFTER,
    )


def _close_stale(db: Session, now: datetime) -> int:
    """Close the games left ABANDON_AFTER without a move. The caller holds the
    write lock. Dated at the moment the game ran out, not at the moment
    someone noticed, so the month its XP counts in doesn't depend on a visit."""
    closed = 0
    for duel in _stale(db, now).all():
        white_lost, black_lost = pieces_lost(duel.fen)
        result = "white" if white_lost < black_lost else "black" if black_lost < white_lost else "draw"
        _finish(db, duel, result, "abandoned", None, closes_at(duel))
        closed += 1
    if closed:
        db.flush()  # sessions don't autoflush here: the checks that follow query
    return closed


def sweep(db: Session) -> int:
    """Close abandoned games; cheap when there is none (one indexed read)."""
    now = _now()
    if _stale(db, now).with_entities(Duel.id).first() is None:
        return 0
    lock(db)
    closed = _close_stale(db, now)
    db.commit()
    return closed


def _reminder_lead(duel: Duel) -> timedelta:
    return REMINDER_LEAD.get(duel.move_days, timedelta(hours=24))


def send_reminders(db: Session) -> int:
    """"Your time is running out", once per move, to the player to move when
    their deadline is within REMINDER_LEAD (scheduled every hour, so it lands
    up to an hour after that). Nothing past the deadline: the opponent may
    claim the win then, the reminder would come too late. Nothing while the
    feature is off. Someone looking at the board isn't told, but the move
    counts as reminded."""
    from router_settings import is_feature_enabled  # lazy: router_settings imports a lot

    if not is_feature_enabled(db, "duels"):
        return 0
    pending = Duel.status == "active", or_(Duel.reminded_ply.is_(None), Duel.reminded_ply != Duel.ply)
    if db.query(Duel.id).filter(*pending).first() is None:
        return 0
    lock(db)
    now = _now()
    sent = 0
    for duel in db.query(Duel).filter(*pending).all():
        deadline = move_deadline(duel)
        if deadline is None or not (deadline - _reminder_lead(duel) <= now < deadline):
            continue
        duel.reminded_ply = duel.ply
        to_move = player_to_move(duel)
        if _watching(duel.id, to_move):
            continue
        hours = max(1, -(-int((deadline - now).total_seconds()) // 3600))  # rounded up
        add_activity(
            db, other_player(duel, to_move), "duel_reminder",
            f"is waiting for your move: {hours} h left", "duel", duel.id,
            recipient_user_id=to_move,
        )
        sent += 1
    db.commit()
    return sent


def challenge(db: Session, challenger: User, opponent_id: int, move_days: int) -> Duel:
    if move_days not in MOVE_DAYS:
        raise HTTPException(400, "Choose 1, 3 or 7 days per move")
    if opponent_id == challenger.id:
        raise HTTPException(400, "You can't challenge yourself")
    lock(db)
    now = _now()
    _close_stale(db, now)
    opponent = (
        db.query(User)
        .filter(User.id == opponent_id, User.is_active.is_(True), User.deleted_at.is_(None))
        .first()
    )
    if not opponent:
        raise HTTPException(404, "Member not found")
    pair = (challenger.id, opponent.id)
    between = or_(
        (Duel.challenger_id == pair[0]) & (Duel.opponent_id == pair[1]),
        (Duel.challenger_id == pair[1]) & (Duel.opponent_id == pair[0]),
    )
    if db.query(Duel.id).filter(Duel.status == "active", between).first():
        raise HTTPException(409, f"You're already playing {opponent.username}")
    if pending_challenges(db, now).filter(between).first():
        raise HTTPException(409, f"A challenge is already waiting between you and {opponent.username}")
    if pending_challenges(db, now).filter(Duel.challenger_id == challenger.id).count() >= MAX_OUTGOING:
        raise HTTPException(409, "You already have a challenge waiting: cancel it to send another")
    if pending_challenges(db, now).filter(Duel.opponent_id == opponent.id).count() >= MAX_INCOMING:
        raise HTTPException(409, f"{opponent.username} already has {MAX_INCOMING} challenges waiting")

    duel = Duel(
        game=GAME_CHESS, challenger_id=challenger.id, opponent_id=opponent.id, status="pending",
        move_days=move_days, created_at=now, expires_at=now + CHALLENGE_TTL,
    )
    db.add(duel)
    db.flush()
    add_activity(
        db, challenger.id, "duel_challenge", "challenged you to a game of chess", "duel", duel.id,
        recipient_user_id=opponent.id,
    )
    db.commit()
    return duel


def _pending_duel(db: Session, duel_id: int, now: datetime) -> Duel:
    duel = _get(db, duel_id)
    if status_of(duel, now) != "pending":
        raise HTTPException(409, "This challenge is no longer waiting")
    return duel


def accept(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    now = _now()
    _close_stale(db, now)  # a game that has run out mustn't keep anyone busy
    duel = _pending_duel(db, duel_id, now)
    if duel.opponent_id != user.id:
        raise HTTPException(404, "Game not found")
    challenger = duel.challenger
    if not challenger.is_active or challenger.deleted_at is not None:
        duel.status = "cancelled"
        _bump(duel)
        db.commit()
        raise HTTPException(409, "This challenge is no longer waiting")
    if active_duel(db, user.id):
        raise HTTPException(409, "Finish your game first: one game at a time")
    if active_duel(db, challenger.id):
        raise HTTPException(409, f"{challenger.username} is in a game: the challenge waits until it's over")

    challenger_is_white = secrets.randbelow(2) == 0
    duel.white_id, duel.black_id = (
        (challenger.id, user.id) if challenger_is_white else (user.id, challenger.id)
    )
    duel.status = "active"
    duel.fen = chess.STARTING_FEN
    duel.ply = 0
    duel.started_at = now
    _bump(duel)
    colour = "White, your move" if challenger_is_white else "Black"
    add_activity(
        db, user.id, "duel_accepted", f"accepted your chess challenge: you play {colour}", "duel", duel.id,
        recipient_user_id=challenger.id,
    )
    db.commit()
    return duel


def decline(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    duel = _pending_duel(db, duel_id, _now())
    if duel.opponent_id != user.id:
        raise HTTPException(404, "Game not found")
    duel.status = "declined"
    _bump(duel)
    add_activity(
        db, user.id, "duel_declined", "declined your chess challenge", "duel", duel.id,
        recipient_user_id=duel.challenger_id,
    )
    db.commit()
    return duel


def cancel(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    duel = _pending_duel(db, duel_id, _now())
    if duel.challenger_id != user.id:
        raise HTTPException(404, "Game not found")
    duel.status = "cancelled"
    _bump(duel)
    db.commit()
    return duel


def _active_duel_of(db: Session, duel_id: int, user: User, now: datetime) -> Duel:
    """The game, for one of its two players, while it is being played."""
    _close_stale(db, now)
    duel = _get(db, duel_id)
    if user.id not in (duel.white_id, duel.black_id):
        raise HTTPException(403, "You're not playing this game")
    if duel.status != "active":
        raise HTTPException(409, "This game is over")
    return duel


def _board(db: Session, duel: Duel) -> chess.Board:
    """The position with its history (a repetition is a matter of history,
    which a FEN doesn't carry)."""
    board = chess.Board()
    for (uci,) in db.query(DuelMove.uci).filter(DuelMove.duel_id == duel.id).order_by(DuelMove.ply).all():
        board.push(chess.Move.from_uci(uci))
    return board


def _outcome(board: chess.Board) -> Optional[Tuple[str, str]]:
    if board.is_checkmate():
        return ("black" if board.turn == chess.WHITE else "white", "checkmate")
    if board.is_stalemate():
        return ("draw", "stalemate")
    if board.is_insufficient_material():
        return ("draw", "insufficient_material")
    if board.is_repetition(3):
        return ("draw", "repetition")
    if board.halfmove_clock >= 100:
        return ("draw", "fifty_moves")
    if board.ply() >= MAX_PLY:
        return ("draw", "move_limit")
    return None


def play(db: Session, duel_id: int, user: User, uci: str, ply: int) -> Duel:
    lock(db)
    now = _now()
    duel = _active_duel_of(db, duel_id, user, now)
    if ply != duel.ply:
        raise HTTPException(409, "The position has changed: the board was reloaded")
    if player_to_move(duel) != user.id:
        raise HTTPException(409, "It's not your turn")
    board = _board(db, duel)
    try:
        move = chess.Move.from_uci(uci)
    except ValueError:
        raise HTTPException(400, "That isn't a move")
    if move not in board.legal_moves:
        raise HTTPException(400, "That move isn't legal")
    san = board.san(move)
    board.push(move)

    db.add(DuelMove(duel_id=duel.id, ply=duel.ply + 1, user_id=user.id, uci=move.uci(), san=san, created_at=now))
    duel.ply += 1
    duel.fen = board.fen()
    duel.last_move_at = now
    duel.draw_offered_by = None  # a move answers a pending offer: no
    _bump(duel)

    outcome = _outcome(board)
    if outcome:
        _finish(db, duel, outcome[0], outcome[1], user.id, now)
    else:
        opponent_id = other_player(duel, user.id)
        if not _watching(duel.id, opponent_id):
            add_activity(
                db, user.id, "duel_your_move", f"played {san}: your move", "duel", duel.id,
                recipient_user_id=opponent_id,
            )
    db.commit()
    return duel


def resign(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    now = _now()
    duel = _active_duel_of(db, duel_id, user, now)
    _finish(db, duel, "black" if duel.white_id == user.id else "white", "resignation", user.id, now)
    db.commit()
    return duel


def offer_draw(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    duel = _active_duel_of(db, duel_id, user, _now())
    if duel.draw_offered_by == user.id:
        db.rollback()  # a double click: the offer stands
        return duel
    if duel.draw_offered_by is not None:
        raise HTTPException(409, "Your opponent already offered a draw: answer it")
    duel.draw_offered_by = user.id
    _bump(duel)
    add_activity(
        db, user.id, "duel_draw_offer", "offered you a draw", "duel", duel.id,
        recipient_user_id=other_player(duel, user.id),
    )
    db.commit()
    return duel


def answer_draw(db: Session, duel_id: int, user: User, accepted: bool) -> Duel:
    lock(db)
    now = _now()
    duel = _active_duel_of(db, duel_id, user, now)
    offerer = duel.draw_offered_by
    if offerer is None or offerer == user.id:
        raise HTTPException(409, "There is no draw offer to answer")
    if accepted:
        _finish(db, duel, "draw", "agreement", user.id, now)
    else:
        duel.draw_offered_by = None
        _bump(duel)
        add_activity(
            db, user.id, "duel_draw_declined", "declined your draw offer", "duel", duel.id,
            recipient_user_id=offerer,
        )
    db.commit()
    return duel


def claim_timeout(db: Session, duel_id: int, user: User) -> Duel:
    lock(db)
    now = _now()
    duel = _active_duel_of(db, duel_id, user, now)
    if player_to_move(duel) == user.id:
        raise HTTPException(409, "It's your move")
    if now <= move_deadline(duel):
        raise HTTPException(409, "Your opponent still has time to move")
    _finish(db, duel, "white" if duel.white_id == user.id else "black", "timeout", user.id, now)
    db.commit()
    return duel


# ── The players' chat ────────────────────────────────────────────────────────

def clean_message(content: str) -> str:
    """One line: control characters out, runs of whitespace (line breaks
    included) down to a space. Joiners stay, an emoji sequence needs them."""
    kept = "".join(" " if unicodedata.category(c) == "Cc" else c for c in content)
    return " ".join(kept.split())


def post_message(db: Session, duel_id: int, user: User, content: str) -> Duel:
    """A line from one of the two players. It moves `rev`, so the board's poll
    brings it to the other player and to whoever is watching. No notification:
    a move already sends one, a line on top of it would be noise."""
    line = clean_message(content)
    if not line:
        raise HTTPException(400, "The message is empty")
    if len(line) > CHAT_MAX_LEN:
        raise HTTPException(400, f"A message is {CHAT_MAX_LEN} characters at most")
    lock(db)
    now = _now()
    _close_stale(db, now)
    duel = _get(db, duel_id)
    if user.id not in (duel.white_id, duel.black_id):
        raise HTTPException(403, "Only the two players write in this game's chat")
    if not chat_open(duel, user.id, now):
        raise HTTPException(409, "This game's chat is closed")
    last = db.query(DuelMessage).filter(DuelMessage.duel_id == duel.id).order_by(DuelMessage.id.desc()).first()
    if (
        last is not None and last.user_id == user.id and last.content == line
        and last.created_at is not None and now - last.created_at <= CHAT_REPEAT_WINDOW
    ):
        db.rollback()  # a double click on "Send": the line is there once
        return duel
    written = db.query(func.count(DuelMessage.id)).filter(DuelMessage.duel_id == duel.id).scalar()
    if written >= CHAT_MAX_PER_GAME:
        raise HTTPException(409, f"This game's chat is full ({CHAT_MAX_PER_GAME} messages)")
    db.add(DuelMessage(duel_id=duel.id, user_id=user.id, content=line, created_at=now))
    _bump(duel)
    db.commit()
    return duel


def delete_message(db: Session, duel_id: int, message_id: int, user: User) -> Duel:
    """Its author takes a line back, at any time; an admin removes one (audited)."""
    lock(db)
    duel = _get(db, duel_id)
    message = db.query(DuelMessage).filter(DuelMessage.id == message_id, DuelMessage.duel_id == duel.id).first()
    if message is None:
        raise HTTPException(404, "Message not found")
    if message.user_id != user.id:
        if user.role != "admin":
            raise HTTPException(403, "You can only delete your own messages")
        add_audit(db, user.id, "duel_message_deleted", f"Chess game #{duel.id}: a message by user #{message.user_id}")
    db.delete(message)
    _bump(duel)
    db.commit()
    return duel


def on_member_left(db: Session, user: User) -> None:
    """An account deactivated or deleted: its game in progress is lost, its
    challenges withdrawn. The finished games stay. The caller holds the write
    lock and commits."""
    duel = active_duel(db, user.id)
    if duel is not None:
        _finish(db, duel, "black" if duel.white_id == user.id else "white", "left", user.id, _now())
    waiting = db.query(Duel).filter(
        Duel.status == "pending", or_(Duel.challenger_id == user.id, Duel.opponent_id == user.id),
    )
    for pending in waiting.all():
        pending.status = "cancelled"
        _bump(pending)
