import io
import struct
import zlib
from datetime import date, timedelta

from conftest import auth_header, login, make_user
from models import AppSetting, ChatMessage, LanEvent, UserAchievement
import xp


def _tiny_png_bytes() -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)
    raw = b"\x00\xff\x00\x00\xff\x00\x00\x00\x00\xff\x00\xff\x00\x00"
    idat = zlib.compress(raw)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _enable(db, *keys: str) -> None:
    for k in keys:
        row = db.query(AppSetting).filter(AppSetting.key == k).first()
        if row:
            row.value = "true"
        else:
            db.add(AppSetting(key=k, value="true"))
    db.commit()


def test_bingo_grid_claim_peer_vote_line_xp_and_recap(client, db):
    admin_id = make_user("bingo_admin", role="admin")
    p1 = make_user("bingo_p1")
    p2 = make_user("bingo_p2")
    p3 = make_user("bingo_p3")

    admin_hdrs = auth_header(login(client, "bingo_admin"))
    p1_hdrs = auth_header(login(client, "bingo_p1"))
    p2_hdrs = auth_header(login(client, "bingo_p2"))
    p3_hdrs = auth_header(login(client, "bingo_p3"))

    today = date.today()
    ev = LanEvent(title="Bingo LAN", start_date=today, end_date=today + timedelta(days=2), created_by=admin_id)
    db.add(ev)
    db.commit()

    # Off by default -> 404
    assert client.get(f"/api/bingo/event/{ev.id}", headers=p1_hdrs).status_code == 404

    _enable(db, "bingo_enabled", "xp_enabled", "achievements_enabled", "recap_enabled")

    gen = client.post(
        f"/api/bingo/event/{ev.id}/generate",
        headers=admin_hdrs,
        json={"grid_size": 3, "lang": "fr", "custom_labels": [f"Cell {i}" for i in range(9)]},
    )
    assert gen.status_code == 200
    grid = gen.json()
    assert grid["grid_size"] == 3
    assert len(grid["cells"]) == 9

    # Claim row 0 cells (positions 0, 1, 2): first with photo proof, others note-only
    c0, c1, c2 = grid["cells"][0]["id"], grid["cells"][1]["id"], grid["cells"][2]["id"]
    claim0 = client.post(
        f"/api/bingo/cells/{c0}/claim",
        headers=p1_hdrs,
        files={"file": ("proof.png", io.BytesIO(_tiny_png_bytes()), "image/png")},
        data={"note": "Caught red handed"},
    )
    assert claim0.status_code == 200
    assert claim0.json()["cells"][0]["status"] == "pending"
    assert claim0.json()["cells"][0]["media_url"] is not None

    # Self-vote blocked
    assert client.post(f"/api/bingo/cells/{c0}/vote", headers=p1_hdrs).status_code == 400
    # 1st peer vote -> stays pending
    v1 = client.post(f"/api/bingo/cells/{c0}/vote", headers=p2_hdrs)
    assert v1.status_code == 200
    assert v1.json()["cells"][0]["status"] == "pending"
    assert v1.json()["cells"][0]["votes_count"] == 1
    # Duplicate vote rejected
    assert client.post(f"/api/bingo/cells/{c0}/vote", headers=p2_hdrs).status_code == 409
    # 2nd peer vote -> validated!
    v2 = client.post(f"/api/bingo/cells/{c0}/vote", headers=p3_hdrs)
    assert v2.status_code == 200
    assert v2.json()["cells"][0]["status"] == "validated"

    # Complete remaining cells in row 0 (positions 1 & 2) using admin force-validate
    for cid in (c1, c2):
        assert client.post(f"/api/bingo/cells/{cid}/claim", headers=p1_hdrs, data={"note": "gg"}).status_code == 200
        res = client.post(f"/api/bingo/cells/{cid}/vote", headers=admin_hdrs, json={"force": True})
        assert res.status_code == 200

    final_grid = client.get(f"/api/bingo/event/{ev.id}", headers=p1_hdrs).json()
    assert len(final_grid["completed_lines"]) == 1
    assert final_grid["completed_lines"][0] == [0, 1, 2]

    # Check Craving Chat announcement for completed line
    chat_msgs = db.query(ChatMessage).filter(ChatMessage.event_id == ev.id).all()
    assert any("BINGO" in (m.content or "") for m in chat_msgs)

    # Check XP: 3 validated cells * 25 + 1 line bonus * 50 = 125 XP (+ achievement #94 = 50 XP)
    xp.invalidate_ledger()
    p1_xp = xp.user_xp(db, p1)
    bingo_line = next((line for line in p1_xp.breakdown if line.code == "bingo"), None)
    assert bingo_line is not None
    assert bingo_line.count == 3
    assert bingo_line.xp == 3 * xp.BINGO_CELL_XP + xp.BINGO_LINE_BONUS_XP

    # Achievement #94 unlocked
    ach = db.query(UserAchievement).filter(
        UserAchievement.user_id == p1, UserAchievement.code == "bingo_first_line"
    ).first()
    assert ach is not None

    # Recap includes bingo stats
    recap_res = client.get(f"/api/recap/{ev.id}", headers=p1_hdrs)
    assert recap_res.status_code == 200
    assert recap_res.json()["bingo"] == {
        "grid_size": 3,
        "validated_count": 3,
        "total_cells": 9,
        "lines_completed": 1,
        "top_claimer": {
            "user_id": p1,
            "username": "bingo_p1",
            "avatar_url": None,
            "count": 3,
        },
    }

    # Admin reject resets a cell cleanly back to open
    rej = client.post(f"/api/bingo/cells/{c2}/reject", headers=admin_hdrs)
    assert rej.status_code == 200
    assert rej.json()["cells"][2]["status"] == "open"
