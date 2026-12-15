"""Tests for Tournament XP Predictions (1.7.0 Lot 1)."""
from datetime import date

import models
from tests.conftest import auth_header, login, make_user


def _enable_predictions(db, enable_xp=True, enable_preds=True):
    for key, val in (("xp_enabled", enable_xp), ("predictions_enabled", enable_preds)):
        row = db.query(models.AppSetting).filter(models.AppSetting.key == key).first()
        if row:
            row.value = "true" if val else "false"
        else:
            db.add(models.AppSetting(key=key, value="true" if val else "false"))
    db.commit()


def _give_xp(db, user_id: int, amount: int = 100):
    """Give a user real earned XP via past LAN attendance (100 XP per LAN)."""
    count = max(1, amount // 100)
    for i in range(count):
        ev = models.LanEvent(
            title=f"Past LAN {user_id}-{i}",
            start_date=date(2025, 1, 1 + i),
            end_date=date(2025, 1, 2 + i),
            created_by=user_id,
        )
        db.add(ev)
        db.flush()
        db.add(models.EventRSVP(event_id=ev.id, user_id=user_id, status="in"))
    db.commit()


def _setup_match(db, organizer_id: int, player_a_id: int, player_b_id: int, *, allow_draws=False):
    ev = models.LanEvent(
        title="LAN Test",
        start_date=date(2027, 3, 10),
        end_date=date(2027, 3, 14),
        created_by=organizer_id,
    )
    db.add(ev)
    db.flush()
    t = models.Tournament(
        event_id=ev.id,
        game_name="Rocket League",
        bracket_type="round_robin" if allow_draws else "single_elimination",
        allow_draws=allow_draws,
        status="in_progress",
        organizer_id=organizer_id,
    )
    db.add(t)
    db.flush()
    ta = models.Team(tournament_id=t.id, team_name="Alpha", color="#FF3D00")
    tb = models.Team(tournament_id=t.id, team_name="Beta", color="#00B0FF")
    db.add_all([ta, tb])
    db.flush()
    db.add_all([
        models.TeamMember(team_id=ta.id, user_id=player_a_id, player_name="playerA"),
        models.TeamMember(team_id=tb.id, user_id=player_b_id, player_name="playerB"),
    ])
    m = models.Match(
        tournament_id=t.id,
        round="final",
        round_number=1,
        match_number=1,
        team_a_id=ta.id,
        team_b_id=tb.id,
        status="pending",
        best_of=1,
    )
    db.add(m)
    db.commit()
    return ev.id, t.id, m.id, ta.id, tb.id


def test_predictions_default_off_returns_404(client, db):
    admin_id = make_user("admin", role="admin")
    p1 = make_user("p1")
    p2 = make_user("p2")
    _, tid, mid, ta, _ = _setup_match(db, admin_id, p1, p2)
    tok = login(client, "admin")

    assert client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok)).status_code == 404
    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 10},
        headers=auth_header(tok),
    ).status_code == 404


def test_predictions_require_xp_enabled(client, db):
    admin_id = make_user("admin", role="admin")
    p1 = make_user("p1")
    p2 = make_user("p2")
    _, tid, _, _, _ = _setup_match(db, admin_id, p1, p2)
    _enable_predictions(db, enable_xp=False, enable_preds=True)
    tok = login(client, "admin")
    # predictions_enabled requires xp_enabled
    assert client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok)).status_code == 404


def test_participant_cannot_bet_and_spectators_split_pot_pro_rata(client, db):
    admin_id = make_user("admin", role="admin")
    pa = make_user("playerA")
    pb = make_user("playerB")
    s1 = make_user("spec1")
    s2 = make_user("spec2")
    s3 = make_user("spec3")
    _enable_predictions(db)
    for uid in (pa, pb, s1, s2, s3):
        _give_xp(db, uid, 100)

    _, tid, mid, ta, tb = _setup_match(db, admin_id, pa, pb)
    tok_pa = login(client, "playerA")
    tok_s1 = login(client, "spec1")
    tok_s2 = login(client, "spec2")
    tok_s3 = login(client, "spec3")
    tok_admin = login(client, "admin")

    # Participant blocked (anti-cheat)
    r_part = client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 25},
        headers=auth_header(tok_pa),
    )
    assert r_part.status_code == 403

    # Invalid wager bounds
    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 5},
        headers=auth_header(tok_s1),
    ).status_code == 422

    # Spectators bet: spec1 20 on Alpha, spec2 40 on Alpha, spec3 30 on Beta (pot = 90)
    r1 = client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": ta, "wager_xp": 20}, headers=auth_header(tok_s1))
    assert r1.status_code == 200
    assert r1.json()["xp_balance"] == 80

    r2 = client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": ta, "wager_xp": 40}, headers=auth_header(tok_s2))
    assert r2.status_code == 200
    assert r2.json()["xp_balance"] == 60

    r3 = client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": tb, "wager_xp": 30}, headers=auth_header(tok_s3))
    assert r3.status_code == 200
    assert r3.json()["xp_balance"] == 70
    assert r3.json()["prediction"]["total_xp"] == 90
    assert r3.json()["prediction"]["team_a_pct"] == 67
    assert r3.json()["prediction"]["team_b_pct"] == 33

    # Record Alpha wins
    res = client.put(
        f"/api/tournaments/{tid}/matches/{mid}/result",
        json={"games": [{"winner": "a"}]},
        headers=auth_header(tok_admin),
    )
    assert res.status_code == 200

    # Check settled payouts: total_pot=90, winning_pot=60 -> spec1 gets 90*20//60 = 30 (+10 net -> 110),
    # spec2 gets 90*40//60 = 60 (+20 net -> 120), spec3 loses 30 (70)
    t_s1 = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s1)).json()
    assert t_s1["xp_balance"] == 110
    assert t_s1["matches"][0]["my_prediction"]["status"] == "won"
    assert t_s1["matches"][0]["my_prediction"]["payout_xp"] == 30
    assert t_s1["matches"][0]["my_prediction"]["net_xp"] == 10

    t_s2 = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s2)).json()
    assert t_s2["xp_balance"] == 120

    t_s3 = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s3)).json()
    assert t_s3["xp_balance"] == 70
    assert t_s3["matches"][0]["my_prediction"]["status"] == "lost"

    # Match is now completed -> betting or canceling is refused (400)
    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 10},
        headers=auth_header(tok_s1),
    ).status_code == 400
    assert client.delete(f"/api/predictions/match/{mid}", headers=auth_header(tok_s1)).status_code == 400


def test_unanimous_win_bonus_and_draw_refund_and_cancel(client, db):
    admin_id = make_user("admin", role="admin")
    pa = make_user("playerA")
    pb = make_user("playerB")
    s1 = make_user("spec1")
    _enable_predictions(db)
    _give_xp(db, s1, 100)

    _, tid, mid, ta, _ = _setup_match(db, admin_id, pa, pb, allow_draws=True)
    tok_s1 = login(client, "spec1")
    tok_admin = login(client, "admin")

    # Place max wager (50 XP) -> balance drops to 50
    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 50},
        headers=auth_header(tok_s1),
    ).status_code == 200
    # Cancel restores balance to 100
    rc = client.delete(f"/api/predictions/match/{mid}", headers=auth_header(tok_s1))
    assert rc.status_code == 200
    assert rc.json()["xp_balance"] == 100

    # Place 25 XP unilaterally on Alpha
    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 25},
        headers=auth_header(tok_s1),
    ).status_code == 200

    # Match ends in a draw -> full refund (balance back to 100)
    assert client.put(
        f"/api/tournaments/{tid}/matches/{mid}/result",
        json={"games": [{"winner": "draw"}]},
        headers=auth_header(tok_admin),
    ).status_code == 200
    t_draw = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s1)).json()
    assert t_draw["xp_balance"] == 100
    assert t_draw["matches"][0]["my_prediction"]["status"] == "refunded"

    # Re-record as Alpha win -> unanimous bet is zero-sum (no XP minted: balance = 100, net_xp = 0)
    assert client.put(
        f"/api/tournaments/{tid}/matches/{mid}/result",
        json={"games": [{"winner": "a"}]},
        headers=auth_header(tok_admin),
    ).status_code == 200
    t_win = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s1)).json()
    assert t_win["xp_balance"] == 100
    assert t_win["matches"][0]["my_prediction"]["net_xp"] == 0


def test_kiosk_exposes_anonymous_odds_and_reset_brackets_clears_predictions(client, db):
    admin_id = make_user("admin", role="admin")
    pa = make_user("playerA")
    pb = make_user("playerB")
    s1 = make_user("spec1")
    _enable_predictions(db)
    _give_xp(db, s1, 100)
    for key, val in (("kiosk_enabled", "true"), ("kiosk_token", "secret-kiosk-tok")):
        db.add(models.AppSetting(key=key, value=val))
    db.commit()

    _, tid, mid, ta, _ = _setup_match(db, admin_id, pa, pb)
    tok_s1 = login(client, "spec1")
    tok_admin = login(client, "admin")

    assert client.post(
        f"/api/predictions/match/{mid}",
        json={"predicted_team_id": ta, "wager_xp": 25},
        headers=auth_header(tok_s1),
    ).status_code == 200

    # Kiosk summary shows anonymous odds
    ks = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": "secret-kiosk-tok"})
    assert ks.status_code == 200
    matches = ks.json()["matches"]
    assert len(matches) == 1
    assert matches[0]["predictions"] == {"total_xp": 25, "count": 1, "team_a_pct": 100, "team_b_pct": 0}

    # Resetting brackets deletes predictions cleanly without FK failure and restores XP
    rr = client.post(f"/api/tournaments/{tid}/reset-brackets", headers=auth_header(tok_admin))
    assert rr.status_code == 200
    t_after = client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s1)).json()
    assert t_after["xp_balance"] == 100


def test_p2_5_locks_on_in_progress_or_report_refunds_on_reopen_and_is_non_inflationary(client, db):
    """P2-5: matches lock as soon as they leave pending (in_progress/reported),
    reopening refunds prior wagers, and uneven pots never mint extra XP."""
    admin_id = make_user("admin", role="admin")
    pa = make_user("playerA")
    pb = make_user("playerB")
    s1 = make_user("spec1")
    s2 = make_user("spec2")
    _enable_predictions(db)
    for uid in (s1, s2):
        _give_xp(db, uid, 100)

    _, tid, mid, ta, tb = _setup_match(db, admin_id, pa, pb)
    m = db.get(models.Match, mid)
    m.best_of = 3
    db.commit()

    tok_s1 = login(client, "spec1")
    tok_s2 = login(client, "spec2")
    tok_admin = login(client, "admin")

    # Zero-sum test with uneven split (two winners vs small loser: 20 on Alpha, 10 on Beta -> pot 30).
    assert client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": ta, "wager_xp": 20}, headers=auth_header(tok_s1)).status_code == 200
    assert client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": tb, "wager_xp": 10}, headers=auth_header(tok_s2)).status_code == 200

    # Game 1 of BO3 makes match 'in_progress' -> new bets & cancellations are refused (400).
    assert client.put(
        f"/api/tournaments/{tid}/matches/{mid}/result",
        json={"games": [{"winner": "a"}]},
        headers=auth_header(tok_admin),
    ).status_code == 200
    assert db.get(models.Match, mid).status == "in_progress"
    assert client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": tb, "wager_xp": 10}, headers=auth_header(tok_s2)).status_code == 400
    assert client.delete(f"/api/predictions/match/{mid}", headers=auth_header(tok_s1)).status_code == 400

    # Reopening match back to pending clears & refunds all predictions.
    assert client.put(
        f"/api/tournaments/{tid}/matches/{mid}/result",
        json={"games": []},
        headers=auth_header(tok_admin),
    ).status_code == 200
    db.expire_all()
    assert db.get(models.Match, mid).status == "pending"
    assert db.query(models.MatchPrediction).filter(models.MatchPrediction.match_id == mid).count() == 0
    assert client.get(f"/api/predictions/tournament/{tid}", headers=auth_header(tok_s1)).json()["xp_balance"] == 100

    # Pending self-report also locks predictions.
    assert client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": ta, "wager_xp": 20}, headers=auth_header(tok_s1)).status_code == 200
    tok_pa = login(client, "playerA")
    assert client.post(
        f"/api/tournaments/{tid}/matches/{mid}/report",
        json={"games": [{"winner": "a"}, {"winner": "a"}]},
        headers=auth_header(tok_pa),
    ).status_code == 200
    assert client.post(f"/api/predictions/match/{mid}", json={"predicted_team_id": tb, "wager_xp": 10}, headers=auth_header(tok_s2)).status_code == 400
    assert client.delete(f"/api/predictions/match/{mid}", headers=auth_header(tok_s1)).status_code == 400


def test_p2_6_blocks_staff_and_unlinked_ghost_matches(client, db):
    """P2-6: admins/organizers cannot bet on tournaments they staff, and matches
    with guest/unlinked teams never open for predictions."""
    admin_id = make_user("admin", role="admin")
    org_id = make_user("org")
    db.get(models.User, org_id).is_tournament_organizer = True
    db.commit()
    spec_id = make_user("spec")
    pa = make_user("playerA")
    _enable_predictions(db)
    for uid in (admin_id, org_id, spec_id):
        _give_xp(db, uid, 100)

    ev = models.LanEvent(title="LAN P2-6", start_date=date(2027, 4, 1), end_date=date(2027, 4, 3), created_by=admin_id)
    db.add(ev)
    db.flush()
    t = models.Tournament(event_id=ev.id, game_name="CS2", bracket_type="single_elimination", status="in_progress", organizer_id=org_id)
    db.add(t)
    db.flush()
    ta = models.Team(tournament_id=t.id, team_name="Linked", color="#FF3D00")
    tb = models.Team(tournament_id=t.id, team_name="Guests", color="#00B0FF")
    db.add_all([ta, tb])
    db.flush()
    db.add_all([
        models.TeamMember(team_id=ta.id, user_id=pa, player_name="playerA"),
        models.TeamMember(team_id=tb.id, user_id=None, player_name="GhostGuest"),
    ])
    m = models.Match(tournament_id=t.id, round="final", round_number=1, match_number=1, team_a_id=ta.id, team_b_id=tb.id, status="pending", best_of=1)
    db.add(m)
    db.commit()

    tok_admin = login(client, "admin")
    tok_org = login(client, "org")
    tok_spec = login(client, "spec")

    # Organizer & admin blocked (403) even when they aren't playing.
    assert client.post(f"/api/predictions/match/{m.id}", json={"predicted_team_id": ta.id, "wager_xp": 10}, headers=auth_header(tok_org)).status_code == 403
    assert client.post(f"/api/predictions/match/{m.id}", json={"predicted_team_id": ta.id, "wager_xp": 10}, headers=auth_header(tok_admin)).status_code == 403
    # Match with guest-only team is closed for spectators too (400 + is_open=False).
    assert client.post(f"/api/predictions/match/{m.id}", json={"predicted_team_id": ta.id, "wager_xp": 10}, headers=auth_header(tok_spec)).status_code == 400
    assert client.get(f"/api/predictions/tournament/{t.id}", headers=auth_header(tok_spec)).json()["matches"][0]["is_open"] is False

