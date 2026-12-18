import io
import struct
import zlib

from conftest import auth_header, login, make_user
from models import AppSetting, UserAchievement


def _tiny_png_bytes() -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)
    raw = b"\x00\xff\x00\x00\xff\x00\x00\x00\x00\xff\x00\xff\x00\x00"
    idat = zlib.compress(raw)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _enable_kiosk(db, token: str = "kiosk-secret-token") -> None:
    for k, v in (("kiosk_enabled", "true"), ("kiosk_token", token), ("achievements_enabled", "true")):
        row = db.query(AppSetting).filter(AppSetting.key == k).first()
        if row:
            row.value = v
        else:
            db.add(AppSetting(key=k, value=v))
    db.commit()


def test_flash_kiosk_upload_cooldown_and_purge_on_delete(client, db):
    uid = make_user("flasher")
    headers = auth_header(login(client, "flasher"))

    # Kiosk disabled -> 404
    res_off = client.post(
        "/api/media/upload",
        headers=headers,
        files={"file": ("shot.png", io.BytesIO(_tiny_png_bytes()), "image/png")},
        data={"flash_kiosk": "true", "caption": "Early"},
    )
    assert res_off.status_code == 404

    _enable_kiosk(db)
    res_ok = client.post(
        "/api/media/upload",
        headers=headers,
        files={"file": ("shot.png", io.BytesIO(_tiny_png_bytes()), "image/png")},
        data={"flash_kiosk": "true", "caption": "Clutch!"},
    )
    assert res_ok.status_code == 200
    media_id = res_ok.json()["id"]

    # Achievement #92 unlocked
    ach = db.query(UserAchievement).filter(
        UserAchievement.user_id == uid,
        UserAchievement.code == "kiosk_first_flash",
    ).first()
    assert ach is not None

    # Kiosk summary returns flash_event
    summary = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": "kiosk-secret-token"})
    assert summary.status_code == 200
    fe = summary.json()["flash_event"]
    assert fe is not None
    assert fe["media_id"] == media_id
    assert fe["caption"] == "Clutch!"
    assert fe["triggered_by"] == "flasher"

    # Cooldown rejects a second immediate Flash Kiosk upload
    res_429 = client.post(
        "/api/media/upload",
        headers=headers,
        files={"file": ("shot2.png", io.BytesIO(_tiny_png_bytes()), "image/png")},
        data={"flash_kiosk": "true"},
    )
    assert res_429.status_code == 429

    # Deleting the flashed media clears flash_event immediately
    res_del = client.delete(f"/api/media/{media_id}", headers=headers)
    assert res_del.status_code == 200
    summary_after = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": "kiosk-secret-token"})
    assert summary_after.status_code == 200
    assert summary_after.json()["flash_event"] is None
