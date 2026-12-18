"""Collaborative LAN Bingo — /api/bingo (1.8.0-rc2 Jalon 4).

Shared 3x3 or 4x4 grid per LAN event where crew members claim cells with
photo proof and peers confirm them (2 peer votes or admin force-validate).
Completed rows, columns, and diagonals award XP and trigger Craving Chat +
Kiosk victory celebrations.
"""
from __future__ import annotations

import json
import os
import random
import secrets
import uuid
from datetime import datetime
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

import achievements
from activity import add_activity, add_audit, clip
from auth import get_current_user, require_admin
from bingo_utils import BINGO_PRESETS, PEER_VOTES_REQUIRED, bingo_lines, completed_line_indices
from database import get_db
from file_validation import matches_declared
from media_photos import store_thumbnail, strip_metadata
from models import AppSetting, ChatMessage, EventBingoCell, EventBingoVote, LanEvent, MediaItem, User
from router_settings import is_feature_enabled
from uploads import UPLOAD_DIR, ImageWorkBusy, image_work_or_503, read_capped
from xp import invalidate_ledger

router = APIRouter()

ALLOWED_PROOF_MIME = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
}
MAX_PROOF_BYTES = 12 * 1024 * 1024


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "bingo"):
        raise HTTPException(404, "LAN Bingo is not enabled")


def _lock(db: Session) -> None:
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


class BingoGenerateIn(BaseModel):
    grid_size: Literal[3, 4] = 4
    lang: Literal["fr", "en"] = "fr"
    custom_labels: Optional[List[str]] = None


class BingoCellLabelIn(BaseModel):
    position: int = Field(..., ge=0, le=15)
    label: str = Field(..., min_length=1, max_length=100)


class BingoCellsUpdateIn(BaseModel):
    cells: List[BingoCellLabelIn]


class BingoVoteIn(BaseModel):
    force: bool = False


class BingoRejectIn(BaseModel):
    reason: Optional[str] = Field(None, max_length=140)


def _strip_proof(content: bytes) -> bytes:
    try:
        return strip_metadata(content)
    except ImageWorkBusy as exc:
        raise image_work_or_503(exc)


def _write_bytes(path: str, data: bytes) -> None:
    with open(path, "wb") as f:
        f.write(data)


def _serialize_grid(db: Session, event_id: int, viewer_id: int) -> dict:
    cells = (
        db.query(EventBingoCell)
        .filter(EventBingoCell.event_id == event_id)
        .order_by(EventBingoCell.position.asc())
        .all()
    )
    if not cells:
        return {
            "event_id": event_id,
            "grid_size": 4,
            "cells": [],
            "completed_lines": [],
            "full_bingo": False,
            "stats": {"validated": 0, "pending": 0, "open": 0, "total": 0},
        }

    grid_size = cells[0].grid_size or 4
    cell_ids = [c.id for c in cells]
    votes = db.query(EventBingoVote).filter(EventBingoVote.cell_id.in_(cell_ids)).all()
    votes_by_cell: Dict[int, List[int]] = {}
    for v in votes:
        votes_by_cell.setdefault(v.cell_id, []).append(v.user_id)

    user_ids = {c.claimed_by for c in cells if c.claimed_by is not None} | {v.user_id for v in votes}
    users_by_id: Dict[int, User] = {}
    if user_ids:
        users_by_id = {u.id: u for u in db.query(User).filter(User.id.in_(user_ids)).all()}

    media_ids = {c.media_id for c in cells if c.media_id is not None}
    media_by_id: Dict[int, MediaItem] = {}
    if media_ids:
        media_by_id = {m.id: m for m in db.query(MediaItem).filter(MediaItem.id.in_(media_ids)).all()}

    line_defs = bingo_lines(grid_size)
    done_indices = completed_line_indices(cells)
    completed_lines = [line_defs[i] for i in done_indices]
    validated_cnt = sum(1 for c in cells if c.status == "validated")
    pending_cnt = sum(1 for c in cells if c.status == "pending")
    open_cnt = sum(1 for c in cells if c.status == "open")

    serialized_cells = []
    for c in cells:
        claimer = users_by_id.get(c.claimed_by) if c.claimed_by else None
        media = media_by_id.get(c.media_id) if c.media_id else None
        voter_ids = votes_by_cell.get(c.id, [])
        serialized_cells.append({
            "id": c.id,
            "event_id": c.event_id,
            "grid_size": c.grid_size,
            "position": c.position,
            "label": c.label,
            "status": c.status,
            "claimed_by": c.claimed_by,
            "claimed_by_username": claimer.username if claimer else None,
            "claimed_by_avatar": claimer.avatar_url if claimer else None,
            "claimed_note": c.claimed_note,
            "claimed_at": c.claimed_at,
            "media_id": c.media_id,
            "media_url": media.url if media else None,
            "thumbnail_url": media.thumbnail_url if media else None,
            "validated_at": c.validated_at,
            "votes_count": len(voter_ids),
            "votes_required": PEER_VOTES_REQUIRED,
            "viewer_voted": viewer_id in voter_ids,
        })

    return {
        "event_id": event_id,
        "grid_size": grid_size,
        "cells": serialized_cells,
        "completed_lines": completed_lines,
        "full_bingo": len(cells) > 0 and validated_cnt == len(cells),
        "stats": {
            "validated": validated_cnt,
            "pending": pending_cnt,
            "open": open_cnt,
            "total": len(cells),
        },
    }


def _trigger_kiosk_victory(db: Session, username: str) -> None:
    if not (is_feature_enabled(db, "kiosk") and is_feature_enabled(db, "soundboard")):
        return
    payload = {
        "id": secrets.token_hex(6),
        "sound_id": "victory",
        "triggered_by": username,
        "triggered_at": datetime.utcnow().isoformat(),
    }
    row = db.query(AppSetting).filter(AppSetting.key == "kiosk_soundboard_last").first()
    if row:
        row.value = json.dumps(payload, ensure_ascii=False)
    else:
        db.add(AppSetting(key="kiosk_soundboard_last", value=json.dumps(payload, ensure_ascii=False)))


@router.get("/presets")
def list_bingo_presets(
    lang: str = Query("fr"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    _require_enabled(db)
    use_lang = "fr" if lang.lower().startswith("fr") else "en"
    return [{"key": item["key"], "label": item[use_lang]} for item in BINGO_PRESETS]


@router.get("/event/{event_id}")
def get_event_bingo(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not db.query(LanEvent.id).filter(LanEvent.id == event_id).first():
        raise HTTPException(404, "Event not found")
    return _serialize_grid(db, event_id, current_user.id)


@router.post("/event/{event_id}/generate")
def generate_event_bingo(
    event_id: int,
    data: BingoGenerateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    _require_enabled(db)
    _lock(db)
    ev = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not ev:
        raise HTTPException(404, "Event not found")

    needed = data.grid_size * data.grid_size
    if data.custom_labels:
        labels = [s.strip()[:100] for s in data.custom_labels if s and s.strip()]
        if len(labels) < needed:
            pool = [p[data.lang] for p in BINGO_PRESETS if p[data.lang] not in labels]
            random.shuffle(pool)
            labels.extend(pool[: needed - len(labels)])
        labels = labels[:needed]
    else:
        pool = [p[data.lang] for p in BINGO_PRESETS]
        random.shuffle(pool)
        labels = pool[:needed]

    old_ids = [cid for (cid,) in db.query(EventBingoCell.id).filter(EventBingoCell.event_id == event_id).all()]
    if old_ids:
        db.query(EventBingoVote).filter(EventBingoVote.cell_id.in_(old_ids)).delete(synchronize_session=False)
        db.query(EventBingoCell).filter(EventBingoCell.event_id == event_id).delete(synchronize_session=False)
        db.flush()

    for pos, label in enumerate(labels):
        db.add(EventBingoCell(
            event_id=event_id,
            grid_size=data.grid_size,
            position=pos,
            label=label,
            status="open",
        ))
    add_audit(db, current_user.id, "bingo_generated", clip(f"Bingo {data.grid_size}x{data.grid_size} generated for {ev.title}"))
    db.commit()
    invalidate_ledger()
    return _serialize_grid(db, event_id, current_user.id)


@router.put("/event/{event_id}/cells")
def update_bingo_labels(
    event_id: int,
    data: BingoCellsUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    _require_enabled(db)
    cells = db.query(EventBingoCell).filter(EventBingoCell.event_id == event_id).all()
    if not cells:
        raise HTTPException(404, "Bingo grid not found for this event")
    by_pos = {c.position: c for c in cells}
    for upd in data.cells:
        if upd.position in by_pos:
            by_pos[upd.position].label = upd.label.strip()[:100]
    db.commit()
    return _serialize_grid(db, event_id, current_user.id)


@router.post("/cells/{cell_id}/claim")
async def claim_bingo_cell(
    cell_id: int,
    file: Optional[UploadFile] = File(None),
    note: Optional[str] = Form(None),
    share_to_gallery: bool = Form(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    cell = db.query(EventBingoCell).filter(EventBingoCell.id == cell_id).first()
    if not cell:
        raise HTTPException(404, "Bingo cell not found")
    if cell.status != "open":
        raise HTTPException(409, "This Bingo cell has already been claimed")

    media_item: Optional[MediaItem] = None
    file_path: Optional[str] = None
    thumbnail_url: Optional[str] = None

    if file is not None and file.filename:
        if file.content_type not in ALLOWED_PROOF_MIME:
            raise HTTPException(400, "Unsupported image type. Allowed: JPEG, PNG, GIF, WebP.")
        content = await read_capped(file, MAX_PROOF_BYTES)
        if not matches_declared(content, file.content_type):
            raise HTTPException(400, "File content does not match its declared type.")
        content = await run_in_threadpool(_strip_proof, content)
        ext = ALLOWED_PROOF_MIME[file.content_type]
        filename = f"bingo_{current_user.id}_{uuid.uuid4().hex}.{ext}"
        media_dir = os.path.join(UPLOAD_DIR, "media")
        os.makedirs(media_dir, exist_ok=True)
        file_path = os.path.join(media_dir, filename)
        await run_in_threadpool(_write_bytes, file_path, content)
        thumbnail_url = await run_in_threadpool(store_thumbnail, filename, content)
        file_size = len(content)
        del content

    _lock(db)
    cell = db.query(EventBingoCell).filter(EventBingoCell.id == cell_id).first()
    if not cell:
        raise HTTPException(404, "Bingo cell not found")
    if cell.status != "open":
        if file_path and os.path.exists(file_path):
            try:
                os.remove(file_path)
            except OSError:
                pass
        raise HTTPException(409, "This Bingo cell has already been claimed")

    clean_note = note.strip()[:200] if note and note.strip() else None
    if file_path is not None and file is not None:
        media_item = MediaItem(
            filename=os.path.basename(file_path),
            original_name=file.filename or os.path.basename(file_path),
            file_type="image",
            mime_type=file.content_type or "image/jpeg",
            file_size=file_size,
            url=f"/uploads/media/{os.path.basename(file_path)}",
            thumbnail_url=thumbnail_url,
            caption=clean_note or f"Bingo: {cell.label}",
            event_id=cell.event_id,
            uploaded_by=current_user.id,
            source="bingo_shared" if share_to_gallery else "bingo",
        )
        db.add(media_item)
        db.flush()

    db.query(EventBingoVote).filter(EventBingoVote.cell_id == cell.id).delete(synchronize_session=False)
    cell.status = "pending"
    cell.claimed_by = current_user.id
    cell.claimed_note = clean_note
    cell.claimed_at = datetime.utcnow()
    cell.media_id = media_item.id if media_item else None
    cell.validated_at = None

    add_activity(db, current_user.id, "bingo_claimed", clip(f"Bingo claim: {cell.label}"), "event", cell.event_id)
    db.commit()
    return _serialize_grid(db, cell.event_id, current_user.id)


@router.post("/cells/{cell_id}/vote")
def vote_bingo_cell(
    cell_id: int,
    data: Optional[BingoVoteIn] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    force = bool(data.force) if data else False
    if force and current_user.role != "admin":
        raise HTTPException(403, "Admin only")

    _lock(db)
    cell = db.query(EventBingoCell).filter(EventBingoCell.id == cell_id).first()
    if not cell:
        raise HTTPException(404, "Bingo cell not found")
    if cell.status != "pending":
        raise HTTPException(409, "This cell is not pending validation")
    if cell.claimed_by == current_user.id and not force:
        raise HTTPException(400, "You cannot validate your own claim")

    if not force:
        existing = (
            db.query(EventBingoVote)
            .filter(EventBingoVote.cell_id == cell.id, EventBingoVote.user_id == current_user.id)
            .first()
        )
        if existing:
            raise HTTPException(409, "You already voted on this claim")
        db.add(EventBingoVote(cell_id=cell.id, user_id=current_user.id))
        db.flush()

    peer_votes = (
        db.query(EventBingoVote)
        .filter(EventBingoVote.cell_id == cell.id, EventBingoVote.user_id != cell.claimed_by)
        .count()
    )
    if force or peer_votes >= PEER_VOTES_REQUIRED:
        all_cells = db.query(EventBingoCell).filter(EventBingoCell.event_id == cell.event_id).all()
        before_lines = set(completed_line_indices(all_cells))

        cell.status = "validated"
        cell.validated_at = datetime.utcnow()
        db.flush()

        after_lines = set(completed_line_indices(all_cells))
        new_lines = sorted(after_lines - before_lines)
        full_blackout = all(c.status == "validated" for c in all_cells)

        if cell.claimed_by:
            add_activity(
                db, current_user.id, "bingo_validated", clip(f"Bingo validated: {cell.label}"),
                "event", cell.event_id, recipient_user_id=cell.claimed_by,
            )

        if (new_lines or full_blackout) and is_feature_enabled(db, "craving_chat"):
            ev = db.query(LanEvent).filter(LanEvent.id == cell.event_id).first()
            ev_name = ev.title if ev else "LAN"
            msg = (
                f"🔥 BINGO COMPLET sur {ev_name} ! Toute la grille est validée !"
                if full_blackout
                else f"🎉 LIGNE BINGO validée sur {ev_name} ({cell.label}) !"
            )
            db.add(ChatMessage(
                user_id=cell.claimed_by or current_user.id,
                event_id=cell.event_id,
                content=msg,
            ))

        if new_lines or full_blackout:
            claimer = db.query(User).filter(User.id == cell.claimed_by).first() if cell.claimed_by else None
            _trigger_kiosk_victory(db, claimer.username if claimer else current_user.username)

        invalidate_ledger()

        affected_uids = {cell.claimed_by} if cell.claimed_by else set()
        if new_lines:
            grid_size = all_cells[0].grid_size or 4
            lines = bingo_lines(grid_size)
            by_pos = {c.position: c for c in all_cells}
            for idx in new_lines:
                for p in lines[idx]:
                    if (c_row := by_pos.get(p)) and c_row.claimed_by:
                        affected_uids.add(c_row.claimed_by)
        for u in db.query(User).filter(User.id.in_(affected_uids)).all():
            achievements.sync_user_achievements(db, u, notify=True)

    db.commit()
    return _serialize_grid(db, cell.event_id, current_user.id)


@router.post("/cells/{cell_id}/reject")
def reject_bingo_cell(
    cell_id: int,
    data: Optional[BingoRejectIn] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    _require_enabled(db)
    _lock(db)
    cell = db.query(EventBingoCell).filter(EventBingoCell.id == cell_id).first()
    if not cell:
        raise HTTPException(404, "Bingo cell not found")
    if cell.status == "open":
        return _serialize_grid(db, cell.event_id, current_user.id)

    reason = (data.reason or "").strip() if data and data.reason else ""
    old_claimer = cell.claimed_by
    db.query(EventBingoVote).filter(EventBingoVote.cell_id == cell.id).delete(synchronize_session=False)
    cell.status = "open"
    cell.claimed_by = None
    cell.claimed_note = None
    cell.claimed_at = None
    cell.media_id = None
    cell.validated_at = None
    add_audit(
        db, current_user.id, "bingo_rejected",
        clip(f"Bingo cell reset ({cell.label})" + (f": {reason}" if reason else "")),
    )
    if old_claimer:
        add_activity(db, current_user.id, "bingo_rejected", clip(f"Bingo rejected: {cell.label}"), "event", cell.event_id, recipient_user_id=old_claimer)
    db.commit()
    invalidate_ledger()
    return _serialize_grid(db, cell.event_id, current_user.id)
