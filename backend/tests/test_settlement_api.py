"""Endpoint tests for the self-service settlement markers.

A debtor marks/reverses only their OWN who-owes-whom line (the endpoint forces
from_user_id == the caller), and the pro-rata payload reflects the marker."""

from datetime import date

import database
import models
from conftest import login, auth_header, make_user, run_concurrently


def _seed_event_with_debt(founder_id, bob_id):
    """Founder fronts a 100 expense; both attend equally -> Bob owes 50 to founder."""
    session = database.SessionLocal()
    try:
        event = models.LanEvent(
            title="Summer LAN",
            start_date=date(2026, 8, 1),
            end_date=date(2026, 8, 3),  # 2 nights
            created_by=founder_id,
        )
        session.add(event)
        session.commit()
        session.refresh(event)

        for uid in (founder_id, bob_id):
            session.add(models.EventRSVP(
                event_id=event.id, user_id=uid, status="in",
                arrival_date=date(2026, 8, 1), departure_date=date(2026, 8, 3),
            ))
        session.add(models.Expense(
            description="Venue", amount=100.0, category="general",
            date=date(2026, 8, 1), created_by=founder_id, paid_by=founder_id,
            event_id=event.id,
        ))
        session.commit()
        return event.id
    finally:
        session.close()


def _line(client, token, event_id, from_id, to_id):
    resp = client.get(f"/api/expenses/prorata?event_id={event_id}", headers=auth_header(token))
    assert resp.status_code == 200
    for l in resp.json()["settlements"]:
        if l["from_user_id"] == from_id and l["to_user_id"] == to_id:
            return l
    return None


def test_prorata_reflects_mark_and_reverse(client):
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    bob = login(client, "bob")

    # Bob owes founder 50, initially unpaid, and sees founder's (absent) phone slot.
    line = _line(client, bob, event_id, bob_id, founder_id)
    assert line is not None and line["amount"] == 50.0 and line["paid"] is False

    # Mark sent.
    r = client.post(
        "/api/expenses/settlements/mark",
        json={"event_id": event_id, "to_user_id": founder_id},
        headers=auth_header(bob),
    )
    assert r.status_code == 200 and r.json()["paid"] is True
    assert _line(client, bob, event_id, bob_id, founder_id)["paid"] is True

    # Reverse.
    r = client.request(
        "DELETE", "/api/expenses/settlements/mark",
        json={"event_id": event_id, "to_user_id": founder_id},
        headers=auth_header(bob),
    )
    assert r.status_code == 200 and r.json()["paid"] is False
    assert _line(client, bob, event_id, bob_id, founder_id)["paid"] is False


def test_mark_is_idempotent(client):
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    bob = login(client, "bob")

    statuses = []
    for _ in range(2):
        r = client.post(
            "/api/expenses/settlements/mark",
            json={"event_id": event_id, "to_user_id": founder_id},
            headers=auth_header(bob),
        )
        statuses.append(r.status_code)
    # The first mark records the line's amount; after it nothing is owed on
    # that line, so a second (double) click is refused, not counted twice.
    assert statuses == [200, 400]

    session = database.SessionLocal()
    try:
        rows = session.query(models.Transfer).filter(
            models.Transfer.event_id == event_id,
            models.Transfer.from_user_id == bob_id,
            models.Transfer.to_user_id == founder_id,
        ).all()
        assert len(rows) == 1  # no duplicate row
        assert rows[0].amount_cents == 5000
    finally:
        session.close()


def test_cannot_owe_yourself(client):
    bob_id = make_user("bob")
    bob = login(client, "bob")
    r = client.post(
        "/api/expenses/settlements/mark",
        json={"event_id": 1, "to_user_id": bob_id},
        headers=auth_header(bob),
    )
    assert r.status_code == 400


def test_mark_requires_auth(client):
    r = client.post(
        "/api/expenses/settlements/mark",
        json={"event_id": 1, "to_user_id": 2},
    )
    assert r.status_code == 401


def test_two_marks_at_once_record_the_payment_once(client):
    """A double click on "payment sent": both requests used to see the line
    unpaid; the second then broke on the unique pair (500) or, reading the
    first one's row, added the amount a second time (Q-10 of the 2026-10-20
    review). Serialized on the write lock, the second finds the line paid.
    Since 1.4.2 a mark writes a transfer, one row per click."""
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    bob = login(client, "bob")

    def mark():
        return client.post(
            "/api/expenses/settlements/mark", json={"event_id": event_id, "to_user_id": founder_id},
            headers=auth_header(bob),
        )

    statuses = sorted(r.status_code for r in run_concurrently(mark, mark))
    assert statuses[0] == 200 and statuses[1] in (400, 409), statuses
    s = database.SessionLocal()
    try:
        rows = s.query(models.Transfer).filter_by(
            event_id=event_id, from_user_id=bob_id, to_user_id=founder_id,
        ).all()
        assert len(rows) == 1 and rows[0].amount_cents == 5000
    finally:
        s.close()
    assert _line(client, bob, event_id, bob_id, founder_id)["paid"] is True


def _logs(model, action):
    s = database.SessionLocal()
    try:
        return [
            {c: getattr(row, c) for c in ("user_id", "admin_id", "recipient_user_id", "description", "details")
             if hasattr(row, c)}
            for row in s.query(model).filter_by(action=action).order_by(model.id).all()
        ]
    finally:
        s.close()


def _mark(client, token, event_id, to_id, method="POST"):
    return client.request(
        method, "/api/expenses/settlements/mark",
        json={"event_id": event_id, "to_user_id": to_id}, headers=auth_header(token),
    )


def test_payment_sent_tells_the_creditor_and_is_audited(client):
    """"Payment sent" is the debtor's word alone: the creditor hears about it
    (and can say the money never came), and the audit log keeps it."""
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    assert _mark(client, login(client, "bob"), event_id, founder_id).status_code == 200

    [told] = _logs(models.ActivityLog, "transfer_recorded")
    assert told["user_id"] == bob_id and told["recipient_user_id"] == founder_id
    assert told["description"] == "says they sent you 50.00 € (Summer LAN)"
    [audit] = _logs(models.AuditLog, "settlement_recorded")
    assert audit["admin_id"] == bob_id
    assert audit["details"].startswith("payment sent: 50.00 € bob → founder (Summer LAN), dated ")


def test_reversing_payment_sent_is_audited_and_told_like_deleting_the_transfer(client):
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    bob = login(client, "bob")
    assert _mark(client, bob, event_id, founder_id).status_code == 200
    assert _mark(client, bob, event_id, founder_id, method="DELETE").status_code == 200

    [audit] = _logs(models.AuditLog, "transfer_deleted")
    assert audit["admin_id"] == bob_id
    assert audit["details"].startswith("50.00 € bob → founder (Summer LAN), dated ")
    [told] = _logs(models.ActivityLog, "transfer_deleted")
    assert told["user_id"] == bob_id and told["recipient_user_id"] == founder_id
    # Nothing left to reverse: no second trace.
    assert _mark(client, bob, event_id, founder_id, method="DELETE").status_code == 200
    assert len(_logs(models.AuditLog, "transfer_deleted")) == 1
    assert len(_logs(models.ActivityLog, "transfer_deleted")) == 1


def test_reversing_an_old_paid_flag_is_audited_and_told(client):
    founder_id = make_user("founder", role="admin")
    bob_id = make_user("bob")
    event_id = _seed_event_with_debt(founder_id, bob_id)
    s = database.SessionLocal()
    try:
        # A "paid" flag from before 1.3.4: no amount, no transfer.
        s.add(models.SettlementPayment(event_id=event_id, from_user_id=bob_id, to_user_id=founder_id))
        s.commit()
    finally:
        s.close()
    bob = login(client, "bob")
    assert _line(client, bob, event_id, bob_id, founder_id)["paid"] is True

    assert _mark(client, bob, event_id, founder_id, method="DELETE").status_code == 200
    assert _line(client, bob, event_id, bob_id, founder_id)["paid"] is False
    [audit] = _logs(models.AuditLog, "settlement_reversed")
    assert audit["admin_id"] == bob_id and audit["details"] == "paid flag reversed: bob → founder (Summer LAN)"
    [told] = _logs(models.ActivityLog, "transfer_deleted")
    assert told["recipient_user_id"] == founder_id
