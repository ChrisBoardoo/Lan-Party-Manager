"""Interactive 3D Floorplan & Seat Booking — /api/floorplan (1.7.0 Lot 3).

Admins configure real room dimensions (meters), tables (length × depth ×
rotation × front/back seat counts) and venue landmarks (doors, windows,
network switch, projector, power strips, fridge, pillars). Members then pick
their physical desk in 3D or 2D Blueprint view, serialized under SQLite's
BEGIN IMMEDIATE write lock so two taps on the same seat never collide.
"""
from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.orm import Session, selectinload

from activity import add_audit
from auth import get_current_user, require_architect_or_admin
from database import get_db
from models import EventFloorplan, EventFloorplanSeat, LanEvent, User
from router_settings import is_feature_enabled

router = APIRouter()

MARKER_KINDS = (
    "door",
    "window",
    "double_window",
    "switch",
    "rack",
    "projector",
    "tv",
    "power",
    "fridge",
    "pillar",
    "wall",
    "chair",
    "coffee_table",
    "stage",
)
_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,24}$")
_SEAT_KEY_RE = re.compile(r"^[a-zA-Z0-9_-]{1,24}:[FBLR][1-9][0-9]?$")


class FloorplanTableIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=24)
    label: str = Field(..., min_length=1, max_length=40)
    x: float = Field(..., ge=0.0, le=50.0)
    z: float = Field(..., ge=0.0, le=50.0)
    length_m: float = Field(..., ge=0.6, le=12.0)
    depth_m: float = Field(..., ge=0.5, le=3.0)
    rotation_deg: int = Field(0, ge=0, le=359)
    seats_front: int = Field(2, ge=0, le=20)
    seats_back: int = Field(0, ge=0, le=20)
    seats_left: int = Field(0, ge=0, le=6)
    seats_right: int = Field(0, ge=0, le=6)

    @field_validator("id")
    @classmethod
    def _check_id(cls, v: str) -> str:
        if not _ID_RE.match(v):
            raise ValueError("Invalid table id")
        return v

    @field_validator("label")
    @classmethod
    def _clean_label(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Table label cannot be empty")
        return s


class FloorplanMarkerIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=24)
    kind: Literal[
        "door",
        "window",
        "double_window",
        "switch",
        "rack",
        "projector",
        "tv",
        "power",
        "fridge",
        "pillar",
        "wall",
        "chair",
        "coffee_table",
        "stage",
    ]
    label: str = Field("", max_length=40)
    x: float = Field(..., ge=0.0, le=50.0)
    z: float = Field(..., ge=0.0, le=50.0)
    width_m: float = Field(0.9, ge=0.2, le=25.0)
    depth_m: float = Field(0.3, ge=0.05, le=15.0)
    height_m: Optional[float] = Field(None, ge=0.1, le=12.0)
    elevation_m: Optional[float] = Field(None, ge=0.0, le=12.0)
    size_inches: Optional[int] = Field(None, ge=20, le=150)
    rotation_deg: int = Field(0, ge=0, le=359)

    @field_validator("id")
    @classmethod
    def _check_id(cls, v: str) -> str:
        if not _ID_RE.match(v):
            raise ValueError("Invalid marker id")
        return v


class FloorplanSaveIn(BaseModel):
    room_width_m: float = Field(8.0, ge=2.0, le=50.0)
    room_depth_m: float = Field(6.0, ge=2.0, le=50.0)
    room_height_m: float = Field(2.8, ge=2.0, le=12.0)
    seat_width_m: float = Field(0.85, ge=0.5, le=1.8)
    tables: List[FloorplanTableIn] = Field(default_factory=list, max_length=100)
    markers: List[FloorplanMarkerIn] = Field(default_factory=list, max_length=100)

    @field_validator("tables")
    @classmethod
    def _unique_table_ids(cls, v: List[FloorplanTableIn]) -> List[FloorplanTableIn]:
        ids = [t.id for t in v]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate table ids")
        return v

    @field_validator("markers")
    @classmethod
    def _unique_marker_ids(cls, v: List[FloorplanMarkerIn]) -> List[FloorplanMarkerIn]:
        ids = [m.id for m in v]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate marker ids")
        return v


class SeatAssignIn(BaseModel):
    user_id: Optional[int] = None


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "floorplan"):
        raise HTTPException(404, "Floorplan module is not enabled")


def _lock(db: Session) -> None:
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _parse_layout(raw: Optional[str]) -> dict:
    if not raw:
        return {"tables": [], "markers": []}
    try:
        data = json.loads(raw)
        if not isinstance(data, dict):
            return {"tables": [], "markers": []}
        return {
            "tables": data.get("tables") if isinstance(data.get("tables"), list) else [],
            "markers": data.get("markers") if isinstance(data.get("markers"), list) else [],
        }
    except (ValueError, TypeError):
        return {"tables": [], "markers": []}


def seat_catalog(layout: dict) -> Dict[str, int]:
    """Deterministic mapping seat_key -> 1-based seat_number across all tables (4 sides)."""
    catalog: Dict[str, int] = {}
    num = 1
    for tbl in layout.get("tables", []):
        tid = tbl.get("id")
        if not tid:
            continue
        for i in range(1, int(tbl.get("seats_front", 0)) + 1):
            catalog[f"{tid}:F{i}"] = num
            num += 1
        for i in range(1, int(tbl.get("seats_back", 0)) + 1):
            catalog[f"{tid}:B{i}"] = num
            num += 1
        for i in range(1, int(tbl.get("seats_left", 0)) + 1):
            catalog[f"{tid}:L{i}"] = num
            num += 1
        for i in range(1, int(tbl.get("seats_right", 0)) + 1):
            catalog[f"{tid}:R{i}"] = num
            num += 1
    return catalog


def _serialize(db: Session, event_id: int, fp: Optional[EventFloorplan]) -> dict:
    layout = _parse_layout(fp.layout_json if fp else None)
    catalog = seat_catalog(layout)
    seats_rows = (
        db.query(EventFloorplanSeat)
        .options(selectinload(EventFloorplanSeat.user))
        .filter(EventFloorplanSeat.event_id == event_id)
        .all()
    )
    seats = [
        {
            "seat_key": s.seat_key,
            "seat_number": catalog.get(s.seat_key, s.seat_number),
            "user_id": s.user_id,
            "username": s.user.username if s.user else f"user_{s.user_id}",
            "avatar_url": s.user.avatar_url if s.user else None,
            "booked_at": s.booked_at.isoformat() if s.booked_at else None,
        }
        for s in seats_rows
        if s.seat_key in catalog
    ]
    seats.sort(key=lambda x: x["seat_number"])

    prev_rows = (
        db.query(EventFloorplan.event_id, LanEvent.title, LanEvent.start_date)
        .join(LanEvent, LanEvent.id == EventFloorplan.event_id)
        .filter(EventFloorplan.event_id != event_id)
        .order_by(LanEvent.start_date.desc())
        .limit(10)
        .all()
    )
    previous_events = [
        {"event_id": eid, "title": title, "start_date": start_date.isoformat() if start_date else None}
        for eid, title, start_date in prev_rows
    ]

    return {
        "event_id": event_id,
        "configured": fp is not None,
        "room_width_m": fp.room_width_m if fp else 8.0,
        "room_depth_m": fp.room_depth_m if fp else 6.0,
        "room_height_m": fp.room_height_m if fp else 2.8,
        "seat_width_m": fp.seat_width_m if fp else 0.85,
        "tables": layout["tables"],
        "markers": layout["markers"],
        "total_seats": len(catalog),
        "seats": seats,
        "previous_events": previous_events,
        "updated_at": fp.updated_at.isoformat() if (fp and fp.updated_at) else None,
    }


def kiosk_seats_by_user(db: Session, event_id: Optional[int]) -> Dict[int, int]:
    """Map user_id -> seat_number for the current event (Kiosk match cards)."""
    if not event_id or not is_feature_enabled(db, "floorplan"):
        return {}
    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if not fp:
        return {}
    catalog = seat_catalog(_parse_layout(fp.layout_json))
    if not catalog:
        return {}
    rows = db.query(EventFloorplanSeat).filter(EventFloorplanSeat.event_id == event_id).all()
    return {
        r.user_id: catalog[r.seat_key]
        for r in rows
        if r.seat_key in catalog
    }


@router.get("/event/{event_id}")
def get_event_floorplan(
    event_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not db.query(LanEvent.id).filter(LanEvent.id == event_id).first():
        raise HTTPException(404, "Event not found")
    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    return _serialize(db, event_id, fp)


@router.put("/event/{event_id}")
def save_event_floorplan(
    event_id: int,
    data: FloorplanSaveIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_architect_or_admin),
):
    _require_enabled(db)
    _lock(db)
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")

    layout = {
        "tables": [t.model_dump() for t in data.tables],
        "markers": [m.model_dump() for m in data.markers],
    }
    catalog = seat_catalog(layout)
    serialized_json = json.dumps(layout, ensure_ascii=False)

    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if fp:
        fp.room_width_m = data.room_width_m
        fp.room_depth_m = data.room_depth_m
        fp.room_height_m = data.room_height_m
        fp.seat_width_m = data.seat_width_m
        fp.layout_json = serialized_json
        fp.updated_by = current_user.id
        fp.updated_at = datetime.utcnow()
    else:
        fp = EventFloorplan(
            event_id=event_id,
            room_width_m=data.room_width_m,
            room_depth_m=data.room_depth_m,
            room_height_m=data.room_height_m,
            seat_width_m=data.seat_width_m,
            layout_json=serialized_json,
            updated_by=current_user.id,
        )
        db.add(fp)

    # Prune bookings for removed seats & resync displayed seat numbers
    existing_seats = db.query(EventFloorplanSeat).filter(EventFloorplanSeat.event_id == event_id).all()
    for seat in existing_seats:
        if seat.seat_key not in catalog:
            db.delete(seat)
        else:
            seat.seat_number = catalog[seat.seat_key]

    add_audit(
        db,
        current_user.id,
        "floorplan_saved",
        f"Event: {event.title} ({data.room_width_m}x{data.room_depth_m}m, {len(data.tables)} tables, {len(catalog)} seats)",
    )
    db.commit()
    db.refresh(fp)
    return _serialize(db, event_id, fp)


@router.post("/event/{event_id}/copy-from/{source_event_id}")
def copy_event_floorplan(
    event_id: int,
    source_event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_architect_or_admin),
):
    """Clone room dimensions, tables and markers from a previous LAN (same venue)."""
    _require_enabled(db)
    _lock(db)
    if event_id == source_event_id:
        raise HTTPException(400, "Source and target event must differ")
    target = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not target:
        raise HTTPException(404, "Event not found")
    src = db.query(EventFloorplan).filter(EventFloorplan.event_id == source_event_id).first()
    if not src:
        raise HTTPException(404, "Source event has no floorplan")

    layout = _parse_layout(src.layout_json)
    catalog = seat_catalog(layout)

    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if fp:
        fp.room_width_m = src.room_width_m
        fp.room_depth_m = src.room_depth_m
        fp.room_height_m = src.room_height_m
        fp.seat_width_m = src.seat_width_m
        fp.layout_json = src.layout_json
        fp.updated_by = current_user.id
        fp.updated_at = datetime.utcnow()
    else:
        fp = EventFloorplan(
            event_id=event_id,
            room_width_m=src.room_width_m,
            room_depth_m=src.room_depth_m,
            room_height_m=src.room_height_m,
            seat_width_m=src.seat_width_m,
            layout_json=src.layout_json,
            updated_by=current_user.id,
        )
        db.add(fp)

    for seat in db.query(EventFloorplanSeat).filter(EventFloorplanSeat.event_id == event_id).all():
        if seat.seat_key not in catalog:
            db.delete(seat)
        else:
            seat.seat_number = catalog[seat.seat_key]

    add_audit(db, current_user.id, "floorplan_copied", f"Event: {target.title} <- event #{source_event_id}")
    db.commit()
    db.refresh(fp)
    return _serialize(db, event_id, fp)


@router.post("/event/{event_id}/seats/{seat_key}")
def book_my_seat(
    event_id: int,
    seat_key: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not _SEAT_KEY_RE.match(seat_key):
        raise HTTPException(400, "Invalid seat key")
    _lock(db)

    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if not fp:
        raise HTTPException(404, "Floorplan not configured yet")
    catalog = seat_catalog(_parse_layout(fp.layout_json))
    if seat_key not in catalog:
        raise HTTPException(404, "Seat not found in floorplan")

    taken = (
        db.query(EventFloorplanSeat)
        .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.seat_key == seat_key)
        .first()
    )
    if taken and taken.user_id != current_user.id:
        raise HTTPException(409, "This seat is already taken")

    mine = (
        db.query(EventFloorplanSeat)
        .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.user_id == current_user.id)
        .first()
    )
    if mine:
        mine.seat_key = seat_key
        mine.seat_number = catalog[seat_key]
        mine.booked_at = datetime.utcnow()
    else:
        db.add(
            EventFloorplanSeat(
                event_id=event_id,
                seat_key=seat_key,
                seat_number=catalog[seat_key],
                user_id=current_user.id,
            )
        )
    db.commit()
    return _serialize(db, event_id, fp)


@router.delete("/event/{event_id}/seats/me")
def release_my_seat(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    _lock(db)
    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if not fp:
        raise HTTPException(404, "Floorplan not configured yet")
    mine = (
        db.query(EventFloorplanSeat)
        .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.user_id == current_user.id)
        .first()
    )
    if mine:
        db.delete(mine)
        db.commit()
    return _serialize(db, event_id, fp)


@router.put("/event/{event_id}/seats/{seat_key}/assign")
def admin_assign_seat(
    event_id: int,
    seat_key: str,
    data: SeatAssignIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_architect_or_admin),
):
    """Admin assigns a member to a seat (or passes user_id=None to clear it)."""
    _require_enabled(db)
    if not _SEAT_KEY_RE.match(seat_key):
        raise HTTPException(400, "Invalid seat key")
    _lock(db)

    fp = db.query(EventFloorplan).filter(EventFloorplan.event_id == event_id).first()
    if not fp:
        raise HTTPException(404, "Floorplan not configured yet")
    catalog = seat_catalog(_parse_layout(fp.layout_json))
    if seat_key not in catalog:
        raise HTTPException(404, "Seat not found in floorplan")

    # Clear anyone currently sitting on this seat
    existing_on_seat = (
        db.query(EventFloorplanSeat)
        .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.seat_key == seat_key)
        .first()
    )
    if existing_on_seat:
        db.delete(existing_on_seat)
        db.flush()

    if data.user_id is not None:
        target_user = (
            db.query(User)
            .filter(User.id == data.user_id, User.is_active == True, User.deleted_at.is_(None))  # noqa: E712
            .first()
        )
        if not target_user:
            raise HTTPException(404, "User not found")
        # Move them off any previous seat in this event
        prev = (
            db.query(EventFloorplanSeat)
            .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.user_id == data.user_id)
            .first()
        )
        if prev:
            prev.seat_key = seat_key
            prev.seat_number = catalog[seat_key]
            prev.booked_at = datetime.utcnow()
        else:
            db.add(
                EventFloorplanSeat(
                    event_id=event_id,
                    seat_key=seat_key,
                    seat_number=catalog[seat_key],
                    user_id=data.user_id,
                )
            )
    db.commit()
    return _serialize(db, event_id, fp)
