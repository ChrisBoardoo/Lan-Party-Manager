"""Off-site copy of the instance's data, to the admin's own cloud storage.

0.6b of the 1.6.0 roadmap. The nightly archive (backup_scheduler.py) sits on
the same SD card as the database; this sends a copy elsewhere, through rclone
(one mechanism for Google Drive, Dropbox, OneDrive, WebDAV/Nextcloud, S3…):

* **The admin's own storage, connected on their own PC.** `rclone config
  create lpm drive scope=drive.file` there, then `rclone config show lpm`
  pasted in Settings. No OAuth app to register, nothing run through a third
  party. `drive.file` limits the token to the files rclone itself created.
* **Encrypted before it leaves** (rclone crypt, the admin's password): the
  data holds emails, password hashes, Discord/SMTP secrets and every photo.
  LPM promises no cloud; sending is an explicit choice of the admin.
* **What goes up**: the database every night (a snapshot, gzipped, ~1 MB,
  kept `keep_days` remotely), and `uploads/` by addition only — new files are
  sent, nothing is ever deleted remotely (a photo deleted by mistake, or by
  someone who shouldn't have, is still there).
* **Light on the Pi**, which shares its RAM with other services: one transfer
  at a time, small buffers and upload chunks, a soft memory limit for the Go
  runtime, rclone's log read line by line, and one run at a time.

The pasted remote is restricted to known storage types, and options that run
a command (`ssh`, `*_command`) are refused: an admin account must not become
a shell in the container. So are options that borrow the server's own
identity (`env_auth`, `use_msi`…) or name a local file (`*_file`…), and a
Google Drive remote needs `scope = drive.file`. The remote and the password
are never sent back to the browser (router_cloud_backup.py), and no copy of
the database carries them, this one included (router_backup._snapshot_db).
"""
from __future__ import annotations

import configparser
import gzip
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from activity import add_activity
from database import SessionLocal
from models import AppSetting, User
from router_backup import DB_PATH, UPLOAD_DIR, _checkpoint_wal, _snapshot_db

logger = logging.getLogger(__name__)

RCLONE_BIN = os.getenv("RCLONE_BIN", "rclone")

# app_settings keys. Deliberately not in router_settings.ALLOWED_KEYS: the
# generic settings API would list the remote's token and the password to the
# browser, and write them without the checks below. A new secret here goes
# into router_backup.SNAPSHOT_SETTINGS too, which keeps them out of every copy
# of the database.
KEY_ENABLED = "cloud_backup_enabled"
KEY_REMOTE = "cloud_backup_remote"
KEY_PASSWORD = "cloud_backup_password"
KEY_PATH = "cloud_backup_path"
KEY_KEEP_DAYS = "cloud_backup_keep_days"
KEY_STATUS = "cloud_backup_status"

DEFAULT_PATH = "LPM"
DEFAULT_KEEP_DAYS = 30
MAX_KEEP_DAYS = 3650
MIN_PASSWORD_LEN = 12
MAX_PASSWORD_LEN = 256
MAX_REMOTE_CHARS = 16_000

# Storage types an admin may connect. Wrappers (crypt, alias, union, combine,
# chunker…) and `local` are left out: the crypt layer is LPM's own, and a
# "remote" pointing back into the container's disk isn't off-site.
ALLOWED_TYPES = frozenset({
    "azureblob", "b2", "box", "drive", "dropbox", "ftp", "gcs", "hidrive", "jottacloud",
    "koofr", "mega", "onedrive", "opendrive", "pcloud", "protondrive", "s3", "seafile",
    "sftp", "smb", "swift", "webdav", "yandex", "zoho",
})
# Options that make rclone run a program (sftp's `ssh`, webdav's
# `bearer_token_command`, sftp's `md5sum_command`…): refused.
_FORBIDDEN_KEYS = frozenset({"ssh"})
_FORBIDDEN_SUFFIX = "_command"
# Options that make rclone use the identity of the machine it runs on rather
# than the credentials pasted: a cloud VM's metadata server or managed
# identity, the Azure CLI's login, an SSH agent, a Kerberos ticket. With an
# `endpoint` of the admin's choosing, the host's own cloud account would go
# there. Refused unless switched off (`rclone config` writes `env_auth = false`
# in S3 remotes).
_AMBIENT_KEYS = frozenset({"env_auth", "use_msi", "use_az", "key_use_agent", "use_kerberos"})
_AMBIENT_PREFIX = "msi_"  # azureblob's msi_object_id, msi_client_id, msi_mi_res_id
_OFF_VALUES = frozenset({"", "false", "0", "f"})
# Options naming a file, a socket or a ticket cache: rclone would read it from
# the container, not from the PC the remote was made on. Each has an inline
# form (`key_pem`, `service_account_credentials`, `config_credentials`…).
# Refused unless empty (`rclone config` writes `service_account_file =`).
_LOCAL_SUFFIXES = ("_file", "_path", "_socket", "_ccache")
# Google Drive: the token limited to the files rclone itself created, never
# the whole Drive (rclone's default when no scope is given).
_DRIVE_SCOPE = "drive.file"
_KEY_RE = re.compile(r"^[a-z0-9_]{1,64}$")
_NAME_RE = re.compile(r"^[A-Za-z0-9_.\- ]{1,64}$")
# A folder under the remote ("LPM", "Backups/LPM", "bucket/LPM" for S3).
_PATH_RE = re.compile(r"^[A-Za-z0-9 _.\-]+(/[A-Za-z0-9 _.\-]+)*$")

# Memory first (the Pi runs other services, and a LAN is when it's busiest):
# one file at a time, no read-ahead, one checker, and small upload chunks for
# the backends that hold a whole chunk in RAM (Dropbox's default is 48 MB,
# B2's 96 MB). Measured 2026-11-08 on amd64 Linux (the built image, 151 files /
# 362 MB, encrypted, to WebDAV): private memory 27 MB with these flags and
# _RCLONE_ENV, against 41-45 MB with --buffer-size 1M --use-mmap --checkers 2
# and a 96 MiB limit — same duration. About 47 MB more are the binary's own
# pages (shared, reclaimable). Not yet measured on the Pi (arm64).
_COMMON_FLAGS = [
    "--use-json-log", "--log-level", "INFO", "--stats", "0",
    "--transfers", "1", "--checkers", "1",
    "--buffer-size", "0",
    "--drive-chunk-size", "8M",
    "--dropbox-chunk-size", "8M",
    "--onedrive-chunk-size", "5M",
    "--s3-chunk-size", "5M", "--s3-upload-concurrency", "1",
    "--b2-chunk-size", "5M", "--b2-upload-concurrency", "1",
    "--azureblob-chunk-size", "4M", "--azureblob-upload-concurrency", "1",
    "--retries", "3", "--low-level-retries", "5",
    "--contimeout", "30s", "--timeout", "5m",
]
# Go runtime: a soft heap limit and an eager GC (the measure above: 27 MB
# private at 32 MiB / GOGC 20, 35 MB at 40 MiB, same speed). Soft: Go caps
# the GC's CPU share rather than fail, so a bigger heap only runs slower.
_RCLONE_ENV = {"GOMEMLIMIT": "32MiB", "GOGC": "20"}

# How long one rclone call may take. The first upload of a few GB of photos
# over a home connection is the long one; later runs only send what's new.
_UPLOAD_TIMEOUT_S = 6 * 3600
_SHORT_TIMEOUT_S = 120

_REMOTE = "lpmremote"
_CRYPT = "lpmcrypt"

_run_lock = threading.Lock()


class CloudBackupError(ValueError):
    """A configuration the admin has to fix (shown to them as is)."""


# ── Configuration ─────────────────────────────────────────────────────────────

@dataclass
class Remote:
    name: str
    type: str
    options: dict[str, str] = field(default_factory=dict)

    def to_text(self) -> str:
        lines = [f"[{self.name}]", f"type = {self.type}"]
        lines += [f"{k} = {v}" for k, v in self.options.items()]
        return "\n".join(lines) + "\n"


def _ini_parser() -> configparser.ConfigParser:
    parser = configparser.ConfigParser(
        interpolation=None, delimiters=("=",), strict=True, empty_lines_in_values=False,
        comment_prefixes=("#", ";"), inline_comment_prefixes=None, default_section="\x00none",
    )
    parser.optionxform = str  # rclone keys are case-sensitive
    return parser


def parse_remote(text: str) -> Remote:
    """The one rclone remote the admin pasted (the output of `rclone config
    show <name>`), checked: a known storage type, no option that runs a
    program, nothing that isn't a plain `key = value`."""
    text = (text or "").strip()
    if not text:
        raise CloudBackupError("Paste the output of `rclone config show <name>`.")
    if len(text) > MAX_REMOTE_CHARS:
        raise CloudBackupError("This rclone configuration is too long.")
    parser = _ini_parser()
    try:
        parser.read_string(text)
    except configparser.Error:
        raise CloudBackupError("Not an rclone configuration: paste the output of `rclone config show <name>`.")
    sections = parser.sections()
    if len(sections) != 1:
        raise CloudBackupError("Paste exactly one rclone remote (one [name] block).")
    name = sections[0].strip()
    if not _NAME_RE.match(name):
        raise CloudBackupError("The remote's name may only use letters, digits, spaces, dots, dashes and underscores.")
    items = dict(parser.items(sections[0]))
    remote_type = (items.pop("type", "") or "").strip()
    if remote_type not in ALLOWED_TYPES:
        raise CloudBackupError(
            f"Storage type {remote_type or '(none)'!r} isn't supported here. "
            f"Supported: {', '.join(sorted(ALLOWED_TYPES))}."
        )
    options: dict[str, str] = {}
    for key, value in items.items():
        if not _KEY_RE.match(key):
            raise CloudBackupError(f"Unexpected option {key!r} in the rclone configuration.")
        _check_option(key.lower(), value.strip())
        if any(c in value for c in "\r\n\x00"):
            raise CloudBackupError(f"Option {key!r} spans several lines.")
        options[key] = value.strip()
    if remote_type == "drive" and options.get("scope") != _DRIVE_SCOPE:
        raise CloudBackupError(
            f"A Google Drive remote needs scope = {_DRIVE_SCOPE}, which limits its token to the files rclone "
            f"creates: connect it again with `rclone config create lpm drive scope={_DRIVE_SCOPE}`."
        )
    return Remote(name=name, type=remote_type, options=options)


def _check_option(key: str, value: str) -> None:
    if key in _FORBIDDEN_KEYS or key.endswith(_FORBIDDEN_SUFFIX):
        raise CloudBackupError(f"Option {key!r} runs a program: not allowed here.")
    if (key in _AMBIENT_KEYS and value.lower() not in _OFF_VALUES) or (key.startswith(_AMBIENT_PREFIX) and value):
        raise CloudBackupError(
            f"Option {key!r} makes rclone use this server's own identity, not the credentials pasted: "
            "not allowed here."
        )
    if key.endswith(_LOCAL_SUFFIXES) and value:
        raise CloudBackupError(
            f"Option {key!r} names a file on this server, not on your PC: use its inline form instead "
            "(key_pem, service_account_credentials…)."
        )


def check_path(path: str) -> str:
    path = (path or "").strip().strip("/")
    if not path or len(path) > 200 or not _PATH_RE.match(path) or ".." in path.split("/"):
        raise CloudBackupError(
            "The folder may only use letters, digits, spaces, dots, dashes and underscores, with / between levels."
        )
    return path


def check_password(password: str) -> str:
    if not (MIN_PASSWORD_LEN <= len(password) <= MAX_PASSWORD_LEN):
        raise CloudBackupError(f"The encryption password needs {MIN_PASSWORD_LEN} to {MAX_PASSWORD_LEN} characters.")
    if any(ord(c) < 32 for c in password):
        raise CloudBackupError("The encryption password can't contain control characters.")
    return password


def check_keep_days(days: int) -> int:
    if not (1 <= days <= MAX_KEEP_DAYS):
        raise CloudBackupError(f"Keep between 1 and {MAX_KEEP_DAYS} days of database copies.")
    return days


def _get(db: Session, key: str) -> Optional[str]:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    return row.value if row else None


def _put(db: Session, key: str, value: Optional[str]) -> None:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))


@dataclass
class Config:
    enabled: bool
    remote: Optional[Remote]
    password: Optional[str]
    path: str
    keep_days: int

    @property
    def complete(self) -> bool:
        return self.remote is not None and bool(self.password)


def load_config(db: Session) -> Config:
    raw_remote = _get(db, KEY_REMOTE)
    remote = None
    if raw_remote:
        try:
            remote = parse_remote(raw_remote)
        except CloudBackupError:
            logger.warning("Stored cloud backup remote no longer parses; treated as not configured")
    raw_path = _get(db, KEY_PATH)
    path = DEFAULT_PATH
    enabled = _get(db, KEY_ENABLED) == "true"
    if raw_path:
        try:
            path = check_path(raw_path)
        except CloudBackupError:
            logger.warning("Stored cloud backup path is invalid; treated as not configured")
            remote = None
            enabled = False
    try:
        keep = check_keep_days(int(_get(db, KEY_KEEP_DAYS) or DEFAULT_KEEP_DAYS))
    except (ValueError, CloudBackupError):
        keep = DEFAULT_KEEP_DAYS
    return Config(
        enabled=enabled,
        remote=remote,
        password=_get(db, KEY_PASSWORD) or None,
        path=path,
        keep_days=keep,
    )


def save_config(
    db: Session,
    *,
    enabled: Optional[bool] = None,
    remote_text: Optional[str] = None,
    password: Optional[str] = None,
    path: Optional[str] = None,
    keep_days: Optional[int] = None,
) -> list[str]:
    """Apply an admin's change; the audit details of what changed (never a
    secret). Raises CloudBackupError, nothing written, on a bad value."""
    current = load_config(db)
    changes: list[str] = []
    new_remote = parse_remote(remote_text) if remote_text else None
    new_path = check_path(path) if path is not None else None
    new_password = check_password(password) if password else None
    new_keep = check_keep_days(keep_days) if keep_days is not None else None

    target_path = new_path or current.path
    if new_password and current.password and new_password != current.password and target_path == current.path:
        # Two keys in one folder: the old copies would turn unreadable with
        # the new password, and a restore would mix them up.
        raise CloudBackupError(
            "A new encryption password needs a new folder: the copies already sent stay readable only with the old one."
        )
    will_have_remote = new_remote is not None or current.remote is not None
    will_have_password = bool(new_password or current.password)
    if enabled and not (will_have_remote and will_have_password):
        raise CloudBackupError("Connect a storage and set an encryption password before switching cloud backup on.")

    if new_remote is not None:
        _put(db, KEY_REMOTE, new_remote.to_text())
        changes.append(f"remote={new_remote.type}")
    if new_password and new_password != current.password:
        _put(db, KEY_PASSWORD, new_password)
        changes.append("password=changed")
    if new_path is not None and new_path != current.path:
        _put(db, KEY_PATH, new_path)
        changes.append(f"path={new_path}")
    if new_keep is not None and new_keep != current.keep_days:
        _put(db, KEY_KEEP_DAYS, str(new_keep))
        changes.append(f"keep_days={new_keep}")
    if enabled is not None and enabled != current.enabled:
        _put(db, KEY_ENABLED, "true" if enabled else "false")
        changes.append(f"enabled={'true' if enabled else 'false'}")
    return changes


def forget_config(db: Session) -> None:
    """Disconnect: the remote, the password and the switch go; the folder,
    the retention and the last status stay (they say where the copies are)."""
    for key in (KEY_REMOTE, KEY_PASSWORD):
        _put(db, key, None)
    _put(db, KEY_ENABLED, "false")


def load_status(db: Session) -> Optional[dict]:
    raw = _get(db, KEY_STATUS)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return None


def is_running() -> bool:
    return _run_lock.locked()


_version_cache: dict[str, Optional[str]] = {}


def rclone_version() -> Optional[str]:
    """`rclone v1.75.2`, or None when rclone isn't installed (an instance run
    from source without it: the feature then says so instead of failing)."""
    if RCLONE_BIN not in _version_cache:
        try:
            out = subprocess.run(
                [RCLONE_BIN, "version"], capture_output=True, text=True, timeout=20, check=False
            ).stdout
            _version_cache[RCLONE_BIN] = out.splitlines()[0].strip() if out else None
        except (OSError, subprocess.SubprocessError):
            _version_cache[RCLONE_BIN] = None
    return _version_cache[RCLONE_BIN]


# ── Running rclone ────────────────────────────────────────────────────────────

class RcloneFailed(Exception):
    pass


@dataclass
class _Result:
    files: int = 0
    bytes: int = 0
    errors: deque = field(default_factory=lambda: deque(maxlen=3))


def _env(workdir: str) -> dict[str, str]:
    # A small, explicit environment: the lpm user has no home directory, and
    # nothing from the container's environment should reach rclone (an
    # RCLONE_* variable there would change what this runs).
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": workdir,
        "XDG_CACHE_HOME": workdir,
        "XDG_CONFIG_HOME": workdir,
        "TMPDIR": workdir,
        **_RCLONE_ENV,
    }
    if "SYSTEMROOT" in os.environ:  # Windows (local runs): Go needs it for networking
        env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
    return env


def _obscure(password: str, workdir: str) -> str:
    """rclone keeps the crypt password in its config "obscured" (a reversible
    encoding, not a protection): let rclone do it, through stdin, never argv."""
    proc = subprocess.run(
        [RCLONE_BIN, "obscure", "-"], input=password, capture_output=True, text=True,
        encoding="utf-8", timeout=_SHORT_TIMEOUT_S, env=_env(workdir), check=False,
    )
    obscured = proc.stdout.strip()
    if proc.returncode != 0 or not obscured:
        raise RcloneFailed("rclone could not prepare the encryption password")
    return obscured


def _no_ini_breaks(value: str, what: str) -> str:
    if "\n" in value or "\r" in value or "\x00" in value:
        raise CloudBackupError(f"{what} contains an invalid newline or control character")
    return value


def _write_config(workdir: str, cfg: Config) -> str:
    safe_path = _no_ini_breaks(check_path(cfg.path), "folder path")
    obscured = _no_ini_breaks(_obscure(cfg.password, workdir), "obscured password")
    remote_type = _no_ini_breaks(cfg.remote.type, "remote type")
    safe_opts = {
        _no_ini_breaks(str(k), "remote option key"): _no_ini_breaks(str(v), "remote option")
        for k, v in cfg.remote.options.items()
    }
    remote = Remote(name=_REMOTE, type=remote_type, options=safe_opts)
    text = remote.to_text() + "\n" + "\n".join([
        f"[{_CRYPT}]",
        "type = crypt",
        f"remote = {_REMOTE}:{safe_path}",
        f"password = {obscured}",
        "filename_encryption = standard",
        "directory_name_encryption = true",
    ]) + "\n"
    path = os.path.join(workdir, "rclone.conf")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    return path


def _rclone(args: list[str], config_path: str, workdir: str, timeout: int) -> _Result:
    """Run one rclone command and read its JSON log as it comes (a first
    upload of thousands of photos logs a line per file: never held whole)."""
    cmd = [RCLONE_BIN, *args, "--config", config_path, *_COMMON_FLAGS]
    result = _Result()
    try:
        proc = subprocess.Popen(
            cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", env=_env(workdir),
        )
    except OSError as e:
        raise RcloneFailed(f"rclone could not start ({e.strerror or e})")
    timed_out = threading.Event()

    def _stop():
        timed_out.set()
        proc.kill()

    watchdog = threading.Timer(timeout, _stop)
    watchdog.daemon = True
    watchdog.start()
    try:
        for line in proc.stderr:
            _read_log_line(line, result)
        proc.wait()
    finally:
        watchdog.cancel()
    if timed_out.is_set():
        raise RcloneFailed(f"rclone was stopped after {timeout // 60} min")
    if proc.returncode != 0:
        raise RcloneFailed("; ".join(result.errors) or f"rclone exited with code {proc.returncode}")
    return result


def _read_log_line(line: str, result: _Result) -> None:
    try:
        entry = json.loads(line)
    except ValueError:
        text = line.strip()
        if text:
            result.errors.append(text[:300])
        return
    if not isinstance(entry, dict):
        return
    level = entry.get("level")
    msg = str(entry.get("msg", ""))
    if level == "info" and msg.startswith("Copied (") and not msg.startswith("Copied (server-side"):
        result.files += 1
        try:
            result.bytes += int(entry.get("size") or 0)
        except (TypeError, ValueError):
            pass
    elif level in ("error", "critical", "fatal"):
        obj = entry.get("object")
        result.errors.append((f"{obj}: {msg}" if obj else msg)[:300])


def _gzip_snapshot(workdir: str) -> str:
    """A consistent copy of the database, gzipped (~1 MB for the crew's), in
    chunks: never read whole into memory. Like every copy, it holds neither
    the remote nor the password (_snapshot_db): restoring it needs both
    anyway, to fetch and decrypt it, and they're pasted again afterwards."""
    _checkpoint_wal()
    snapshot = os.path.join(workdir, "lanparty.db")
    _snapshot_db(snapshot, DB_PATH)
    out = os.path.join(workdir, "lanparty.db.gz")
    with open(snapshot, "rb") as src, gzip.open(out, "wb", compresslevel=6) as dst:
        shutil.copyfileobj(src, dst, 1024 * 1024)
    os.remove(snapshot)
    return out


def _token_after_run(config_path: str) -> Optional[str]:
    """The remote's OAuth token as rclone left it: some providers (OneDrive)
    hand out a new refresh token on use and expire the old one."""
    parser = _ini_parser()
    try:
        parser.read(config_path, encoding="utf-8")
        return parser.get(_REMOTE, "token", fallback=None)
    except configparser.Error:
        return None


def _workdir() -> str:
    # Next to the database: same volume, owned by the app's user, never /tmp
    # (a tmpfs there would hold the snapshot in RAM).
    return tempfile.mkdtemp(prefix="lpm_cloud_", dir=os.path.dirname(DB_PATH) or None)


# ── The job ───────────────────────────────────────────────────────────────────

def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def run_cloud_backup(trigger: str = "schedule") -> bool:
    """Send the database snapshot and the new uploads, here and now. False
    when another run (or a connection test) holds the lock, nothing is
    configured, or the run failed. Never raises."""
    if not _run_lock.acquire(blocking=False):
        return False
    try:
        return _run_locked(trigger)
    except Exception:
        logger.exception("Cloud backup crashed")
        return False
    finally:
        _run_lock.release()


def start_run(trigger: str = "manual") -> bool:
    """The same in a background thread (the admin's "send now"). The lock is
    taken here, before the thread starts, so a True means a run did start."""
    if not _run_lock.acquire(blocking=False):
        return False

    def work():
        try:
            _run_locked(trigger)
        except Exception:
            logger.exception("Cloud backup crashed")
        finally:
            _run_lock.release()

    try:
        threading.Thread(target=work, daemon=True, name="cloud-backup").start()
    except Exception:
        _run_lock.release()
        raise
    return True


def run_scheduled_cloud_backup() -> None:
    """APScheduler's nightly entry point: does nothing unless switched on."""
    try:
        db = SessionLocal()
        try:
            enabled = load_config(db).enabled
        finally:
            db.close()
        if enabled:
            run_cloud_backup("schedule")
    except Exception:
        logger.exception("Scheduled cloud backup failed")


def _run_locked(trigger: str) -> bool:
    db = SessionLocal()
    try:
        cfg = load_config(db)
    finally:
        db.close()
    if not cfg.complete:
        return False

    started = time.monotonic()
    status: dict = {"last_run_at": _now(), "trigger": trigger, "ok": False, "error": None,
                    "db_bytes": 0, "files": 0, "bytes": 0}
    errors: list[str] = []
    new_token: Optional[str] = None
    workdir = _workdir()
    try:
        config_path = _write_config(workdir, cfg)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")

        # 1. The database first: small, and the one thing that can't be redone.
        archive = _gzip_snapshot(workdir)
        status["db_bytes"] = os.path.getsize(archive)
        _rclone(["copyto", archive, f"{_CRYPT}:db/lanparty_{stamp}.db.gz"], config_path, workdir, _SHORT_TIMEOUT_S * 5)
        os.remove(archive)

        # 2. The uploads, by addition only (`copy`, never `sync`).
        if os.path.isdir(UPLOAD_DIR):
            try:
                sent = _rclone(["copy", UPLOAD_DIR, f"{_CRYPT}:uploads"], config_path, workdir, _UPLOAD_TIMEOUT_S)
                status["files"], status["bytes"] = sent.files, sent.bytes
            except RcloneFailed as e:
                errors.append(f"uploads: {e}")

        # 3. Database copies older than keep_days, now that today's is up.
        try:
            _rclone(["delete", f"{_CRYPT}:db", "--min-age", f"{cfg.keep_days}d"], config_path, workdir, _SHORT_TIMEOUT_S * 5)
        except RcloneFailed as e:
            errors.append(f"retention: {e}")

        refreshed = _token_after_run(config_path)
        if refreshed and refreshed != cfg.remote.options.get("token"):
            new_token = refreshed
    except RcloneFailed as e:
        errors.append(str(e))
    except Exception as e:  # disk full, snapshot failed…
        logger.exception("Cloud backup failed")
        errors.append(f"{type(e).__name__}: {e}"[:300])
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    status["duration_s"] = round(time.monotonic() - started, 1)
    status["ok"] = not errors
    status["error"] = " | ".join(errors)[:900] if errors else None
    if status["ok"]:
        status["last_ok_at"] = status["last_run_at"]
    _finish(status, new_token)
    if status["ok"]:
        logger.info(
            "Cloud backup done: db %d B, %d new file(s), %d B", status["db_bytes"], status["files"], status["bytes"]
        )
    else:
        logger.warning("Cloud backup failed: %s", status["error"])
    return status["ok"]


def _finish(status: dict, new_token: Optional[str]) -> None:
    db = SessionLocal()
    try:
        previous = load_status(db) or {}
        if not status["ok"] and previous.get("last_ok_at"):
            status["last_ok_at"] = previous["last_ok_at"]
        _put(db, KEY_STATUS, json.dumps(status))
        if new_token:
            cfg = load_config(db)
            if cfg.remote is not None:
                cfg.remote.options["token"] = new_token
                _put(db, KEY_REMOTE, cfg.remote.to_text())
        # One notice per failure streak, not one a night.
        if not status["ok"] and previous.get("ok", True):
            for admin in db.query(User).filter(User.role == "admin", User.is_active.is_(True)).all():
                add_activity(
                    db, admin.id, "cloud_backup_failed",
                    "Cloud backup failed: see Settings → Backup",
                    recipient_user_id=admin.id,
                )
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not record the cloud backup status")
    finally:
        db.close()


def test_connection() -> tuple[bool, Optional[str]]:
    """Write a small file to the remote through the encryption layer, then
    delete it: the token, the folder and the write access in one go.
    (False, None) when a run holds the lock."""
    if not _run_lock.acquire(blocking=False):
        return False, None
    workdir = None
    try:
        db = SessionLocal()
        try:
            cfg = load_config(db)
        finally:
            db.close()
        if not cfg.complete:
            return False, "Connect a storage and set an encryption password first."
        workdir = _workdir()
        config_path = _write_config(workdir, cfg)
        probe = os.path.join(workdir, "probe.txt")
        with open(probe, "w", encoding="utf-8") as f:
            f.write(f"LAN Party Manager connection test {_now()}\n")
        _rclone(["copyto", probe, f"{_CRYPT}:.lpm-check"], config_path, workdir, _SHORT_TIMEOUT_S)
        _rclone(["deletefile", f"{_CRYPT}:.lpm-check"], config_path, workdir, _SHORT_TIMEOUT_S)
        return True, None
    except RcloneFailed as e:
        return False, str(e)[:900]
    except Exception as e:
        logger.exception("Cloud backup connection test failed")
        return False, f"{type(e).__name__}: {e}"[:300]
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)
        _run_lock.release()
