"""Chess against the computer (bot_games.py, router_duel_bot.py; 1.6.0 lot E.6).

The bot plays in the browser; the server keeps the games and the member's Elo.
Covered: the Elo arithmetic (K, the no-gain gap, the floor), the replay that
checks every move and the end it is told, a started game that counts, the
double clicks raced, the history kept to 50, the crew's leaderboard, a deleted
member's rows, and — decided 2026-12-04 — that nothing but the Elo moves: no
duel record, no duel leaderboard, no XP, no line in the crew's feed.
"""
from datetime import datetime, timedelta

import pytest

import bot_games
import database
import models
import xp
from conftest import auth_header, login, make_user, run_concurrently

SCHOLARS_MATE = ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"]  # White mates
FOOLS_MATE = ["f2f3", "e7e5", "g2g4", "d8h4"]  # Black mates
# The start position a third time after eight knight moves.
KNIGHTS_DANCE = ["g1f3", "g8f6", "f3g1", "f6g8"] * 2


def _set(client, admin, key, value):
    client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(admin)).raise_for_status()


@pytest.fixture
def crew(client):
    make_user("founder", role="admin")
    out = {"admin": login(client, "founder")}
    for name in ("alice", "bob", "carol"):
        out[f"{name}_id"] = make_user(name)
        out[name] = login(client, name)
    _set(client, out["admin"], "minigames_enabled", "true")
    _set(client, out["admin"], "duels_enabled", "true")
    return out


def _me(client, token):
    resp = client.get("/api/duels/bot/me", headers=auth_header(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


def _start(client, token, bot_elo=600):
    return client.post("/api/duels/bot/start", json={"bot_elo": bot_elo}, headers=auth_header(token))


def _finish(client, token, game_id, moves, end):
    return client.post(
        f"/api/duels/bot/{game_id}/finish", json={"moves": moves, "end": end}, headers=auth_header(token),
    )


def _play(client, token, moves, end, bot_elo=600):
    started = _start(client, token, bot_elo)
    assert started.status_code == 201, started.text
    done = _finish(client, token, started.json()["game"]["id"], moves, end)
    assert done.status_code == 200, done.text
    return done.json()


def _mate_for(client, token):
    """The quick mate for the colour the member plays next."""
    return SCHOLARS_MATE if _me(client, token)["next_color"] == "white" else FOOLS_MATE


# ── The Elo ──────────────────────────────────────────────────────────────────

def test_the_elo_arithmetic():
    # The plan's example: 600 beats the 600 bot, then 620 against the 700 bot.
    assert bot_games.change(600, 0, 600, "win") == 20
    assert bot_games.change(620, 1, 700, "win") == 25  # +24.5, rounded half up
    assert bot_games.change(620, 1, 700, "loss") == -15  # -15.5, rounded half up
    assert bot_games.change(600, 0, 600, "draw") == 0
    # K = 40 for the first ten games, then 20.
    assert bot_games.change(600, 9, 600, "win") == 20
    assert bot_games.change(600, 10, 600, "win") == 10
    # Farming a bot far below pays nothing; losing to it still costs.
    assert bot_games.change(1200, 30, 700, "win") == 0  # 500 under
    assert bot_games.change(1000, 30, 600, "win") == 2  # 400 under: still counts
    assert bot_games.change(1200, 30, 700, "loss") == -19
    # Never under the floor: 105 - 6 would be 99.
    assert bot_games.change(105, 0, 400, "loss") == -5
    assert bot_games.change(100, 30, 400, "loss") == 0


def test_off_by_default_like_the_duels(client):
    make_user("alice")
    token = login(client, "alice")
    assert client.get("/api/duels/bot/me", headers=auth_header(token)).status_code == 404
    assert _start(client, token).status_code == 404


def test_a_new_member_starts_at_600_with_the_ladder_priced(client, crew):
    me = _me(client, crew["alice"])
    assert (me["rating"], me["provisional"], me["best_win"]) == (600, True, None)
    assert (me["open_game"], me["last_game"], me["next_color"], me["start"]) == (None, None, "white", 600)
    levels = {line["bot_elo"]: line for line in me["levels"]}
    assert sorted(levels) == list(range(400, 1700, 100))
    assert levels[600] == {"bot_elo": 600, "win": 20, "draw": 0, "loss": -20}
    assert levels[700]["win"] > levels[600]["win"] and levels[700]["loss"] > levels[600]["loss"]


# ── A game ───────────────────────────────────────────────────────────────────

def test_a_win_by_checkmate_moves_the_elo_and_the_best_win(client, crew):
    started = _start(client, crew["alice"])
    assert started.status_code == 201, started.text
    game = started.json()["game"]
    assert (game["color"], game["status"], game["bot_elo"]) == ("white", "playing", 600)
    assert _me(client, crew["alice"])["open_game"]["id"] == game["id"]

    done = _finish(client, crew["alice"], game["id"], SCHOLARS_MATE, "checkmate").json()
    assert (done["game"]["result"], done["game"]["end_reason"], done["game"]["plies"]) == ("win", "checkmate", 7)
    assert (done["game"]["rating_before"], done["game"]["rating_after"]) == (600, 620)
    assert (done["rating"], done["best_win"], done["provisional"]) == (620, 600, True)
    with database.SessionLocal() as s:
        assert s.get(models.BotGame, game["id"]).moves == " ".join(SCHOLARS_MATE)

    me = _me(client, crew["alice"])
    assert me["open_game"] is None and me["last_game"]["id"] == game["id"]
    assert me["next_color"] == "black"  # colours alternate


def test_colours_alternate_and_a_mate_given_as_black_is_a_win(client, crew):
    _play(client, crew["alice"], ["e2e4"], "resignation")  # White, lost
    game = _start(client, crew["alice"]).json()["game"]
    assert game["color"] == "black"
    done = _finish(client, crew["alice"], game["id"], FOOLS_MATE, "checkmate").json()
    assert done["game"]["result"] == "win"


def test_being_mated_is_a_loss_and_resigning_too(client, crew):
    mated = _play(client, crew["alice"], FOOLS_MATE, "checkmate")  # White, mated
    assert (mated["game"]["result"], mated["rating"]) == ("loss", 580)
    resigned = _play(client, crew["alice"], ["e2e4", "e7e5"], "resignation")
    assert (resigned["game"]["result"], resigned["game"]["end_reason"]) == ("loss", "resignation")
    assert resigned["rating"] < 580


def test_a_draw_on_the_board_is_a_draw(client, crew):
    done = _play(client, crew["alice"], KNIGHTS_DANCE, "repetition")
    assert (done["game"]["result"], done["game"]["end_reason"], done["rating"]) == ("draw", "repetition", 600)


def test_the_server_replays_the_game_and_checks_the_end(client, crew):
    game_id = _start(client, crew["alice"]).json()["game"]["id"]
    # An illegal move, a move after the mate, an end that isn't on the board.
    assert _finish(client, crew["alice"], game_id, ["e2e5"], "resignation").status_code == 400
    assert _finish(client, crew["alice"], game_id, SCHOLARS_MATE + ["a7a6"], "checkmate").status_code == 400
    assert _finish(client, crew["alice"], game_id, ["e2e4", "e7e5"], "checkmate").status_code == 409
    assert _finish(client, crew["alice"], game_id, SCHOLARS_MATE, "stalemate").status_code == 409
    assert _finish(client, crew["alice"], game_id, ["e2e4"], "abandoned").status_code == 422
    assert _finish(client, crew["alice"], game_id, ["not-a-move"], "resignation").status_code == 422
    # None of that touched the game or the Elo.
    me = _me(client, crew["alice"])
    assert me["open_game"]["id"] == game_id and me["rating"] == 600
    # Resigning a game that is already over: the board's end stands.
    done = _finish(client, crew["alice"], game_id, SCHOLARS_MATE, "resignation").json()
    assert (done["game"]["result"], done["game"]["end_reason"]) == ("win", "checkmate")


def test_a_member_can_only_finish_their_own_game(client, crew):
    game_id = _start(client, crew["alice"]).json()["game"]["id"]
    assert _finish(client, crew["bob"], game_id, SCHOLARS_MATE, "checkmate").status_code == 404
    assert _finish(client, crew["alice"], 999, SCHOLARS_MATE, "checkmate").status_code == 404


def test_only_ladder_bots(client, crew):
    assert _start(client, crew["alice"], 650).status_code == 400
    assert _start(client, crew["alice"], 300).status_code == 422
    assert _start(client, crew["alice"], 1700).status_code == 422


# ── A started game counts ────────────────────────────────────────────────────

def test_starting_another_game_counts_the_open_one_lost(client, crew):
    first = _start(client, crew["alice"], 600).json()["game"]
    second = _start(client, crew["alice"], 700).json()
    assert second["abandoned"]["id"] == first["id"]
    assert (second["abandoned"]["result"], second["abandoned"]["end_reason"]) == ("loss", "abandoned")
    assert second["rating"] == 580
    assert second["game"]["color"] == "black"
    # Its moves were never sent: too late now.
    late = _finish(client, crew["alice"], first["id"], SCHOLARS_MATE, "checkmate").json()
    assert late["game"]["result"] == "loss" and late["rating"] == 580


def test_the_same_start_twice_is_the_same_game(client, crew):
    first = _start(client, crew["alice"], 600).json()
    again = _start(client, crew["alice"], 600).json()
    assert again["game"]["id"] == first["game"]["id"] and again["abandoned"] is None
    # Raced (a double click): one game, nothing abandoned.
    codes = run_concurrently(*[lambda: _start(client, crew["bob"], 800).status_code] * 2)
    assert codes == [201, 201]
    with database.SessionLocal() as s:
        games = s.query(models.BotGame).filter(models.BotGame.user_id == crew["bob_id"]).all()
        assert [(g.status, g.end_reason) for g in games] == [("playing", None)]
    # Later on, the same start is a new game and the open one is lost.
    with database.SessionLocal() as s:
        game = s.get(models.BotGame, first["game"]["id"])
        game.started_at -= bot_games.DOUBLE_START + timedelta(seconds=1)
        s.commit()
    assert _start(client, crew["alice"], 600).json()["abandoned"]["id"] == first["game"]["id"]


def test_a_double_finish_counts_once(client, crew):
    game_id = _start(client, crew["alice"]).json()["game"]["id"]
    codes = run_concurrently(
        *[lambda: _finish(client, crew["alice"], game_id, SCHOLARS_MATE, "checkmate").status_code] * 2
    )
    assert codes == [200, 200]
    with database.SessionLocal() as s:
        row = s.get(models.BotRating, crew["alice_id"])
        assert (row.rating, row.games) == (620, 1)


# ── Kept, shown, deleted ─────────────────────────────────────────────────────

def test_the_history_keeps_the_last_50_games(client, crew):
    now = datetime.utcnow()
    with database.SessionLocal() as s:
        for i in range(bot_games.HISTORY_KEEP + 3):
            s.add(models.BotGame(
                user_id=crew["alice_id"], bot_elo=600, color="white", status="finished", result="loss",
                end_reason="resignation", started_at=now - timedelta(hours=100 - i),
                finished_at=now - timedelta(hours=100 - i),
            ))
        s.commit()
    _start(client, crew["alice"])
    with database.SessionLocal() as s:
        finished = s.query(models.BotGame).filter(models.BotGame.status == "finished").count()
        playing = s.query(models.BotGame).filter(models.BotGame.status == "playing").count()
    assert (finished, playing) == (bot_games.HISTORY_KEEP, 1)


def test_the_crews_leaderboard_and_the_player_page(client, crew):
    _play(client, crew["alice"], SCHOLARS_MATE, "checkmate")  # 620
    _play(client, crew["bob"], FOOLS_MATE, "checkmate")  # mated as White: 580
    _start(client, crew["carol"])  # a game started, none finished: not listed
    board = client.get("/api/duels/bot/leaderboard", headers=auth_header(crew["carol"])).json()
    assert [(line["user"]["username"], line["rating"], line["best_win"]) for line in board] == [
        ("alice", 620, 600), ("bob", 580, None),
    ]
    record = client.get(f"/api/duels/record/{crew['alice_id']}", headers=auth_header(crew["bob"])).json()
    assert record["bot"] == {"rating": 620, "provisional": True, "best_win": 600}
    carol = client.get(f"/api/duels/record/{crew['carol_id']}", headers=auth_header(crew["bob"])).json()
    assert carol["bot"] is None

    # A deactivated member leaves the leaderboard; a deleted one takes their rows.
    client.put(f"/api/users/{crew['bob_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    board = client.get("/api/duels/bot/leaderboard", headers=auth_header(crew["carol"])).json()
    assert [line["user"]["username"] for line in board] == ["alice"]
    client.delete(f"/api/users/{crew['alice_id']}", headers=auth_header(crew["admin"])).raise_for_status()
    with database.SessionLocal() as s:
        assert s.query(models.BotGame).filter(models.BotGame.user_id == crew["alice_id"]).count() == 0
        assert s.get(models.BotRating, crew["alice_id"]) is None


def test_only_the_elo_moves(client, crew, db):
    """Decided 2026-12-04, against farming: a game against the bot counts in no
    record, no leaderboard and no XP, and writes nothing in the crew's feed."""
    feed_before = db.query(models.ActivityLog).count()
    xp_before = xp.user_xp(db, crew["alice_id"]).total
    for _ in range(3):
        _play(client, crew["alice"], _mate_for(client, crew["alice"]), "checkmate")
    assert _me(client, crew["alice"])["rating"] > 600

    overview = client.get("/api/duels/", headers=auth_header(crew["alice"])).json()
    assert overview["record"] == {"wins": 0, "draws": 0, "losses": 0}
    assert client.get("/api/duels/leaderboard", headers=auth_header(crew["alice"])).json() == []
    record = client.get(f"/api/duels/record/{crew['alice_id']}", headers=auth_header(crew["bob"])).json()
    assert (record["wins"], record["draws"], record["losses"]) == (0, 0, 0)
    db.expire_all()
    xp.invalidate_ledger()
    assert xp.user_xp(db, crew["alice_id"]).total == xp_before
    assert db.query(models.ActivityLog).count() == feed_before
    assert db.query(models.DuelMove).count() == 0  # the daily booster reads duel moves
