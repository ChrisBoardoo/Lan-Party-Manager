from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session
from typing import Optional
from datetime import datetime
import json
import math
import random

from database import get_db
from models import (
    User, Tournament, Team, TeamMember, Match, MatchGame, MatchPrediction, Game, EventRSVP, ScheduleBlock, UserGameLibrary,
)
from schemas import (
    TournamentCreate, TournamentOut, TournamentUpdate,
    TeamCreate, TeamOut, TeamsReplace, MatchUpdate, MatchOut, MatchGameIn, MatchResultIn,
    RoundRobinStanding, HallOfFameEntry,
    TournamentGameOut, GameStatsSummary, GameStatsLeader, GameStatsDetail,
    PlayerGameStatsLine, UnlinkedTournamentOut,
)
from auth import get_current_user, require_admin
from activity import add_activity, add_audit
from games_catalog import resolve_game
from router_settings import is_feature_enabled
from tournament_stats import stats_load_options, tournament_load_options
from tournament_stats import (
    decided_matches, leaderboard_key, linked_tournaments, player_game_records,
    team_records, winning_user_ids,
)
from xp import invalidate_ledger

router = APIRouter()

ROUNDS_MAP = {
    2: ["final"],
    4: ["semifinal", "final"],
    8: ["quarterfinal", "semifinal", "final"],
    16: ["round_of_16", "quarterfinal", "semifinal", "final"],
}


def _bracket_rounds(n: int) -> list[str]:
    size = 2 ** math.ceil(math.log2(max(n, 2)))
    return ROUNDS_MAP.get(size, ["final"])


def _lock(db: Session) -> None:
    """Serialize a result write (router_expenses._lock): two clicks on the same
    result both found the match undecided, and each advanced it and wrote its
    activity. Taken before the match is read, so the second one reads what the
    first one committed. SQLite only; another engine keeps its isolation."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _check_format(bracket_type: str, best_of: int, final_best_of: Optional[int], allow_draws: bool) -> None:
    """422 on a format that can't be played: a final's own best-of in a round
    robin (there is no final), draws outside a round robin played best-of-1 (a
    knockout needs a winner, and in a best-of-3 a drawn game decides nothing)."""
    if final_best_of is not None and bracket_type == "round_robin":
        raise HTTPException(422, "A round robin has no final: it is played in the tournament's best-of")
    if allow_draws and (bracket_type != "round_robin" or best_of != 1):
        raise HTTPException(422, "Draws are only possible in a round robin played best-of-1")


def _delete_matches(db: Session, tid: int) -> None:
    """Every match of a tournament, games and predictions first: foreign keys are
    enforced and the schema has no ON DELETE action, so child rows would block the delete."""
    match_ids = select(Match.id).where(Match.tournament_id == tid)
    db.query(MatchPrediction).filter(MatchPrediction.match_id.in_(match_ids)).delete(synchronize_session=False)
    db.query(MatchGame).filter(MatchGame.match_id.in_(match_ids)).delete(synchronize_session=False)
    db.query(Match).filter(Match.tournament_id == tid).delete(synchronize_session=False)


def _match_or_404(db: Session, tid: int, match_id: int) -> tuple[Match, Tournament]:
    match = db.query(Match).filter(Match.id == match_id, Match.tournament_id == tid).first()
    if not match:
        raise HTTPException(404, "Match not found")
    return match, db.query(Tournament).filter(Tournament.id == tid).first()


def _require_staff(t: Tournament, user: User) -> None:
    if t.organizer_id != user.id and user.role != "admin":
        raise HTTPException(403, "Forbidden")


def _games_outcome(t: Tournament, match: Match, games: list[MatchGameIn]) -> tuple[str, Optional[str], int, int]:
    """What `games`, played in that order, make of the match: (status, the side
    that won it — "a", "b", "draw" or None while undecided —, games won by A,
    by B). 422 on a game played after the match was decided, or on a draw
    where there can't be one.

    Decided when a side reaches best_of // 2 + 1 games; fewer games leave the
    match in progress; none, pending. A draw only in a round robin played
    best-of-1 with draws allowed: the match is then over, 0-0, nobody won —
    the draw the standings have always counted."""
    need = match.best_of // 2 + 1
    wins = {"a": 0, "b": 0}
    decided: Optional[str] = None
    for number, game in enumerate(games, start=1):
        if decided is not None:
            raise HTTPException(422, f"The match was decided at game {number - 1}: there is no game {number}")
        if game.winner == "draw":
            if not (t.bracket_type == "round_robin" and t.allow_draws and match.best_of == 1):
                raise HTTPException(
                    422, "A draw is only possible in a round robin played best-of-1, with draws allowed"
                )
            decided = "draw"
            continue
        wins[game.winner] += 1
        if wins[game.winner] >= need:
            decided = game.winner
    if not games:
        status = "pending"
    elif decided is not None:
        status = "completed"
    else:
        status = "in_progress"
    return status, decided, wins["a"], wins["b"]


def _team_name(match: Match, team_id: Optional[int]) -> str:
    for team in (match.team_a, match.team_b):
        if team is not None and team.id == team_id:
            return team.team_name
    return f"team {team_id}"


def _describe(match: Match) -> str:
    """A match's result on one line, for the audit log."""
    if match.status == "completed":
        head = f"{_team_name(match, match.winner_id)} won" if match.winner_id else "draw"
    else:
        head = match.status
    games = []
    for g in match.games:
        line = f"G{g.game_number} " + (_team_name(match, g.winner_team_id) if g.winner_team_id else "draw")
        if g.points_a is not None or g.points_b is not None:
            line += f" {'-' if g.points_a is None else g.points_a}-{'-' if g.points_b is None else g.points_b}"
        games.append(line)
    return f"{head} {match.score_a}-{match.score_b}" + (f" ({', '.join(games)})" if games else "")


def _next_match(db: Session, match: Match) -> tuple[Optional[Match], Optional[str]]:
    """The knockout match this one's winner goes to and the side it takes
    ("team_a_id" / "team_b_id"), or (None, None) after the last round."""
    nxt = db.query(Match).filter(
        Match.tournament_id == match.tournament_id,
        Match.round_number == match.round_number + 1,
        Match.match_number == (match.match_number + 1) // 2,
    ).first()
    if nxt is None:
        return None, None
    return nxt, ("team_a_id" if match.match_number % 2 == 1 else "team_b_id")


def _move_to_next_match(db: Session, t: Tournament, match: Match, winner_id: Optional[int]) -> None:
    """Knockout: put `winner_id` (None = nobody yet) in the next match's slot.

    409 when that would change a match that has started — games recorded, live,
    over, or a player's report waiting: rewriting a result used to leave the
    old winner playing on in the next round (D-6 of the 2026-10-20 review)."""
    if t.bracket_type == "round_robin":
        return
    nxt, slot = _next_match(db, match)
    if nxt is None or getattr(nxt, slot) == winner_id:
        return
    if nxt.games or nxt.status != "pending":
        raise HTTPException(409, "The next match has already started: reopen it first")
    if nxt.reported_at is not None or nxt.reported_games is not None:
        raise HTTPException(409, "The next match has a pending report: reject it first")
    setattr(nxt, slot, winner_id)


def _sync_tournament_status(db: Session, t: Tournament) -> None:
    """Where the tournament stands after a result changed, either way: a round
    robin is over when every match is; a knockout is at its first round with an
    undecided match, so a reopened semifinal takes it back from the final."""
    db.flush()
    matches = (
        db.query(Match)
        .filter(Match.tournament_id == t.id)
        .order_by(Match.round_number, Match.match_number)
        .all()
    )
    if not matches:
        return
    undecided = [m for m in matches if m.status != "completed"]
    if t.bracket_type == "round_robin":
        t.status = "round_robin" if undecided else "completed"
    else:
        t.status = undecided[0].round if undecided else "completed"


def _set_games(match: Match, rows: list[tuple]) -> None:
    """The match's games become `rows` — (winner_team_id, points_a, points_b),
    in order. Rows that stay are updated in place (their created_at kept), the
    extra ones deleted, the new ones added: never two rows with one number."""
    for number, (winner, points_a, points_b) in enumerate(rows, start=1):
        if number <= len(match.games):
            game = match.games[number - 1]
            game.winner_team_id, game.points_a, game.points_b = winner, points_a, points_b
        else:
            match.games.append(MatchGame(
                game_number=number, winner_team_id=winner, points_a=points_a, points_b=points_b,
            ))
    del match.games[len(rows):]


def _record(
    db: Session, t: Tournament, match: Match, actor: User, *,
    status: str, winner_id: Optional[int], score_a: int, score_b: int, games: Optional[list[tuple]] = None,
) -> bool:
    """Write a match's new result and what goes with it: the next match's slot
    (knockout), where the tournament stands, when the match was decided, the
    activity, and an audit row when a decided match is rewritten — XP, titles
    and the Hall of Fame follow from it (D-6). `games`: the new game rows (see
    _set_games), or None to leave them as they are (the historical route).

    Returns False, writing nothing, when the result is the one already stored:
    the second click of a double click changes nothing."""
    old_games = [(g.winner_team_id, g.points_a, g.points_b) for g in match.games]
    new_games = old_games if games is None else games
    if (match.status, match.winner_id, match.score_a, match.score_b) == (status, winner_id, score_a, score_b) \
            and old_games == new_games:
        return False

    was_completed = match.status == "completed"
    old_winner = match.winner_id
    before = _describe(match) if was_completed else None

    # First, before anything is written: it may refuse (409).
    _move_to_next_match(db, t, match, winner_id if status == "completed" else None)

    was_started = match.status in ("in_progress", "completed")
    if games is not None:
        _set_games(match, games)
    match.status, match.winner_id, match.score_a, match.score_b = status, winner_id, score_a, score_b
    if status == "completed":
        # When it was decided: XP only counts matches decided at a LAN (xp.py),
        # the kiosk's latest champion and the first_blood badge sort on it. Kept
        # on a later fix, so correcting a result after the LAN doesn't move it.
        if match.played_at is None:
            match.played_at = datetime.utcnow()
    else:
        match.played_at = None  # reopened: it will be decided again
        if status == "pending" and was_started:
            # Reopening a live/completed match refunds all prior predictions cleanly.
            db.query(MatchPrediction).filter(MatchPrediction.match_id == match.id).delete(synchronize_session=False)
    _sync_tournament_status(db, t)

    if was_completed:
        add_audit(
            db, actor.id, "match_result_changed",
            f"{t.game_name} (tournament {t.id}), match {match.id} ({match.round}): {before} -> {_describe(match)}",
        )
    if status == "completed" and (not was_completed or old_winner != winner_id):
        add_activity(db, actor.id, "match_completed", f"Match completed in {t.game_name}", "match", match.id)
    return True


def _apply_games(db: Session, t: Tournament, match: Match, games: list[MatchGameIn], actor: User) -> bool:
    """A result given game by game (PUT …/result, and a confirmed report)."""
    if match.team_a_id is None or match.team_b_id is None:
        raise HTTPException(400, "Both teams must be set before recording a result")
    status, side, wins_a, wins_b = _games_outcome(t, match, games)
    team = {"a": match.team_a_id, "b": match.team_b_id, "draw": None}
    return _record(
        db, t, match, actor,
        status=status, winner_id=team.get(side) if side else None, score_a=wins_a, score_b=wins_b,
        games=[(team[g.winner], g.points_a, g.points_b) for g in games],
    )


def _clear_report(match: Match) -> None:
    match.reported_score_a = None
    match.reported_score_b = None
    match.reported_games = None
    match.reported_by = None
    match.reported_at = None


def _user_in_match(db: Session, match: Match, user_id: int) -> bool:
    """True if the user is a member of either team in the match — the eligibility
    check for self-service score reporting."""
    team_ids = [tid for tid in (match.team_a_id, match.team_b_id) if tid is not None]
    if not team_ids:
        return False
    return (
        db.query(TeamMember)
        .filter(TeamMember.team_id.in_(team_ids), TeamMember.user_id == user_id)
        .first()
        is not None
    )


def _generate_round_robin(teams: list) -> list:
    """Return list of rounds; each round is a list of (team_a, team_b) pairs."""
    lst = list(teams)
    if len(lst) % 2 == 1:
        lst.append(None)  # bye
    n = len(lst)
    rounds = []
    for _ in range(n - 1):
        pairs = []
        for i in range(n // 2):
            a, b = lst[i], lst[n - 1 - i]
            if a is not None and b is not None:
                pairs.append((a, b))
        rounds.append(pairs)
        lst = [lst[0]] + [lst[-1]] + lst[1:-1]
    return rounds


def _tournament_options():
    return tournament_load_options()


# ── Hall of Fame ───────────────────────────────────────────────────────────────

@router.get("/hall-of-fame", response_model=list[HallOfFameEntry])
def hall_of_fame(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    completed = (
        db.query(Tournament)
        .filter(Tournament.status == "completed")
        .options(*_tournament_options())
        .all()
    )

    user_wins: dict[int, int] = {}
    user_participations: dict[int, int] = {}

    for t in completed:
        for uid in winning_user_ids(t):
            user_wins[uid] = user_wins.get(uid, 0) + 1

        for team in t.teams:
            for member in team.members:
                if member.user_id:
                    user_participations[member.user_id] = user_participations.get(member.user_id, 0) + 1

    all_ids = set(user_wins) | set(user_participations)
    users = _users_by_id(db, all_ids)  # one query, not one per member (Q-7)
    result = []
    for uid in all_ids:
        u = users.get(uid)
        if u:
            result.append(HallOfFameEntry(
                user_id=uid,
                username=u.username,
                avatar_url=u.avatar_url,
                wins=user_wins.get(uid, 0),
                participations=user_participations.get(uid, 0),
            ))

    result.sort(key=lambda x: (-x.wins, -x.participations))
    return result[:10]


# ── Game picker + per-game stats ──────────────────────────────────────────────
# Declared before the /{tid} routes: a path like /games would otherwise be
# captured by /{tid} and rejected as a non-integer id (422).

@router.get("/games", response_model=list[TournamentGameOut])
def tournament_games(
    event_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """The shared catalog for the tournament game picker, best candidates first:
    games already played in tournaments, then the ones most of the event's
    attendees own, then the ones on the event's planning, then A-Z.

    Deliberately NOT gated by the `games` feature (profile library/wishlist):
    the catalog itself is seeded by migration 0019 regardless, and tournaments
    need it either way. Ownership counts only use library data when that
    feature is on, since members only fill a library when they can see it."""
    games = db.query(Game).all()
    counts = dict(
        db.query(Tournament.game_id, func.count(Tournament.id))
        .filter(Tournament.game_id.isnot(None))
        .group_by(Tournament.game_id)
        .all()
    )

    owners: dict[int, int] = {}
    planned: set[int] = set()
    if event_id is not None:
        if is_feature_enabled(db, "games"):
            attendees = db.query(EventRSVP.user_id).filter(
                EventRSVP.event_id == event_id, EventRSVP.status == "in"
            )
            owners = dict(
                db.query(UserGameLibrary.game_id, func.count(func.distinct(UserGameLibrary.user_id)))
                .filter(UserGameLibrary.user_id.in_(attendees))
                .group_by(UserGameLibrary.game_id)
                .all()
            )
        if is_feature_enabled(db, "planning"):
            # ScheduleBlock.game is still free text: match it to the catalog by name.
            names = {
                (b.game or "").strip().lower()
                for b in db.query(ScheduleBlock).filter(ScheduleBlock.event_id == event_id).all()
            }
            planned = {g.id for g in games if g.name.strip().lower() in names}

    rows = [
        TournamentGameOut(
            id=g.id, name=g.name, genre=g.genre, default_max_players=g.default_max_players,
            is_custom=bool(g.is_custom), tournament_count=counts.get(g.id, 0),
            owner_count=owners.get(g.id, 0), planned=g.id in planned,
        )
        for g in games
    ]
    rows.sort(key=lambda r: (-r.tournament_count, -r.owner_count, not r.planned, r.name.lower()))
    return rows


def _users_by_id(db: Session, ids) -> dict[int, User]:
    ids = set(ids)
    if not ids:
        return {}
    return {u.id: u for u in db.query(User).filter(User.id.in_(ids)).all()}


def _match_count(tournaments) -> int:
    return sum(len(decided_matches(t.matches)) for t in tournaments)


@router.get("/stats/games", response_model=list[GameStatsSummary])
def game_stats_overview(
    event_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """One line per game with at least one decided match (optionally within one
    event): tournaments, decided matches, distinct linked players, the leader.
    A game whose only tournament hasn't played a match yet has nothing to show.

    Tournaments only: League of Legends games captured during LANs have their
    own tab on the Games page (router_lol.py), not a line here."""
    tournaments = linked_tournaments(db, event_id=event_id)
    by_game: dict[int, list] = {}
    for t in tournaments:
        by_game.setdefault(t.game_id, []).append(t)
    records = player_game_records(tournaments)
    games = {g.id: g for g in db.query(Game).filter(Game.id.in_(by_game)).all()} if by_game else {}
    users = _users_by_id(db, (r.user_id for r in records))

    out = []
    for game_id, ts in by_game.items():
        game = games.get(game_id)
        matches = _match_count(ts)
        if not game or matches == 0:
            continue
        lines = sorted((r for r in records if r.game_id == game_id), key=leaderboard_key)
        leader = None
        if lines and lines[0].wins > 0 and lines[0].user_id in users:
            u = users[lines[0].user_id]
            leader = GameStatsLeader(user_id=u.id, username=u.username, avatar_url=u.avatar_url, wins=lines[0].wins)
        out.append(GameStatsSummary(
            game_id=game_id, name=game.name, genre=game.genre, tournaments=len(ts),
            matches=matches, players=len(lines), leader=leader,
        ))
    out.sort(key=lambda s: (-s.matches, -s.tournaments, s.name.lower()))
    return out


@router.get("/stats/games/{game_id}", response_model=GameStatsDetail)
def game_stats_detail(
    game_id: int,
    event_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """The per-player leaderboard for one game."""
    game = db.query(Game).filter(Game.id == game_id).first()
    if not game:
        raise HTTPException(404, "Game not found")
    tournaments = [t for t in linked_tournaments(db, event_id=event_id) if t.game_id == game_id]
    lines = sorted(player_game_records(tournaments), key=leaderboard_key)
    users = _users_by_id(db, (r.user_id for r in lines))
    players = [
        PlayerGameStatsLine(
            user_id=r.user_id, username=users[r.user_id].username, avatar_url=users[r.user_id].avatar_url,
            played=r.played, wins=r.wins, losses=r.losses, draws=r.draws, win_rate=r.win_rate,
            tournaments=r.tournaments, titles=r.titles,
        )
        for r in lines if r.user_id in users
    ]
    return GameStatsDetail(
        game_id=game.id, name=game.name, genre=game.genre, tournaments=len(tournaments),
        matches=_match_count(tournaments), players=players,
    )


@router.get("/stats/unlinked", response_model=list[UnlinkedTournamentOut])
def unlinked_tournaments(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Tournaments the 0028 backfill couldn't match to a catalog game (free-text
    names like "LoL"). Invisible to per-game stats until an admin attaches them
    via PUT /{tid} with a game_id."""
    return (
        db.query(Tournament)
        .filter(Tournament.game_id.is_(None))
        .order_by(Tournament.created_at.desc())
        .all()
    )


def _game_for(db: Session, game_id: Optional[int], game_name: Optional[str], user_id: int) -> Game:
    """The catalog game a tournament should point at: the explicit pick, or the
    typed name looked up / added as a custom game."""
    if game_id is not None:
        game = db.query(Game).filter(Game.id == game_id).first()
        if not game:
            raise HTTPException(404, "Game not found")
        return game
    if not game_name or not game_name.strip():
        raise HTTPException(422, "A game is required")
    return resolve_game(db, game_name, user_id)


# ── Tournament CRUD ───────────────────────────────────────────────────────────

@router.get("/", response_model=list[TournamentOut])
def list_tournaments(
    event_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    query = db.query(Tournament).options(*_tournament_options())
    if event_id is not None:
        query = query.filter(Tournament.event_id == event_id)
    return query.all()


@router.post("/", response_model=TournamentOut, status_code=201)
def create_tournament(
    data: TournamentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_tournament_organizer and current_user.role not in ("admin", "treasurer"):
        raise HTTPException(403, "You must be a tournament organizer or admin")
    payload = data.model_dump()
    _check_format(payload["bracket_type"], payload["best_of"], payload["final_best_of"], payload["allow_draws"])
    game = _game_for(db, payload.pop("game_id"), payload.pop("game_name"), current_user.id)
    t = Tournament(**payload, game_id=game.id, game_name=game.name, organizer_id=current_user.id)
    db.add(t)
    db.commit()
    db.refresh(t)
    add_activity(db, current_user.id, "tournament_created", f"Created tournament: {t.game_name}", "tournament", t.id)
    db.commit()
    return t


@router.get("/{tid}", response_model=TournamentOut)
def get_tournament(tid: int, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    t = db.query(Tournament).options(*_tournament_options()).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    return t


@router.put("/{tid}", response_model=TournamentOut)
def update_tournament(
    tid: int,
    data: TournamentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t = db.query(Tournament).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    if t.organizer_id != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Forbidden")
    fields = data.model_dump(exclude_unset=True)
    for locked in ("bracket_type", "max_team_size", "best_of", "allow_draws"):
        if locked in fields and fields[locked] is None:
            del fields[locked]
    if ("bracket_type" in fields or "max_team_size" in fields) and t.status != "pending":
        raise HTTPException(409, "Format and team size are locked once the brackets are generated")
    # The best-of settings too: each match got its own copy at generation. Only
    # a real change is refused, so a form sending them back unchanged still saves.
    if t.status != "pending" and any(
        k in fields and fields[k] != getattr(t, k) for k in ("best_of", "final_best_of", "allow_draws")
    ):
        raise HTTPException(409, "Best-of and draws are locked once the brackets are generated")
    bracket_type = fields.get("bracket_type", t.bracket_type)
    best_of = fields.get("best_of", t.best_of)
    # A stored option the request doesn't mention and the new format can't
    # have (switching to round robin with a final's best-of set, to best-of-3
    # with draws allowed) is dropped rather than refused: the form hid it. Sent
    # explicitly, the same combination is a 422.
    if "final_best_of" not in fields and t.final_best_of is not None and bracket_type == "round_robin":
        fields["final_best_of"] = None
    if "allow_draws" not in fields and t.allow_draws and (bracket_type != "round_robin" or best_of != 1):
        fields["allow_draws"] = False
    _check_format(
        bracket_type, best_of,
        fields["final_best_of"] if "final_best_of" in fields else t.final_best_of,
        fields.get("allow_draws", t.allow_draws),
    )
    game_id = fields.pop("game_id", None)
    game_name = fields.pop("game_name", None)
    if game_id is not None or (game_name and game_name.strip()):
        game = _game_for(db, game_id, game_name, current_user.id)
        t.game_id = game.id
        t.game_name = game.name
    for field, value in fields.items():
        setattr(t, field, value)
    db.commit()
    db.refresh(t)
    return t


@router.delete("/{tid}")
def delete_tournament(
    tid: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t = db.query(Tournament).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    if t.organizer_id != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Forbidden")
    add_audit(db, current_user.id, "tournament_deleted", f"Tournament: {t.game_name}")
    # Teams and matches go by cascade, each match's games with it (Match.games),
    # before the teams those games point at (MatchGame.winner_team).
    db.delete(t)
    db.commit()
    invalidate_ledger()  # its matches and title counted in the XP ledger
    return {"ok": True}


# ── Standings (round-robin) ───────────────────────────────────────────────────

@router.get("/{tid}/standings", response_model=list[RoundRobinStanding])
def get_standings(tid: int, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    t = db.query(Tournament).options(*stats_load_options()).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    if t.bracket_type != "round_robin":
        raise HTTPException(400, "Standings only available for round-robin tournaments")

    return [
        RoundRobinStanding(
            team_id=r.team_id,
            team_name=r.team_name,
            color=r.color,
            seed=r.seed,
            wins=r.wins,
            losses=r.losses,
            draws=r.draws,
            points=r.points,
            played=r.played,
            games_won=r.games_won,
            games_lost=r.games_lost,
        )
        for r in team_records(t)
    ]


# ── Teams ─────────────────────────────────────────────────────────────────────

def _editable_teams_tournament(db: Session, tid: int, user: User) -> Tournament:
    """The tournament whose teams `user` is about to change, or the reason they can't.

    Same rule as update_tournament/generate_brackets: its organizer or an admin —
    these four routes used to check only that the caller was signed in, so any
    member could rename, empty or delete any team. And only while the tournament is
    still `pending`: once brackets exist, matches point at teams by id, and deleting
    one nulls it out of finished matches, rewriting the bracket, the Hall of Fame
    and per-game stats after the fact. Tournaments.tsx already hides these buttons
    outside that window; this makes the API agree.
    """
    t = db.query(Tournament).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    if t.organizer_id != user.id and user.role != "admin":
        raise HTTPException(403, "Only the tournament's organizer or an admin can change its teams")
    if t.status != "pending":
        raise HTTPException(409, "Teams are locked once the brackets are generated")
    return t


def _one_team_per_player(db: Session, tid: int, members, team_id: Optional[int] = None) -> None:
    """A member account plays for one team of a tournament, never two (it would
    win whichever side wins). Guests (no account) are free-text names: no check."""
    ids = [m.user_id for m in members if m.user_id is not None]
    if len(ids) != len(set(ids)):
        raise HTTPException(400, "A player can only be on one team")
    if not ids:
        return
    q = (
        db.query(TeamMember.id)
        .join(Team, Team.id == TeamMember.team_id)
        .filter(Team.tournament_id == tid, TeamMember.user_id.in_(ids))
    )
    if team_id is not None:
        q = q.filter(Team.id != team_id)
    if q.first():
        raise HTTPException(400, "A player can only be on one team")


def _require_known_members(db: Session, members) -> None:
    """Every linked account named in a team exists, is active and not deleted:
    a made-up user_id credited XP, Hall of Fame and stats to nobody, and a
    member can't be entered without an account that will see it (D-2 of the
    2026-10-20 review). Guests without an account stay free-text names."""
    ids = {m.user_id for m in members if m.user_id is not None}
    if not ids:
        return
    known = {
        uid for (uid,) in db.query(User.id).filter(
            User.id.in_(ids), User.is_active == True, User.deleted_at.is_(None),  # noqa: E712
        ).all()
    }
    if ids - known:
        raise HTTPException(400, "Unknown or inactive member on this team")


@router.post("/{tid}/teams", response_model=TeamOut, status_code=201)
def add_team(
    tid: int,
    data: TeamCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _editable_teams_tournament(db, tid, current_user)
    _one_team_per_player(db, tid, data.members)
    _require_known_members(db, data.members)

    team = Team(tournament_id=tid, team_name=data.team_name, color=data.color, seed=data.seed)
    db.add(team)
    db.flush()

    for m in data.members:
        db.add(TeamMember(team_id=team.id, **m.model_dump()))

    db.commit()
    db.refresh(team)
    return team


@router.put("/{tid}/teams", response_model=list[TeamOut])
def replace_teams(
    tid: int,
    data: TeamsReplace,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The random team draw: every team replaced in one transaction, so a redraw
    never leaves the tournament half old, half new. Same rule as the routes below:
    organizer or admin, and only while the tournament is pending. Serialized: the
    quick tournament's "draw again" clicked twice ran two replacements at once,
    and both sets of teams stayed."""
    _lock(db)
    _editable_teams_tournament(db, tid, current_user)
    picked = [m.user_id for spec in data.teams for m in spec.members if m.user_id is not None]
    if len(picked) != len(set(picked)):
        raise HTTPException(400, "A player can only be on one team")
    _require_known_members(db, [m for spec in data.teams for m in spec.members])

    # A pending tournament has no matches, unless its status was set back by
    # hand: they point at these teams, and generating the brackets would
    # replace them anyway.
    _delete_matches(db, tid)
    for team in db.query(Team).filter(Team.tournament_id == tid).all():
        db.delete(team)
    db.flush()

    created = []
    for spec in data.teams:
        team = Team(tournament_id=tid, team_name=spec.team_name, color=spec.color, seed=spec.seed)
        db.add(team)
        db.flush()
        for m in spec.members:
            db.add(TeamMember(team_id=team.id, **m.model_dump()))
        created.append(team)

    db.commit()
    for team in created:
        db.refresh(team)
    return created


@router.put("/{tid}/teams/{team_id}", response_model=TeamOut)
def update_team(
    tid: int,
    team_id: int,
    data: TeamCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _editable_teams_tournament(db, tid, current_user)
    team = db.query(Team).filter(Team.id == team_id, Team.tournament_id == tid).first()
    if not team:
        raise HTTPException(404, "Team not found")
    _one_team_per_player(db, tid, data.members, team_id=team.id)
    _require_known_members(db, data.members)

    team.team_name = data.team_name
    if data.color is not None:
        team.color = data.color
    if data.seed is not None:
        team.seed = data.seed

    for member in team.members:
        db.delete(member)
    db.flush()

    for m in data.members:
        db.add(TeamMember(team_id=team.id, **m.model_dump()))

    db.commit()
    db.refresh(team)
    return team


@router.patch("/{tid}/teams/{team_id}/seed", response_model=TeamOut)
def set_team_seed(
    tid: int,
    team_id: int,
    seed: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _editable_teams_tournament(db, tid, current_user)
    team = db.query(Team).filter(Team.id == team_id, Team.tournament_id == tid).first()
    if not team:
        raise HTTPException(404, "Team not found")
    team.seed = seed
    db.commit()
    db.refresh(team)
    return team


@router.delete("/{tid}/teams/{team_id}")
def delete_team(
    tid: int,
    team_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _editable_teams_tournament(db, tid, current_user)
    team = db.query(Team).filter(Team.id == team_id, Team.tournament_id == tid).first()
    if not team:
        raise HTTPException(404, "Team not found")
    _delete_matches(db, tid)  # leftovers of a status set back by hand, see replace_teams
    db.delete(team)
    db.commit()
    return {"ok": True}


# ── Brackets ──────────────────────────────────────────────────────────────────

@router.post("/{tid}/generate-brackets")
def generate_brackets(
    tid: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Serialized: two clicks both found the tournament pending and each
    # generated a full set of matches.
    _lock(db)
    t = db.query(Tournament).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    if t.organizer_id != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Forbidden")
    # Same lock as the teams (1.3.2) and the format: once brackets exist the
    # tournament has left `pending`, and regenerating would wipe every match,
    # score and played_at — the XP, badges and Hall of Fame with them (Q-6 of
    # the 2026-10-20 review). The UI hides the button; the API refused nothing.
    if t.status != "pending":
        raise HTTPException(409, "Brackets can only be generated while the tournament is pending")

    teams = db.query(Team).filter(Team.tournament_id == tid).all()
    if len(teams) < 2:
        raise HTTPException(400, "Need at least 2 teams to generate brackets")

    _delete_matches(db, tid)
    db.flush()

    # Each match keeps its own best-of: a setting changed later (only possible
    # once reset to pending) can't rewrite a match already played.
    if t.bracket_type == "round_robin":
        seeded = sorted(teams, key=lambda x: (x.seed is None, x.seed or 0))
        rr_rounds = _generate_round_robin(seeded)

        for rn, pairs in enumerate(rr_rounds, start=1):
            for mn, (ta, tb) in enumerate(pairs, start=1):
                db.add(Match(
                    tournament_id=tid,
                    round=f"round_{rn}",
                    round_number=rn,
                    match_number=mn,
                    team_a_id=ta.id,
                    team_b_id=tb.id,
                    status="pending",
                    best_of=t.best_of,
                ))

        t.status = "round_robin"
        db.commit()
        return {"ok": True, "type": "round_robin", "rounds": len(rr_rounds), "teams": len(teams)}

    # Single elimination
    rounds = _bracket_rounds(len(teams))
    bracket_size = 2 ** math.ceil(math.log2(len(teams)))

    seeded = sorted(teams, key=lambda x: (x.seed is None, x.seed or 0))
    if all(t.seed is None for t in teams):
        random.shuffle(seeded)
    # One bye per first-round match at most, each given to a top seed (or the
    # first drawn); the other teams pair up in order, as before. Padding the
    # list with byes at the end used to put two of them in one match — with 5
    # or 6 teams a first-round match had no team at all and stayed pending for
    # ever — and a bye's team never reached the second round (3 teams: the
    # final never got its second team).
    byes = bracket_size - len(seeded)
    slots = [s for team in seeded[:byes] for s in (team, None)] + seeded[byes:]

    first_round = rounds[0]
    match_count = bracket_size // 2

    def best_of_for(round_number: int) -> int:
        """The final (last round) is played in its own best-of when it has one."""
        if round_number == len(rounds) and t.final_best_of is not None:
            return t.final_best_of
        return t.best_of

    for i in range(match_count):
        ta = slots[i * 2]
        tb = slots[i * 2 + 1]
        winner_id = None
        status = "pending"
        if ta is None and tb is not None:
            winner_id, status, ta, tb = tb.id, "completed", tb, None
        elif tb is None and ta is not None:
            winner_id, status = ta.id, "completed"

        db.add(Match(
            tournament_id=tid,
            round=first_round,
            round_number=1,
            match_number=i + 1,
            team_a_id=ta.id if ta else None,
            team_b_id=tb.id if tb else None,
            winner_id=winner_id,
            status=status,
            best_of=best_of_for(1),
        ))

    prev = match_count
    for rn, rname in enumerate(rounds[1:], start=2):
        this = prev // 2
        for i in range(this):
            db.add(Match(
                tournament_id=tid, round=rname, round_number=rn, match_number=i + 1, status="pending",
                best_of=best_of_for(rn),
            ))
        prev = this

    # A bye's team goes straight to its second-round match, as a played match's
    # winner would.
    db.flush()
    for bye in db.query(Match).filter(
        Match.tournament_id == tid, Match.round_number == 1, Match.status == "completed",
    ).all():
        _move_to_next_match(db, t, bye, bye.winner_id)

    t.status = first_round
    db.commit()
    return {"ok": True, "type": "single_elimination", "rounds": rounds, "teams": len(teams)}


@router.post("/{tid}/reset-brackets")
def reset_brackets(
    tid: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Back to `pending`, every match deleted — what lets the quick tournament
    draw the teams again. Only while nothing has been played: no match with a
    game, a winner or a result, byes aside (a match with a single team, decided
    at generation). Organizer or admin."""
    _lock(db)
    t = db.query(Tournament).filter(Tournament.id == tid).first()
    if not t:
        raise HTTPException(404, "Tournament not found")
    _require_staff(t, current_user)
    matches = db.query(Match).filter(Match.tournament_id == tid).all()
    played = [
        m for m in matches
        if m.team_a_id is not None and m.team_b_id is not None
        and (m.games or m.winner_id is not None or m.status == "completed")
    ]
    if played:
        raise HTTPException(409, "A match has already been played: the brackets can't be reset")
    _delete_matches(db, tid)
    t.status = "pending"
    db.commit()
    return {"ok": True}


# ── Matches ───────────────────────────────────────────────────────────────────

@router.put("/{tid}/matches/{match_id}/result", response_model=MatchOut)
def record_match_result(
    tid: int,
    match_id: int,
    data: MatchResultIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """How a result is recorded (1.6.0): who won each game, in order, with an
    optional free score per game (kills, goals) that decides nothing. A side
    reaching best_of // 2 + 1 games wins the match; fewer games leave it in
    progress; an empty list reopens it. The score becomes the games won — it
    used to be typed in, and a LoL match went to the side with fewer kills.

    Organizer or admin. A pending report is cleared: this is the result."""
    _lock(db)
    match, t = _match_or_404(db, tid, match_id)
    _require_staff(t, current_user)
    _apply_games(db, t, match, data.games, current_user)
    _clear_report(match)
    db.commit()
    invalidate_ledger()  # who won changes XP; reopening a match doesn't write an activity
    db.refresh(match)
    return match


@router.put("/{tid}/matches/{match_id}", response_model=MatchOut)
def update_match(
    tid: int,
    match_id: int,
    data: MatchUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The historical route: a status, scores and a winner set directly. Kept for
    the matches decided before 1.6.0 and for marking a match live; the web app
    records results through PUT …/result. Bounded since D-6 of the 2026-10-20
    review: the winner is one of the match's teams (400), a match recorded
    game by game or played in more than one game isn't decided here (409), and
    a rewritten result moves the next match's slot, or is refused, and is
    audited, like through /result."""
    _lock(db)
    match, t = _match_or_404(db, tid, match_id)
    _require_staff(t, current_user)

    fields = {k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None or k == "winner_id"}
    winner_id = fields.get("winner_id")
    if winner_id is not None and winner_id not in (match.team_a_id, match.team_b_id):
        raise HTTPException(400, "The winner must be one of the two teams of this match")
    if not fields:
        return match
    if match.games:
        raise HTTPException(409, "This match is recorded game by game: use PUT …/result")
    status = fields.get("status", match.status)
    if status == "completed" and match.best_of > 1:
        raise HTTPException(409, f"A best-of-{match.best_of} match is recorded game by game: use PUT …/result")

    score_a = fields.get("score_a", match.score_a)
    score_b = fields.get("score_b", match.score_b)
    winner_id = fields["winner_id"] if "winner_id" in fields else match.winner_id
    if status != "completed":
        winner_id = None  # only a decided match has a winner
    elif t.bracket_type == "round_robin":
        # The rule these matches were always decided by: the score.
        winner_id = match.team_a_id if score_a > score_b else match.team_b_id if score_b > score_a else None
    _record(db, t, match, current_user, status=status, winner_id=winner_id, score_a=score_a, score_b=score_b)
    db.commit()
    invalidate_ledger()
    db.refresh(match)
    return match


@router.post("/{tid}/matches/{match_id}/report", response_model=MatchOut)
def report_match_score(
    tid: int,
    match_id: int,
    data: MatchResultIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A participant declares the result from their own device, game by game,
    in the shape PUT …/result takes and checked the same way. Only the
    reported_* fields are written — the live score, winner and bracket are
    untouched until an organizer confirms it."""
    _lock(db)
    match, t = _match_or_404(db, tid, match_id)
    if match.status == "completed":
        raise HTTPException(400, "This match is already completed")
    if match.team_a_id is None or match.team_b_id is None:
        raise HTTPException(400, "Both teams must be set before reporting a score")
    is_staff = t.organizer_id == current_user.id or current_user.role == "admin"
    if not is_staff and not _user_in_match(db, match, current_user.id):
        raise HTTPException(403, "Only a player in this match can report its score")
    if not data.games:
        raise HTTPException(422, "A report needs at least one game")
    _status, _side, wins_a, wins_b = _games_outcome(t, match, data.games)

    match.reported_games = json.dumps([g.model_dump() for g in data.games])
    match.reported_score_a = wins_a
    match.reported_score_b = wins_b
    match.reported_by = current_user.id
    match.reported_at = datetime.utcnow()
    add_activity(
        db, current_user.id, "score_reported",
        f"Reported a score in {t.game_name}", "match", match.id
    )
    db.commit()
    db.refresh(match)
    return match


@router.post("/{tid}/matches/{match_id}/confirm", response_model=MatchOut)
def confirm_match_score(
    tid: int,
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Organizer/admin accepts a reported result: applied exactly as PUT
    …/result would apply it, then the report is cleared. The winner is the one
    declared game by game, never deduced from a score any more."""
    _lock(db)
    match, t = _match_or_404(db, tid, match_id)
    _require_staff(t, current_user)
    if match.reported_games is None:
        raise HTTPException(400, "No reported score to confirm")
    try:
        games = [MatchGameIn.model_validate(g) for g in json.loads(match.reported_games)]
    except (ValueError, TypeError):
        raise HTTPException(400, "This report can't be read: reject it and report again")
    _apply_games(db, t, match, games, current_user)
    _clear_report(match)
    db.commit()
    invalidate_ledger()
    db.refresh(match)
    return match


@router.delete("/{tid}/matches/{match_id}/report", response_model=MatchOut)
def reject_match_report(
    tid: int,
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Clear a pending reported score. Allowed to the organizer/admin or the
    player who submitted it."""
    match, t = _match_or_404(db, tid, match_id)
    is_staff = t.organizer_id == current_user.id or current_user.role == "admin"
    if not is_staff and match.reported_by != current_user.id:
        raise HTTPException(403, "Forbidden")

    _clear_report(match)
    db.commit()
    db.refresh(match)
    return match
