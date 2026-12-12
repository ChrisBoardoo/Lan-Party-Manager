"""Best-of matches and the explicit winner (1.6.0; md/2.features/tournois_bo3_vainqueur.md § 6).

At the October 2026 LAN a LoL match went to the side with 10 kills against 11:
the score typed in was the kills, and the score decided. A result is now
recorded game by game (PUT …/result): who won each game, with an optional
free score per game, and the match score is the games won. Pinned here:
- a best-of-N match is decided when a side reaches N // 2 + 1 games, never
  by a score; a game after that is a 422, fewer games leave it in progress,
  an empty list reopens it;
- a draw only in a round robin played best-of-1 with draws allowed;
- the final gets its own best-of, every match keeps the one it was generated
  with, and the settings lock with the brackets;
- D-6 of the 2026-10-20 review: a rewritten result moves the next match's
  slot, or is refused when that match has started, and is audited; the
  historical PUT …/matches/{id} is bounded;
- reset-brackets while nothing has been played (byes aside);
- the standings count games and break ties on them; a tournament without
  games keeps its order;
- two identical results at once advance the bracket once.
"""
import threading
from datetime import date, timedelta

import pytest

import database
import models
import router_tournaments
import xp
from conftest import auth_header, login, make_user, run_concurrently


@pytest.fixture
def h(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def _tournament(client, h, n_teams=2, bracket="single_elimination", **options):
    """A tournament of `n_teams` one-player teams T1…Tn, seeded in that order
    (so a knockout pairs T1-T2, T3-T4…), each player a linked account."""
    resp = client.post(
        "/api/tournaments/",
        json={"game_name": "League of Legends", "bracket_type": bracket, "max_team_size": 1, **options},
        headers=h,
    )
    assert resp.status_code == 201, resp.text
    tid = resp.json()["id"]
    for i in range(1, n_teams + 1):
        uid = make_user(f"t{tid}p{i}")
        client.post(
            f"/api/tournaments/{tid}/teams",
            json={"team_name": f"T{i}", "seed": i, "members": [{"player_name": f"p{i}", "user_id": uid}]},
            headers=h,
        ).raise_for_status()
    return tid


def _get(client, h, tid):
    return client.get(f"/api/tournaments/{tid}", headers=h).json()


def _matches(client, h, tid):
    return sorted(_get(client, h, tid)["matches"], key=lambda m: (m["round_number"], m["match_number"]))


def _generate(client, h, tid):
    client.post(f"/api/tournaments/{tid}/generate-brackets", headers=h).raise_for_status()
    return _matches(client, h, tid)


def _team_ids(client, h, tid):
    return {t["team_name"]: t["id"] for t in _get(client, h, tid)["teams"]}


def _games(*winners, points=None):
    return {"games": [
        {"winner": w, **({"points_a": points[i][0], "points_b": points[i][1]} if points else {})}
        for i, w in enumerate(winners)
    ]}


def _result(client, h, tid, mid, *winners, points=None):
    return client.put(f"/api/tournaments/{tid}/matches/{mid}/result", json=_games(*winners, points=points), headers=h)


def _rows(model, **where):
    s = database.SessionLocal()
    try:
        q = s.query(model)
        for k, v in where.items():
            q = q.filter(getattr(model, k) == v)
        return q.all()
    finally:
        s.close()


def _match_row(mid):
    s = database.SessionLocal()
    try:
        return s.get(models.Match, mid)
    finally:
        s.close()


# ── Deciding a match ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("best_of, winners, decided_at", [
    (1, ["b"], 1),
    (3, ["a", "b", "a"], 3),
    (3, ["b", "b"], 2),
    (5, ["a", "a", "a"], 3),
    (5, ["a", "b", "a", "b", "b"], 5),
])
def test_a_match_is_decided_by_games_at_the_right_game(client, h, best_of, winners, decided_at):
    tid = _tournament(client, h, best_of=best_of)
    (m,) = _generate(client, h, tid)
    assert m["best_of"] == best_of
    for n in range(1, len(winners) + 1):
        resp = _result(client, h, tid, m["id"], *winners[:n])
        assert resp.status_code == 200, resp.text
        body = resp.json()
        wins_a, wins_b = winners[:n].count("a"), winners[:n].count("b")
        assert (body["score_a"], body["score_b"]) == (wins_a, wins_b)
        if n < decided_at:
            assert body["status"] == "in_progress" and body["winner_id"] is None
            assert _match_row(m["id"]).played_at is None
        else:
            side = "team_a_id" if wins_a > wins_b else "team_b_id"
            assert body["status"] == "completed" and body["winner_id"] == m[side]
            assert _match_row(m["id"]).played_at is not None
    assert [g["game_number"] for g in body["games"]] == list(range(1, decided_at + 1))
    # A game after the decision doesn't exist.
    assert _result(client, h, tid, m["id"], *winners, "a").status_code == 422
    assert _get(client, h, tid)["status"] == "completed"  # the only match was the final


def test_the_winner_is_the_side_that_won_the_games_not_the_one_with_more_kills(client, h):
    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    body = _result(client, h, tid, m["id"], "a", points=[(10, 11)]).json()
    assert body["winner_id"] == m["team_a_id"]
    assert (body["score_a"], body["score_b"]) == (1, 0)
    assert body["games"] == [{"game_number": 1, "winner_team_id": m["team_a_id"], "points_a": 10, "points_b": 11}]


def test_an_empty_list_reopens_the_match(client, h):
    tid = _tournament(client, h, best_of=3)
    (m,) = _generate(client, h, tid)
    _result(client, h, tid, m["id"], "a").raise_for_status()
    body = _result(client, h, tid, m["id"], "a", "a").json()
    assert body["status"] == "completed"

    body = _result(client, h, tid, m["id"]).json()
    assert (body["status"], body["winner_id"], body["score_a"], body["score_b"], body["games"]) == (
        "pending", None, 0, 0, [])
    assert _match_row(m["id"]).played_at is None
    assert _rows(models.MatchGame) == []
    assert _get(client, h, tid)["status"] == "final"  # back to the round being played


def test_both_teams_must_be_set(client, h):
    tid = _tournament(client, h, n_teams=3)
    matches = _generate(client, h, tid)
    bye = next(m for m in matches if m["round_number"] == 1 and m["team_b_id"] is None)
    final = next(m for m in matches if m["round_number"] == 2)
    assert _result(client, h, tid, bye["id"], "a").status_code == 400
    assert _result(client, h, tid, final["id"], "a").status_code == 400


def test_only_the_organizer_or_an_admin_records_a_result(client, h):
    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    make_user("member")
    member = auth_header(login(client, "member"))
    assert client.put(f"/api/tournaments/{tid}/matches/{m['id']}/result", json=_games("a"), headers=member
                      ).status_code == 403
    assert client.put(f"/api/tournaments/{tid}/matches/999/result", json=_games("a"), headers=h).status_code == 404


def test_draws(client, h):
    # Round robin best-of-1 with draws allowed: over, nobody won, 0-0.
    tid = _tournament(client, h, bracket="round_robin", allow_draws=True)
    (m,) = _generate(client, h, tid)
    body = _result(client, h, tid, m["id"], "draw", points=[(1, 1)]).json()
    assert (body["status"], body["winner_id"], body["score_a"], body["score_b"]) == ("completed", None, 0, 0)
    assert body["games"][0]["winner_team_id"] is None
    assert _result(client, h, tid, m["id"], "draw", "a").status_code == 422  # nothing after a draw
    standings = client.get(f"/api/tournaments/{tid}/standings", headers=h).json()
    assert [(s["draws"], s["points"]) for s in standings] == [(1, 1), (1, 1)]

    # Not allowed: round robin without the option, or a knockout.
    tid = _tournament(client, h, bracket="round_robin")
    (m,) = _generate(client, h, tid)
    assert _result(client, h, tid, m["id"], "draw").status_code == 422
    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    assert _result(client, h, tid, m["id"], "draw").status_code == 422


def test_more_than_five_games_is_refused(client, h):
    tid = _tournament(client, h, best_of=5)
    (m,) = _generate(client, h, tid)
    assert _result(client, h, tid, m["id"], "a", "b", "a", "b", "a", "b").status_code == 422


# ── Formats ───────────────────────────────────────────────────────────────────

def test_the_final_gets_its_own_best_of(client, h):
    tid = _tournament(client, h, n_teams=4, best_of=1, final_best_of=5)
    t = _get(client, h, tid)
    assert (t["best_of"], t["final_best_of"], t["allow_draws"]) == (1, 5, False)
    matches = _generate(client, h, tid)
    assert [(m["round"], m["best_of"]) for m in matches] == [("semifinal", 1), ("semifinal", 1), ("final", 5)]

    # Two teams: the only match is the final.
    tid = _tournament(client, h, best_of=1, final_best_of=3)
    assert [m["best_of"] for m in _generate(client, h, tid)] == [3]

    # No final of its own: the tournament's best-of everywhere.
    tid = _tournament(client, h, n_teams=4, best_of=3)
    assert {m["best_of"] for m in _generate(client, h, tid)} == {3}
    tid = _tournament(client, h, n_teams=3, bracket="round_robin", best_of=5)
    assert {m["best_of"] for m in _generate(client, h, tid)} == {5}


@pytest.mark.parametrize("body", [
    {"bracket_type": "round_robin", "final_best_of": 3},
    {"bracket_type": "single_elimination", "allow_draws": True},
    {"bracket_type": "round_robin", "best_of": 3, "allow_draws": True},
    {"best_of": 2},
    {"final_best_of": 7},
])
def test_an_invalid_format_is_refused_at_creation(client, h, body):
    resp = client.post("/api/tournaments/", json={"game_name": "FIFA", **body}, headers=h)
    assert resp.status_code == 422, resp.text


def test_editing_the_format_while_pending(client, h):
    tid = _tournament(client, h, bracket="round_robin", allow_draws=True)
    url = f"/api/tournaments/{tid}"
    # Switching to best-of-3 drops the draws the form no longer shows…
    body = client.put(url, json={"best_of": 3}, headers=h).json()
    assert (body["best_of"], body["allow_draws"]) == (3, False)
    # …but asking for both is refused.
    assert client.put(url, json={"best_of": 3, "allow_draws": True}, headers=h).status_code == 422

    body = client.put(url, json={"bracket_type": "single_elimination", "final_best_of": 5}, headers=h).json()
    assert (body["bracket_type"], body["final_best_of"]) == ("single_elimination", 5)
    body = client.put(url, json={"bracket_type": "round_robin"}, headers=h).json()
    assert (body["bracket_type"], body["final_best_of"]) == ("round_robin", None)
    assert client.put(url, json={"final_best_of": 3}, headers=h).status_code == 422
    # An explicit null means "same as the tournament".
    client.put(url, json={"bracket_type": "single_elimination", "final_best_of": 5}, headers=h).raise_for_status()
    assert client.put(url, json={"final_best_of": None}, headers=h).json()["final_best_of"] is None


def test_the_format_is_locked_once_generated(client, h):
    tid = _tournament(client, h, best_of=3, final_best_of=5)
    _generate(client, h, tid)
    url = f"/api/tournaments/{tid}"
    for change in ({"best_of": 1}, {"final_best_of": 3}, {"final_best_of": None}, {"allow_draws": True}):
        assert client.put(url, json=change, headers=h).status_code == 409, change
    # Sent back unchanged with another edit: saved.
    resp = client.put(url, json={"game_name": "LoL", "best_of": 3, "final_best_of": 5, "allow_draws": False},
                      headers=h)
    assert resp.status_code == 200, resp.text


# ── The next match (knockout, D-6) ────────────────────────────────────────────

def _semis_and_final(client, h, **options):
    tid = _tournament(client, h, n_teams=4, **options)
    semi1, semi2, final = _generate(client, h, tid)
    return tid, semi1, semi2, final, _team_ids(client, h, tid)


def test_a_rewritten_result_moves_the_next_slot(client, h):
    tid, semi1, semi2, final, teams = _semis_and_final(client, h)
    _result(client, h, tid, semi1["id"], "a").raise_for_status()
    assert _matches(client, h, tid)[2]["team_a_id"] == teams["T1"]
    assert _get(client, h, tid)["status"] == "semifinal"
    _result(client, h, tid, semi2["id"], "b").raise_for_status()
    assert (_matches(client, h, tid)[2]["team_b_id"], _get(client, h, tid)["status"]) == (teams["T4"], "final")

    # The final hasn't started: the semifinal's winner can still change.
    _result(client, h, tid, semi1["id"], "b").raise_for_status()
    assert _matches(client, h, tid)[2]["team_a_id"] == teams["T2"]
    # Reopened: the slot empties, and the tournament is back in the semifinals.
    _result(client, h, tid, semi1["id"]).raise_for_status()
    assert _matches(client, h, tid)[2]["team_a_id"] is None
    assert _get(client, h, tid)["status"] == "semifinal"


@pytest.mark.parametrize("started", ["game", "completed", "report", "live"])
def test_the_next_match_started_blocks_a_new_winner(client, h, started):
    tid, semi1, semi2, final, teams = _semis_and_final(client, h, final_best_of=3)
    _result(client, h, tid, semi1["id"], "a").raise_for_status()
    _result(client, h, tid, semi2["id"], "a").raise_for_status()
    if started == "game":
        _result(client, h, tid, final["id"], "a").raise_for_status()
    elif started == "completed":
        _result(client, h, tid, final["id"], "a", "a").raise_for_status()
    elif started == "report":
        client.post(f"/api/tournaments/{tid}/matches/{final['id']}/report", json=_games("b"), headers=h
                    ).raise_for_status()
    else:
        client.put(f"/api/tournaments/{tid}/matches/{final['id']}", json={"status": "in_progress"}, headers=h
                   ).raise_for_status()

    assert _result(client, h, tid, semi1["id"], "b").status_code == 409
    assert _result(client, h, tid, semi1["id"]).status_code == 409
    assert client.put(f"/api/tournaments/{tid}/matches/{semi1['id']}", json={"status": "pending"}, headers=h
                      ).status_code == 409
    assert _matches(client, h, tid)[2]["team_a_id"] == teams["T1"]
    # Same winner, the free score fixed: the next match isn't touched, so it goes through.
    assert _result(client, h, tid, semi1["id"], "a", points=[(12, 3)]).status_code == 200


def test_rewriting_a_decided_match_is_audited_and_a_repeat_writes_nothing(client, h):
    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    _result(client, h, tid, m["id"], "a", points=[(10, 11)]).raise_for_status()
    assert _rows(models.AuditLog, action="match_result_changed") == []
    assert len(_rows(models.ActivityLog, action="match_completed")) == 1

    # The same result again (a double click): nothing written.
    _result(client, h, tid, m["id"], "a", points=[(10, 11)]).raise_for_status()
    assert _rows(models.AuditLog, action="match_result_changed") == []
    assert len(_rows(models.ActivityLog, action="match_completed")) == 1

    _result(client, h, tid, m["id"], "b", points=[(10, 11)]).raise_for_status()
    (audit,) = _rows(models.AuditLog, action="match_result_changed")
    assert "T1 won 1-0 (G1 T1 10-11) -> T2 won 0-1 (G1 T2 10-11)" in audit.details
    assert len(_rows(models.ActivityLog, action="match_completed")) == 2  # a new winner is news

    _result(client, h, tid, m["id"]).raise_for_status()
    assert len(_rows(models.AuditLog, action="match_result_changed")) == 2
    assert _get(client, h, tid)["status"] == "final"


def test_two_identical_results_at_once_advance_the_bracket_once(client, h, monkeypatch):
    """The gate makes the race real: each request waits, right after reading the
    match, for the other one to have read it too. With the write lock the second
    can't even read before the first commits, the gate times out, and it then
    finds the result already there; without it both write game 1 and an activity."""
    tid, semi1, _semi2, _final, teams = _semis_and_final(client, h)
    real = router_tournaments._games_outcome
    gate = threading.Barrier(2, timeout=2)

    def outcome_then_wait(*args, **kwargs):
        result = real(*args, **kwargs)
        try:
            gate.wait()
        except threading.BrokenBarrierError:
            pass
        return result

    monkeypatch.setattr(router_tournaments, "_games_outcome", outcome_then_wait)
    statuses = run_concurrently(
        lambda: _result(client, h, tid, semi1["id"], "a").status_code,
        lambda: _result(client, h, tid, semi1["id"], "a").status_code,
    )
    assert statuses == [200, 200]
    assert len(_rows(models.ActivityLog, action="match_completed")) == 1
    assert len(_rows(models.MatchGame)) == 1
    assert _matches(client, h, tid)[2]["team_a_id"] == teams["T1"]


def test_a_report_is_confirmed_once(client, h):
    tid = _tournament(client, h, best_of=3)
    (m,) = _generate(client, h, tid)
    client.post(f"/api/tournaments/{tid}/matches/{m['id']}/report", json=_games("a", "b", "b"), headers=h
                ).raise_for_status()
    first = client.post(f"/api/tournaments/{tid}/matches/{m['id']}/confirm", headers=h)
    assert first.status_code == 200
    assert (first.json()["status"], first.json()["winner_id"]) == ("completed", m["team_b_id"])
    assert client.post(f"/api/tournaments/{tid}/matches/{m['id']}/confirm", headers=h).status_code == 400
    assert len(_rows(models.ActivityLog, action="match_completed")) == 1


# ── The historical route (D-6) ────────────────────────────────────────────────

def test_the_historical_route_is_bounded(client, h):
    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    other = _tournament(client, h)
    foreign = _team_ids(client, h, other)["T1"]
    url = f"/api/tournaments/{tid}/matches/{m['id']}"

    assert client.put(url, json={"status": "done"}, headers=h).status_code == 422
    assert client.put(url, json={"score_a": -1}, headers=h).status_code == 422
    assert client.put(url, json={"score_b": 1000}, headers=h).status_code == 422
    assert client.put(url, json={"status": "completed", "winner_id": foreign}, headers=h).status_code == 400
    # A best-of-1 match without games still completes here, as before.
    body = client.put(url, json={"status": "completed", "winner_id": m["team_b_id"]}, headers=h).json()
    assert (body["status"], body["winner_id"]) == ("completed", m["team_b_id"])
    # Rewritten: audited like through /result.
    client.put(url, json={"winner_id": m["team_a_id"]}, headers=h).raise_for_status()
    assert len(_rows(models.AuditLog, action="match_result_changed")) == 1


def test_the_historical_route_does_not_decide_a_best_of_3_or_a_match_with_games(client, h):
    tid = _tournament(client, h, best_of=3)
    (m,) = _generate(client, h, tid)
    url = f"/api/tournaments/{tid}/matches/{m['id']}"
    assert client.put(url, json={"status": "completed", "winner_id": m["team_a_id"]}, headers=h).status_code == 409
    # Marking it live is still fine.
    assert client.put(url, json={"status": "in_progress"}, headers=h).json()["status"] == "in_progress"

    tid = _tournament(client, h)
    (m,) = _generate(client, h, tid)
    _result(client, h, tid, m["id"], "a").raise_for_status()
    url = f"/api/tournaments/{tid}/matches/{m['id']}"
    assert client.put(url, json={"score_a": 5}, headers=h).status_code == 409
    assert client.put(url, json={"status": "pending"}, headers=h).status_code == 409


# ── Reset ─────────────────────────────────────────────────────────────────────

def test_reset_brackets_while_nothing_was_played(client, h):
    tid = _tournament(client, h, n_teams=3)  # T1, the top seed, gets a bye
    matches = _generate(client, h, tid)
    assert any(m["status"] == "completed" and m["team_b_id"] is None for m in matches)
    url = f"/api/tournaments/{tid}/reset-brackets"

    make_user("member")
    assert client.post(url, headers=auth_header(login(client, "member"))).status_code == 403
    resp = client.post(url, headers=h)
    assert resp.status_code == 200, resp.text
    t = _get(client, h, tid)
    assert (t["status"], t["matches"], len(t["teams"])) == ("pending", [], 3)

    # Draw again (the quick tournament), generate again, play: no more reset.
    semi1 = next(m for m in _generate(client, h, tid) if m["team_a_id"] and m["team_b_id"])
    _result(client, h, tid, semi1["id"], "a").raise_for_status()
    assert client.post(url, headers=h).status_code == 409
    _result(client, h, tid, semi1["id"]).raise_for_status()  # reopened: nothing played any more
    assert client.post(url, headers=h).status_code == 200


def test_reset_is_refused_once_a_game_or_a_legacy_result_exists(client, h):
    tid = _tournament(client, h, n_teams=3, bracket="round_robin", best_of=3)
    m = _generate(client, h, tid)[0]
    _result(client, h, tid, m["id"], "a").raise_for_status()  # in progress, one game
    assert client.post(f"/api/tournaments/{tid}/reset-brackets", headers=h).status_code == 409

    tid = _tournament(client, h, n_teams=3, bracket="round_robin")
    m = _generate(client, h, tid)[0]
    client.put(f"/api/tournaments/{tid}/matches/{m['id']}", json={"status": "completed", "score_a": 1,
               "score_b": 1}, headers=h).raise_for_status()  # a draw, the old way
    assert client.post(f"/api/tournaments/{tid}/reset-brackets", headers=h).status_code == 409


# ── Standings ─────────────────────────────────────────────────────────────────

def _rr_match(matches, a, b):
    return next(m for m in matches if {m["team_a_id"], m["team_b_id"]} == {a, b})


def _play(client, h, tid, m, winner_team, *games_for_winner_then_loser):
    """Record `m` won by `winner_team` with the games given as "w"/"l" from the
    winner's side, in order."""
    side = "a" if m["team_a_id"] == winner_team else "b"
    other = "b" if side == "a" else "a"
    _result(client, h, tid, m["id"], *[side if g == "w" else other for g in games_for_winner_then_loser]
            ).raise_for_status()


def test_standings_count_games_and_break_ties_on_them(client, h):
    tid = _tournament(client, h, n_teams=3, bracket="round_robin", best_of=3)
    matches = _generate(client, h, tid)
    teams = _team_ids(client, h, tid)
    t1, t2, t3 = teams["T1"], teams["T2"], teams["T3"]
    _play(client, h, tid, _rr_match(matches, t1, t2), t1, "w", "l", "w")  # T1 2-1 T2
    _play(client, h, tid, _rr_match(matches, t2, t3), t2, "w", "w")       # T2 2-0 T3
    _play(client, h, tid, _rr_match(matches, t1, t3), t3, "w", "w")       # T3 2-0 T1

    standings = client.get(f"/api/tournaments/{tid}/standings", headers=h).json()
    # Three points each, one loss each: the game difference decides (+1, 0, -1).
    assert [(s["team_name"], s["points"], s["games_won"], s["games_lost"]) for s in standings] == [
        ("T2", 3, 3, 2), ("T3", 3, 2, 2), ("T1", 3, 2, 3),
    ]
    assert _get(client, h, tid)["status"] == "completed"


def test_a_tournament_without_games_keeps_its_standings(client, h):
    """Matches decided before 1.6.0: scores were kills, and nothing reads them
    as games. Same order as before: points, wins, losses, team_id."""
    tid = _tournament(client, h, n_teams=3, bracket="round_robin")
    matches = _generate(client, h, tid)
    teams = _team_ids(client, h, tid)
    t1, t2, t3 = teams["T1"], teams["T2"], teams["T3"]
    for (a, b), (ka, kb) in {(t1, t2): (25, 3), (t2, t3): (11, 10), (t3, t1): (30, 2)}.items():
        m = _rr_match(matches, a, b)
        score = (ka, kb) if m["team_a_id"] == a else (kb, ka)
        client.put(f"/api/tournaments/{tid}/matches/{m['id']}",
                   json={"status": "completed", "score_a": score[0], "score_b": score[1]}, headers=h
                   ).raise_for_status()
    standings = client.get(f"/api/tournaments/{tid}/standings", headers=h).json()
    assert [(s["team_name"], s["wins"], s["games_won"], s["games_lost"]) for s in standings] == [
        ("T1", 1, 0, 0), ("T2", 1, 0, 0), ("T3", 1, 0, 0),
    ]
    assert all(m["games"] == [] for m in _matches(client, h, tid))


# ── XP follows the result ─────────────────────────────────────────────────────

def test_reopening_a_match_takes_its_xp_back_at_once(client, h, monkeypatch):
    """The ledger is cached 30 s; a reopened match writes no activity (the
    usual invalidation), so /result drops the cache itself."""
    monkeypatch.setattr(xp, "LEDGER_TTL_S", 30.0)
    today = date.today()
    boss = _rows(models.User, username="boss")[0].id
    s = database.SessionLocal()
    try:
        event = models.LanEvent(title="LAN", start_date=today - timedelta(days=1),
                                end_date=today + timedelta(days=1), created_by=boss)
        s.add(event)
        s.commit()
        event_id = event.id
    finally:
        s.close()
    tid = _tournament(client, h, event_id=event_id)
    (m,) = _generate(client, h, tid)
    winner = _rows(models.TeamMember, team_id=m["team_a_id"])[0].user_id

    def total():
        s = database.SessionLocal()
        try:
            return xp.user_xp(s, winner).total
        finally:
            s.close()

    _result(client, h, tid, m["id"], "a").raise_for_status()
    assert total() > 0
    _result(client, h, tid, m["id"]).raise_for_status()
    assert total() == 0


# ── Byes (any number of teams) ────────────────────────────────────────────────

@pytest.mark.parametrize("n_teams", [3, 5, 6, 7])
def test_a_knockout_with_byes_plays_through_to_a_champion(client, h, n_teams):
    """Not a power of two: the top seeds get the byes, one per match, and go
    straight to the second round. Padding at the end used to leave a first-round
    match with no team at all (5 or 6 teams), pending for ever, and the final
    without its second team (3 teams)."""
    tid = _tournament(client, h, n_teams=n_teams, best_of=3)
    matches = _generate(client, h, tid)
    first = [m for m in matches if m["round_number"] == 1]
    assert all(m["team_a_id"] or m["team_b_id"] for m in first)
    byes = [m for m in first if not (m["team_a_id"] and m["team_b_id"])]
    teams = _team_ids(client, h, tid)
    assert {m["winner_id"] for m in byes} == {teams[f"T{i}"] for i in range(1, len(byes) + 1)}
    second = {m["team_a_id"] for m in matches if m["round_number"] == 2} | {
        m["team_b_id"] for m in matches if m["round_number"] == 2}
    assert {m["winner_id"] for m in byes} <= second

    for _ in range(n_teams):  # every playable match, round after round, won 2-0 by side A
        playable = [m for m in _matches(client, h, tid)
                    if m["status"] != "completed" and m["team_a_id"] and m["team_b_id"]]
        if not playable:
            break
        for m in playable:
            _result(client, h, tid, m["id"], "a", "a").raise_for_status()
    final = _matches(client, h, tid)[-1]
    assert final["status"] == "completed" and final["winner_id"]
    assert _get(client, h, tid)["status"] == "completed"
