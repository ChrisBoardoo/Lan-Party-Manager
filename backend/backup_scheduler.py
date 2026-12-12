import logging
import os
import tarfile
import tempfile
from datetime import datetime

from router_backup import DB_PATH, UPLOAD_DIR, _checkpoint_wal, _snapshot_db

logger = logging.getLogger(__name__)

BACKUP_DIR = os.path.abspath(os.getenv("BACKUP_DIR", "./data/backups"))
# Keep this modest by default — each snapshot includes the full uploads
# directory, and self-hosted installs (a Pi's SD card) have limited disk.
# Admins with room to spare can raise it via BACKUP_KEEP_COUNT.
KEEP_COUNT = int(os.getenv("BACKUP_KEEP_COUNT", "7"))


def run_scheduled_backup() -> None:
    """Daily snapshot of the SQLite db + uploads into BACKUP_DIR, keeping only
    the most recent KEEP_COUNT — the on-demand /api/backup/export download is
    great for "before I do something risky", but does nothing for the
    SD-card-dies-silently-between-manual-exports case a self-hosted Pi is
    actually exposed to. Runs from APScheduler (see main.py's _start_scheduler),
    so any exception here must be caught — an uncaught one would kill the
    scheduler thread and silently take the daily reminder job down with it.
    """
    tmp_path = None
    try:
        os.makedirs(BACKUP_DIR, exist_ok=True)
        _remove_leftovers()
        _checkpoint_wal()

        timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        path = os.path.join(BACKUP_DIR, f"lanparty_backup_{timestamp}.tar.gz")
        tmp_path = path + ".tmp"

        # Level 1: the archive is mostly photos and videos, which don't compress;
        # the default level 9 cost a Pi minutes of CPU for the same size (the
        # on-demand export uses level 0 for the same reason).
        with tarfile.open(tmp_path, mode="w:gz", compresslevel=1) as tar:
            if os.path.exists(DB_PATH):
                # A consistent snapshot, not the live file, and without the
                # cloud copy's remote and password (see _snapshot_db).
                fd, snapshot = tempfile.mkstemp(prefix="lanparty_snapshot_", suffix=".db", dir=BACKUP_DIR)
                os.close(fd)
                try:
                    _snapshot_db(snapshot, DB_PATH)
                    tar.add(snapshot, arcname="lanparty.db")
                finally:
                    os.remove(snapshot)
            if os.path.exists(UPLOAD_DIR):
                tar.add(UPLOAD_DIR, arcname="uploads")
        os.replace(tmp_path, path)  # atomic — a reader never sees a half-written archive

        _prune_old_backups()
        logger.info("Scheduled backup written: %s", path)
    except Exception:
        logger.exception("Scheduled backup failed")
        # A half-written archive is as big as a whole one: on a full disk it
        # would make every next night fail too.
        if tmp_path:
            _remove_quietly(tmp_path)


def _remove_quietly(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _remove_leftovers() -> None:
    """Archives a previous run never finished (the process was killed, the
    Pi lost power): nothing reads a .tmp, and pruning only counts .tar.gz."""
    for name in os.listdir(BACKUP_DIR):
        if name.startswith("lanparty_backup_") and name.endswith(".tar.gz.tmp"):
            _remove_quietly(os.path.join(BACKUP_DIR, name))


def _prune_old_backups() -> None:
    entries = sorted(
        (f for f in os.listdir(BACKUP_DIR) if f.startswith("lanparty_backup_") and f.endswith(".tar.gz")),
    )
    for stale in entries[:-KEEP_COUNT] if KEEP_COUNT > 0 else []:
        try:
            os.remove(os.path.join(BACKUP_DIR, stale))
        except OSError:
            pass
