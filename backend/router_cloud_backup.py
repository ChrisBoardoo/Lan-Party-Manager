"""Settings → Backup → cloud copy (cloud_backup.py does the work).

Admin only. The rclone remote (its token) and the encryption password are
write-only: they come in through PUT and never go back out — GET says whether
they're set, the storage type and the remote's name, nothing more.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

import cloud_backup
from activity import add_audit
from auth import require_admin
from database import get_db
from models import User

router = APIRouter()


class CloudBackupStatus(BaseModel):
    last_run_at: Optional[str] = None
    last_ok_at: Optional[str] = None
    ok: Optional[bool] = None
    error: Optional[str] = None
    trigger: Optional[str] = None
    db_bytes: int = 0
    files: int = 0
    bytes: int = 0
    duration_s: Optional[float] = None


class CloudBackupOut(BaseModel):
    enabled: bool
    configured: bool
    remote_name: Optional[str]
    remote_type: Optional[str]
    password_set: bool
    path: str
    keep_days: int
    running: bool
    rclone_version: Optional[str]
    status: Optional[CloudBackupStatus]


class CloudBackupIn(BaseModel):
    enabled: Optional[bool] = None
    remote: Optional[str] = None
    password: Optional[str] = None
    path: Optional[str] = None
    keep_days: Optional[int] = None


class CloudTestOut(BaseModel):
    ok: bool
    error: Optional[str] = None


def _out(db: Session) -> CloudBackupOut:
    cfg = cloud_backup.load_config(db)
    status = cloud_backup.load_status(db)
    return CloudBackupOut(
        enabled=cfg.enabled,
        configured=cfg.complete,
        remote_name=cfg.remote.name if cfg.remote else None,
        remote_type=cfg.remote.type if cfg.remote else None,
        password_set=bool(cfg.password),
        path=cfg.path,
        keep_days=cfg.keep_days,
        running=cloud_backup.is_running(),
        rclone_version=cloud_backup.rclone_version(),
        status=CloudBackupStatus(**{k: v for k, v in status.items() if k in CloudBackupStatus.model_fields})
        if status else None,
    )


@router.get("", response_model=CloudBackupOut)
def get_cloud_backup(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return _out(db)


@router.put("", response_model=CloudBackupOut)
def update_cloud_backup(data: CloudBackupIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    try:
        changes = cloud_backup.save_config(
            db,
            enabled=data.enabled,
            remote_text=data.remote,
            password=data.password,
            path=data.path,
            keep_days=data.keep_days,
        )
    except cloud_backup.CloudBackupError as e:
        db.rollback()
        raise HTTPException(400, str(e))
    if changes:
        add_audit(db, admin.id, "cloud_backup_updated", " ".join(changes))
    db.commit()
    return _out(db)


@router.delete("", response_model=CloudBackupOut)
def disconnect_cloud_backup(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if cloud_backup.is_running():
        raise HTTPException(409, "A cloud backup is running; try again when it's done.")
    cloud_backup.forget_config(db)
    add_audit(db, admin.id, "cloud_backup_disconnected")
    db.commit()
    return _out(db)


@router.post("/test", response_model=CloudTestOut)
def test_cloud_backup(_: User = Depends(require_admin)):
    """Writes then deletes a small file on the remote. Plain `def`: the rclone
    calls (a few seconds) run in FastAPI's thread pool, off the event loop."""
    ok, error = cloud_backup.test_connection()
    if not ok and error is None:
        raise HTTPException(409, "A cloud backup is running; try again when it's done.")
    return CloudTestOut(ok=ok, error=error)


@router.post("/run", status_code=202)
def run_cloud_backup_now(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if cloud_backup.rclone_version() is None:
        raise HTTPException(400, "rclone isn't installed on this server.")
    if not cloud_backup.load_config(db).complete:
        raise HTTPException(400, "Connect a storage and set an encryption password first.")
    if not cloud_backup.start_run("manual"):
        raise HTTPException(409, "A cloud backup is already running.")
    add_audit(db, admin.id, "cloud_backup_run")
    db.commit()
    return {"started": True}
