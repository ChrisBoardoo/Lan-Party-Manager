"""Tests for self-service match score reporting — propose-then-confirm.

A participant reports a result from their own device, game by game, in the
shape PUT …/result takes (1.6.0); the organizer confirms (applying it exactly
like a result + advancing the bracket) or rejects it. The live score is never
touched until confirmation.
"""

import pytest

from conftest import register, login, auth_header, make_user


@pytest.fixture
def admin(client):
    register(client, "founder", "founder@example.com")
    return login(client, "founder")


def _member(client, username):
    uid = make_user(username, role="user")
    return uid, login(client, username)


def _setup_match(client, admin, p1_id, p2_id, bracket="single_elimination", **options):
    """A 2-player individual tournament with one match, both players assigned."""
    t = client.post(
        "/api/tournaments/",
        json={"game_name": "Smash", "bracket_type": bracket, "event_type": "individual", "max_team_size": 1,
              **options},
        headers=auth_header(admin),
    ).json()
    tid = t["id"]
    for name, uid in (("Alice", p1_id), ("Bob", p2_id)):
        client.post(
            f"/api/tournaments/{tid}/teams",
            json={"team_name": name, "members": [{"player_name": name, "user_id": uid}]},
            headers=auth_header(admin),
        ).raise_for_status()
    client.post(f"/api/tournaments/{tid}/generate-brackets", headers=auth_header(admin)).raise_for_status()
    match = client.get(f"/api/tournaments/{tid}", headers=auth_header(admin)).json()["matches"][0]
    return tid, match


def _games(*winners, points=None):
    return {"games": [
        {"winner": w, **({"points_a": points[i][0], "points_b": points[i][1]} if points else {})}
        for i, w in enumerate(winners)
    ]}


def test_participant_reports_then_organizer_confirms(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, p2 = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    mid = match["id"]

    # A player reports — only the reported_* fields change; live score stays 0/0.
    reported = client.post(
        f"/api/tournaments/{tid}/matches/{mid}/report",
        json=_games("a", points=[(3, 1)]), headers=auth_header(p1),
    )
    assert reported.status_code == 200
    body = reported.json()
    assert body["reported_games"] == [{"winner": "a", "points_a": 3, "points_b": 1}]
    assert body["reported_score_a"] == 1 and body["reported_score_b"] == 0  # games, not points
    assert body["reported_by"] == p1_id
    assert body["score_a"] == 0 and body["status"] != "completed" and body["games"] == []

    # Organizer confirms — applied like a result: games won, winner, the game kept.
    confirmed = client.post(f"/api/tournaments/{tid}/matches/{mid}/confirm", headers=auth_header(admin))
    assert confirmed.status_code == 200
    cb = confirmed.json()
    assert cb["score_a"] == 1 and cb["score_b"] == 0
    assert cb["status"] == "completed"
    assert cb["winner_id"] == match["team_a_id"]
    assert cb["games"] == [{"game_number": 1, "winner_team_id": match["team_a_id"], "points_a": 3, "points_b": 1}]
    assert cb["reported_by"] is None and cb["reported_score_a"] is None and cb["reported_games"] is None


def test_the_old_score_body_is_gone(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    resp = client.post(
        f"/api/tournaments/{tid}/matches/{match['id']}/report",
        json={"score_a": 10, "score_b": 11}, headers=auth_header(p1),
    )
    assert resp.status_code == 422


def test_a_report_is_checked_like_a_result(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id, best_of=3)
    url = f"/api/tournaments/{tid}/matches/{match['id']}/report"
    h = auth_header(p1)
    assert client.post(url, json=_games("a", "a", "b"), headers=h).status_code == 422  # decided at game 2
    assert client.post(url, json=_games(), headers=h).status_code == 422  # nothing to declare
    assert client.post(url, json=_games("draw"), headers=h).status_code == 422
    assert client.post(url, json={"games": [{"winner": "a", "points_a": -1}]}, headers=h).status_code == 422
    assert client.post(url, json={"games": [{"winner": "a", "points_a": 10_000}]}, headers=h).status_code == 422
    # Partial: 0-1 so far, confirmed as in progress.
    assert client.post(url, json=_games("b"), headers=h).json()["reported_score_b"] == 1
    confirmed = client.post(f"/api/tournaments/{tid}/matches/{match['id']}/confirm", headers=auth_header(admin))
    assert (confirmed.json()["status"], confirmed.json()["score_b"]) == ("in_progress", 1)
    assert confirmed.json()["winner_id"] is None


def test_non_participant_cannot_report(client, admin):
    p1_id, _ = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    _outsider_id, outsider = _member(client, "carol")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    resp = client.post(
        f"/api/tournaments/{tid}/matches/{match['id']}/report",
        json=_games("a"), headers=auth_header(outsider),
    )
    assert resp.status_code == 403


def test_confirm_requires_a_pending_report(client, admin):
    p1_id, _ = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    resp = client.post(f"/api/tournaments/{tid}/matches/{match['id']}/confirm", headers=auth_header(admin))
    assert resp.status_code == 400


def test_reporter_can_reject_own_report(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    mid = match["id"]
    client.post(f"/api/tournaments/{tid}/matches/{mid}/report", json=_games("b"), headers=auth_header(p1)).raise_for_status()

    rejected = client.delete(f"/api/tournaments/{tid}/matches/{mid}/report", headers=auth_header(p1))
    assert rejected.status_code == 200
    assert rejected.json()["reported_by"] is None and rejected.json()["reported_games"] is None
    # ...and a third party can't clear someone's report.
    _c_id, carol = _member(client, "carol")
    client.post(f"/api/tournaments/{tid}/matches/{mid}/report", json=_games("a"), headers=auth_header(p1)).raise_for_status()
    assert client.delete(f"/api/tournaments/{tid}/matches/{mid}/report", headers=auth_header(carol)).status_code == 403


def test_a_draw_only_in_a_round_robin_that_allows_it(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")

    # Single-elimination: a draw can't advance → refused when reported.
    tid, match = _setup_match(client, admin, p1_id, p2_id, bracket="single_elimination")
    url = f"/api/tournaments/{tid}/matches/{match['id']}/report"
    assert client.post(url, json=_games("draw"), headers=auth_header(p1)).status_code == 422

    # Round robin without draws allowed (the default): refused too.
    rid, rmatch = _setup_match(client, admin, p1_id, p2_id, bracket="round_robin")
    url = f"/api/tournaments/{rid}/matches/{rmatch['id']}/report"
    assert client.post(url, json=_games("draw"), headers=auth_header(p1)).status_code == 422

    # Round robin best-of-1 with draws allowed: confirmed with no winner, 0-0.
    rid, rmatch = _setup_match(client, admin, p1_id, p2_id, bracket="round_robin", allow_draws=True)
    rmid = rmatch["id"]
    client.post(f"/api/tournaments/{rid}/matches/{rmid}/report", json=_games("draw", points=[(2, 2)]),
                headers=auth_header(p1)).raise_for_status()
    ok = client.post(f"/api/tournaments/{rid}/matches/{rmid}/confirm", headers=auth_header(admin))
    assert ok.status_code == 200
    assert ok.json()["status"] == "completed"
    assert ok.json()["winner_id"] is None
    assert (ok.json()["score_a"], ok.json()["score_b"]) == (0, 0)
    assert ok.json()["games"] == [{"game_number": 1, "winner_team_id": None, "points_a": 2, "points_b": 2}]


def test_cannot_report_completed_match(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    mid = match["id"]
    client.post(f"/api/tournaments/{tid}/matches/{mid}/report", json=_games("a"), headers=auth_header(p1)).raise_for_status()
    client.post(f"/api/tournaments/{tid}/matches/{mid}/confirm", headers=auth_header(admin)).raise_for_status()
    # Match is now completed → further reports are refused.
    assert client.post(
        f"/api/tournaments/{tid}/matches/{mid}/report", json=_games("b"), headers=auth_header(p1)
    ).status_code == 400


def test_a_result_recorded_by_the_staff_clears_the_pending_report(client, admin):
    p1_id, p1 = _member(client, "alice")
    p2_id, _ = _member(client, "bob")
    tid, match = _setup_match(client, admin, p1_id, p2_id)
    mid = match["id"]
    client.post(f"/api/tournaments/{tid}/matches/{mid}/report", json=_games("a"), headers=auth_header(p1)).raise_for_status()
    resp = client.put(f"/api/tournaments/{tid}/matches/{mid}/result", json=_games("b"), headers=auth_header(admin))
    assert resp.status_code == 200
    assert resp.json()["reported_games"] is None and resp.json()["winner_id"] == match["team_b_id"]
    # Nothing left to confirm: the declaration can't overwrite the result.
    assert client.post(f"/api/tournaments/{tid}/matches/{mid}/confirm", headers=auth_header(admin)).status_code == 400
