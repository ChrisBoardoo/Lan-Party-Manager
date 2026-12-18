"""Event Carpool & PC Trunk sharing — /api/carpool (1.9.0-rc2 Jalon 2.4)."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session, selectinload

from auth import get_current_user
from database import get_db
from models import EventCarpool, EventCarpoolPassenger, LanEvent, User
from router_settings import is_feature_enabled

router = APIRouter()


class CarpoolCreateIn(BaseModel):
    origin: str = Field(..., min_length=1, max_length=100)
    departure_time: str = Field(..., min_length=1, max_length=60)
    passenger_seats: int = Field(3, ge=1, le=8)
    trunk_slots: int = Field(2, ge=0, le=8)
    note: Optional[str] = Field(None, max_length=200)


class CarpoolJoinIn(BaseModel):
    needs_trunk: bool = True


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "carpool"):
        raise HTTPException(404, "Carpool module is not enabled")


def _lock(db: Session) -> None:
    if db.bind and db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _serialize(ride: EventCarpool, viewer_id: int) -> dict:
    active_passengers = [
        p for p in ride.passengers
        if p.user is not None and p.user.is_active and p.user.deleted_at is None
    ]
    used_trunk = sum(1 for p in active_passengers if p.needs_trunk)
    return {
        "id": ride.id,
        "event_id": ride.event_id,
        "driver_id": ride.driver_id,
        "driver_username": ride.driver.username if ride.driver else f"user_{ride.driver_id}",
        "driver_avatar": ride.driver.avatar_url if ride.driver else None,
        "origin": ride.origin,
        "departure_time": ride.departure_time,
        "passenger_seats": ride.passenger_seats,
        "trunk_slots": ride.trunk_slots,
        "seats_taken": len(active_passengers),
        "trunk_taken": used_trunk,
        "note": ride.note,
        "is_driver": ride.driver_id == viewer_id,
        "joined": any(p.user_id == viewer_id for p in active_passengers),
        "passengers": [
            {
                "user_id": p.user_id,
                "username": p.user.username,
                "avatar_url": p.user.avatar_url,
                "needs_trunk": bool(p.needs_trunk),
            }
            for p in active_passengers
        ],
    }


def _list_serialized(db: Session, event_id: int, viewer_id: int) -> list[dict]:
    rides = (
        db.query(EventCarpool)
        .options(
            selectinload(EventCarpool.driver),
            selectinload(EventCarpool.passengers).selectinload(EventCarpoolPassenger.user),
        )
        .filter(EventCarpool.event_id == event_id)
        .order_by(EventCarpool.created_at.asc())
        .all()
    )
    return [_serialize(r, viewer_id) for r in rides]


@router.get("/event/{event_id}")
def list_carpools(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not db.query(LanEvent.id).filter(LanEvent.id == event_id).first():
        raise HTTPException(404, "Event not found")
    return _list_serialized(db, event_id, current_user.id)


@router.post("/event/{event_id}")
def create_carpool(
    event_id: int,
    data: CarpoolCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not db.query(LanEvent.id).filter(LanEvent.id == event_id).first():
        raise HTTPException(404, "Event not found")
    origin = data.origin.strip()
    departure = data.departure_time.strip()
    if not origin or not departure:
        raise HTTPException(400, "Origin and departure time are required")
    ride = EventCarpool(
        event_id=event_id,
        driver_id=current_user.id,
        origin=origin,
        departure_time=departure,
        passenger_seats=data.passenger_seats,
        trunk_slots=data.trunk_slots,
        note=(data.note.strip() if data.note and data.note.strip() else None),
    )
    db.add(ride)
    db.commit()
    return _list_serialized(db, event_id, current_user.id)


@router.delete("/{carpool_id}")
def delete_carpool(
    carpool_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    ride = db.query(EventCarpool).filter(EventCarpool.id == carpool_id).first()
    if not ride:
        raise HTTPException(404, "Carpool not found")
    if ride.driver_id != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Only the driver or an admin can delete this ride")
    event_id = ride.event_id
    db.delete(ride)
    db.commit()
    return _list_serialized(db, event_id, current_user.id)


@router.post("/{carpool_id}/join")
def join_carpool(
    carpool_id: int,
    data: CarpoolJoinIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    _lock(db)
    ride = (
        db.query(EventCarpool)
        .options(selectinload(EventCarpool.passengers).selectinload(EventCarpoolPassenger.user))
        .filter(EventCarpool.id == carpool_id)
        .first()
    )
    if not ride:
        raise HTTPException(404, "Carpool not found")
    if ride.driver_id == current_user.id:
        raise HTTPException(400, "You are the driver of this ride")

    active_others = [
        p for p in ride.passengers
        if p.user_id != current_user.id and p.user and p.user.is_active and p.user.deleted_at is None
    ]
    existing = next((p for p in ride.passengers if p.user_id == current_user.id), None)

    if len(active_others) >= ride.passenger_seats:
        raise HTTPException(409, "No passenger seats left in this car")
    used_trunk = sum(1 for p in active_others if p.needs_trunk)
    if data.needs_trunk and used_trunk >= ride.trunk_slots:
        raise HTTPException(409, "No trunk space left for a PC rig in this car")

    if existing:
        existing.needs_trunk = bool(data.needs_trunk)
    else:
        db.add(
            EventCarpoolPassenger(
                carpool_id=ride.id,
                user_id=current_user.id,
                needs_trunk=bool(data.needs_trunk),
            )
        )
    db.commit()
    return _list_serialized(db, ride.event_id, current_user.id)


@router.delete("/{carpool_id}/join")
def leave_carpool(
    carpool_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    ride = db.query(EventCarpool).filter(EventCarpool.id == carpool_id).first()
    if not ride:
        raise HTTPException(404, "Carpool not found")
    row = (
        db.query(EventCarpoolPassenger)
        .filter(EventCarpoolPassenger.carpool_id == carpool_id, EventCarpoolPassenger.user_id == current_user.id)
        .first()
    )
    if row:
        db.delete(row)
        db.commit()
    return _list_serialized(db, ride.event_id, current_user.id)
