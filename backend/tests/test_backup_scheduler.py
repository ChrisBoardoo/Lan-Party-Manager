"""The nightly backup job (backup_scheduler.run_scheduled_backup).

Never tested until 1.4.1 (Q-12 of the 2026-10-20 review). Pinned here: the
archive holds a consistent database snapshot (the rows still in the -wal file
included — Q-4) and the uploads tree, without the cloud copy's remote and
password, it's written atomically, and only KEEP_COUNT archives are kept.
"""
import io
import os
import sqlite3
import tarfile
import time

import backup_scheduler


def _real_db(path, rows=300):
    conn = sqlite3.connect(str(path))
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("CREATE TABLE rows(id INTEGER PRIMARY KEY, payload TEXT)")
    conn.executemany("INSERT INTO rows(payload) VALUES (?)", [(f"row {i}",) for i in range(rows)])
    conn.commit()
    return conn  # kept open so nothing checkpoints the -wal file


def _env(tmp_path, monkeypatch, keep=7):
    db = tmp_path / "data" / "lanparty.db"
    db.parent.mkdir()
    keeper = _real_db(db)
    uploads = tmp_path / "uploads" / "media"
    uploads.mkdir(parents=True)
    (uploads / "photo.webp").write_bytes(b"img" * 100)
    backups = tmp_path / "data" / "backups"
    monkeypatch.setattr(backup_scheduler, "DB_PATH", str(db))
    monkeypatch.setattr(backup_scheduler, "UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setattr(backup_scheduler, "BACKUP_DIR", str(backups))
    monkeypatch.setattr(backup_scheduler, "KEEP_COUNT", keep)
    return keeper, backups


def _archives(backups):
    return sorted(f for f in os.listdir(backups) if f.endswith(".tar.gz"))


def test_the_nightly_archive_holds_a_consistent_snapshot_and_the_uploads(tmp_path, monkeypatch):
    keeper, backups = _env(tmp_path, monkeypatch)
    backup_scheduler.run_scheduled_backup()
    names = _archives(backups)
    assert len(names) == 1 and names[0].startswith("lanparty_backup_")
    assert not [f for f in os.listdir(backups) if f.endswith(".tmp") or f.startswith("lanparty_snapshot_")]
    with tarfile.open(os.path.join(backups, names[0]), mode="r:gz") as tar:
        members = sorted(m.name for m in tar.getmembers())
        assert members == ["lanparty.db", "uploads", "uploads/media", "uploads/media/photo.webp"]
        restored = tmp_path / "restored.db"
        restored.write_bytes(tar.extractfile("lanparty.db").read())
    conn = sqlite3.connect(str(restored))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT count(*) FROM rows").fetchone()[0] == 300  # -wal rows included
    finally:
        conn.close()
        keeper.close()


PASSWORD = "correct horse battery staple"


def _cloud_settings(conn):
    """app_settings as cloud_backup leaves them, plus an earlier remote in the
    page's free space: written by an SQLite without secure_delete (Debian's
    has it on, not every build), then rewritten longer, as a token refresh
    can. Clearing the current values alone leaves that one where it lies (the
    free space next to it isn't touched): only rebuilding the copy drops it."""
    conn.execute("PRAGMA secure_delete = OFF")
    conn.execute(
        "CREATE TABLE app_settings(id INTEGER PRIMARY KEY, key VARCHAR UNIQUE NOT NULL, value TEXT, updated_at DATETIME)"
    )
    conn.executemany("INSERT INTO app_settings(key, value) VALUES (?, ?)", [
        ("cloud_backup_remote", "[lpm]\ntype = drive\nscope = drive.file\ntoken = OLD-REFRESH-TOKEN" + "." * 300),
        ("site_name", "LAN"),
        ("cloud_backup_password", PASSWORD),
        ("cloud_backup_enabled", "true"),
        ("cloud_backup_path", "Backups/LPM"),
    ])
    conn.commit()
    conn.execute(
        "UPDATE app_settings SET value = ? WHERE key = 'cloud_backup_remote'",
        ("[lpm]\ntype = drive\nscope = drive.file\ntoken = NEW-REFRESH-TOKEN" + "." * 400,),
    )
    conn.commit()


def test_the_nightly_archive_leaves_the_cloud_copy_secrets_behind(tmp_path, monkeypatch):
    keeper, backups = _env(tmp_path, monkeypatch)
    _cloud_settings(keeper)
    backup_scheduler.run_scheduled_backup()
    (name,) = _archives(backups)
    assert not [f for f in os.listdir(backups) if f.startswith("lanparty_snapshot_")]
    with tarfile.open(os.path.join(backups, name), mode="r:gz") as tar:
        raw = tar.extractfile("lanparty.db").read()
    for secret in (b"OLD-REFRESH-TOKEN", b"NEW-REFRESH-TOKEN", PASSWORD.encode()):
        assert secret not in raw  # not even in the file's free space

    restored = tmp_path / "restored.db"
    restored.write_bytes(raw)
    conn = sqlite3.connect(str(restored))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert dict(conn.execute("SELECT key, value FROM app_settings")) == {
            "cloud_backup_remote": None,
            "site_name": "LAN",
            "cloud_backup_password": None,
            "cloud_backup_enabled": "false",
            "cloud_backup_path": "Backups/LPM",
        }
        assert conn.execute("SELECT count(*) FROM rows").fetchone()[0] == 300  # the rest as it was
    finally:
        conn.close()
    live = dict(keeper.execute("SELECT key, value FROM app_settings"))
    assert live["cloud_backup_password"] == PASSWORD and live["cloud_backup_enabled"] == "true"
    assert "NEW-REFRESH-TOKEN" in live["cloud_backup_remote"]
    keeper.close()


def test_a_copy_that_cannot_be_cleared_is_not_archived(tmp_path, monkeypatch, caplog):
    keeper, backups = _env(tmp_path, monkeypatch)
    _cloud_settings(keeper)
    # Stands in for whatever stops the UPDATE on the copy (a full disk…).
    keeper.execute(
        "CREATE TRIGGER app_settings_frozen BEFORE UPDATE ON app_settings BEGIN SELECT RAISE(ABORT, 'frozen'); END"
    )
    keeper.commit()
    backup_scheduler.run_scheduled_backup()
    assert _archives(backups) == []
    assert not [f for f in os.listdir(backups) if f.startswith("lanparty_snapshot_")]
    assert any("Scheduled backup failed" in r.message for r in caplog.records)
    keeper.close()


def test_only_keep_count_archives_survive(tmp_path, monkeypatch):
    keeper, backups = _env(tmp_path, monkeypatch, keep=2)
    backups.mkdir(parents=True)
    for stamp in ("20260101_030000", "20260102_030000", "20260103_030000"):
        (backups / f"lanparty_backup_{stamp}.tar.gz").write_bytes(b"old")
    (backups / "unrelated.txt").write_bytes(b"keep me")
    backup_scheduler.run_scheduled_backup()
    names = _archives(backups)
    assert len(names) == 2 and names[0] == "lanparty_backup_20260103_030000.tar.gz"
    assert names[1] > names[0]  # the new one, newest
    assert (backups / "unrelated.txt").exists()
    keeper.close()


def test_a_failure_is_logged_not_raised(tmp_path, monkeypatch, caplog):
    """The job runs in APScheduler's thread: an exception there would kill the
    scheduler and the daily reminders with it."""
    keeper, backups = _env(tmp_path, monkeypatch)
    monkeypatch.setattr(backup_scheduler, "BACKUP_DIR", str(tmp_path / "data" / "lanparty.db" / "impossible"))
    backup_scheduler.run_scheduled_backup()  # must not raise
    assert any("Scheduled backup failed" in r.message for r in caplog.records)
    keeper.close()


def test_a_failed_archive_leaves_no_half_written_file(tmp_path, monkeypatch):
    """A .tmp is as big as an archive and nothing prunes it: on a full disk it
    would make every next night fail too."""
    keeper, backups = _env(tmp_path, monkeypatch)

    def no_room(*args, **kwargs):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(backup_scheduler, "_snapshot_db", no_room)
    backup_scheduler.run_scheduled_backup()
    assert os.listdir(backups) == []
    keeper.close()


def test_a_run_clears_what_a_killed_one_left(tmp_path, monkeypatch):
    keeper, backups = _env(tmp_path, monkeypatch)
    backups.mkdir()
    (backups / "lanparty_backup_20260101_030000.tar.gz.tmp").write_bytes(b"half")
    (backups / "notes.txt").write_text("not ours")
    backup_scheduler.run_scheduled_backup()
    assert sorted(f for f in os.listdir(backups) if not f.endswith(".tar.gz")) == ["notes.txt"]
    assert len(_archives(backups)) == 1
    keeper.close()


def test_a_late_job_still_runs():
    """APScheduler skips a job more than a second late unless told otherwise:
    the 03:00 archive and the 10:00 reminders must survive a busy Pi."""
    from apscheduler.schedulers.background import BackgroundScheduler
    from apscheduler.triggers.cron import CronTrigger

    import main

    scheduler = BackgroundScheduler(job_defaults=main.SCHEDULER_JOB_DEFAULTS)
    scheduler.start(paused=True)
    try:
        job = scheduler.add_job(lambda: None, CronTrigger(hour=3, minute=0))
        assert job.misfire_grace_time == 3600 and job.coalesce is True
    finally:
        scheduler.shutdown(wait=False)
