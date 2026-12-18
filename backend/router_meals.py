"""Event Meals, Chefs & Culinary Memory — /api/meals (1.7.0).

Links the weekend's meal plan directly to RSVP stay dates (automatic headcount
per day), stores dish photos (WebP, EXIF stripped) for culinary memory, lets
crew members send "Thanks chef!" likes (which feed capped Chef XP in xp.py),
and pushes meal ingredients straight into the event's grocery list in one tap.
"""
from __future__ import annotations

from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

import achievements
from activity import add_audit, clip
from auth import get_current_user
from database import get_db
from limiter import account_key, limiter
from models import EventMeal, EventMealLike, EventRSVP, GroceryItem, LanEvent, User
from router_settings import is_feature_enabled
from uploads import remove_upload, save_image_upload

router = APIRouter()

MEAL_UPLOAD_SUBDIR = "meals"
UPLOAD_SUBDIR = MEAL_UPLOAD_SUBDIR
VALID_SLOTS = ("breakfast", "lunch", "dinner", "snack")
SLOT_ORDER = {s: i for i, s in enumerate(VALID_SLOTS)}
MAX_MEALS_PER_EVENT = 30


class MealIn(BaseModel):
    meal_date: date
    slot: str = Field("dinner")
    title: str = Field(..., min_length=1, max_length=140)
    description: Optional[str] = Field(None, max_length=600)
    chef_user_id: Optional[int] = None


class MealUpdate(BaseModel):
    meal_date: Optional[date] = None
    slot: Optional[str] = None
    title: Optional[str] = Field(None, min_length=1, max_length=140)
    description: Optional[str] = Field(None, max_length=600)
    chef_user_id: Optional[int] = None


class GroceryIngredientIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    quantity: Optional[str] = Field(None, max_length=40)


class MealToGroceriesIn(BaseModel):
    items: List[GroceryIngredientIn] = Field(..., min_length=1, max_length=20)


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "meals"):
        raise HTTPException(404, "Meals module is not enabled")


def _active_rsvps(db: Session, event_id: int) -> List[EventRSVP]:
    return (
        db.query(EventRSVP)
        .join(User, EventRSVP.user_id == User.id)
        .filter(EventRSVP.event_id == event_id, EventRSVP.status == "in", User.is_active == True)  # noqa: E712
        .all()
    )


def _rsvp_headcount(rsvps: List[EventRSVP], event: LanEvent, target_date: date) -> int:
    count = 0
    for r in rsvps:
        if r.status != "in":
            continue
        start = r.arrival_date or event.start_date
        end = r.departure_date or event.end_date
        if start <= target_date <= end:
            count += 1
    return count


def _serialize(meal: EventMeal, event: LanEvent, rsvps: List[EventRSVP], viewer_id: int) -> dict:
    likes = meal.likes or []
    likers = [lk.user.username for lk in likes if lk.user is not None]
    liked_by_me = any(lk.user_id == viewer_id for lk in likes)
    return {
        "id": meal.id,
        "event_id": meal.event_id,
        "meal_date": meal.meal_date.isoformat(),
        "slot": meal.slot,
        "title": meal.title,
        "description": meal.description,
        "chef_user_id": meal.chef_user_id,
        "chef_username": meal.chef.username if meal.chef else None,
        "chef_avatar_url": meal.chef.avatar_url if meal.chef else None,
        "photo_url": meal.photo_url,
        "created_by": meal.created_by,
        "created_at": meal.created_at.isoformat() if meal.created_at else None,
        "attendees_count": _rsvp_headcount(rsvps, event, meal.meal_date),
        "likes_count": len(likes),
        "liked_by_me": liked_by_me,
        "likers": likers,
    }


def _can_edit(meal: EventMeal, user: User) -> bool:
    return user.role == "admin" or meal.created_by == user.id or (meal.chef_user_id is not None and meal.chef_user_id == user.id)


def _is_attendee(db: Session, event_id: int, user_id: int) -> bool:
    return (
        db.query(EventRSVP.id)
        .filter(EventRSVP.event_id == event_id, EventRSVP.user_id == user_id, EventRSVP.status == "in")
        .first()
        is not None
    )


def _require_attendee(db: Session, event_id: int, user: User, *, allow_admin: bool = False) -> None:
    if allow_admin and user.role == "admin":
        return
    if not _is_attendee(db, event_id, user.id):
        raise HTTPException(403, "Only attendees RSVP'd 'in' can perform this action")


def _validate_meal_date(event: LanEvent, meal_date: date) -> None:
    if meal_date < event.start_date or meal_date > event.end_date:
        raise HTTPException(400, "Meal date must fall within the event dates")


@router.get("/event/{event_id}")
def list_event_meals(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")

    rsvps = _active_rsvps(db, event_id)
    meals = (
        db.query(EventMeal)
        .options(
            selectinload(EventMeal.chef),
            selectinload(EventMeal.likes).selectinload(EventMealLike.user),
        )
        .filter(EventMeal.event_id == event_id)
        .all()
    )
    meals.sort(key=lambda m: (m.meal_date, SLOT_ORDER.get(m.slot, 99), m.id))
    return [_serialize(m, event, rsvps, current_user.id) for m in meals]


@router.post("/event/{event_id}")
@limiter.limit("30/hour", key_func=account_key)
def create_meal(
    request: Request,
    event_id: int,
    data: MealIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    _require_attendee(db, event_id, current_user, allow_admin=True)
    _validate_meal_date(event, data.meal_date)
    if data.slot not in VALID_SLOTS:
        raise HTTPException(400, f"Invalid meal slot (allowed: {', '.join(VALID_SLOTS)})")
    if db.query(EventMeal.id).filter(EventMeal.event_id == event_id).count() >= MAX_MEALS_PER_EVENT:
        raise HTTPException(400, "Maximum number of meals reached for this event")
    if data.chef_user_id is not None:
        if not db.query(User.id).filter(User.id == data.chef_user_id, User.is_active == True).first():  # noqa: E712
            raise HTTPException(404, "Chef user not found")
        if not _is_attendee(db, event_id, data.chef_user_id):
            raise HTTPException(400, "Chef must be RSVP'd 'in' for this event")

    meal = EventMeal(
        event_id=event_id,
        meal_date=data.meal_date,
        slot=data.slot,
        title=data.title.strip(),
        description=(data.description or "").strip() or None,
        chef_user_id=data.chef_user_id,
        created_by=current_user.id,
    )
    db.add(meal)
    db.flush()
    if meal.chef_user_id:
        chef = db.query(User).filter(User.id == meal.chef_user_id).first()
        if chef:
            achievements.sync_user_achievements(db, chef, notify=True)
    db.commit()
    db.refresh(meal)
    from xp import invalidate_ledger
    invalidate_ledger()
    rsvps = _active_rsvps(db, event_id)
    return _serialize(meal, event, rsvps, current_user.id)


@router.put("/{meal_id}")
def update_meal(
    meal_id: int,
    data: MealUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    meal = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes).selectinload(EventMealLike.user))
        .filter(EventMeal.id == meal_id)
        .first()
    )
    if not meal:
        raise HTTPException(404, "Meal not found")
    if not _can_edit(meal, current_user):
        raise HTTPException(403, "Forbidden")
    event = db.query(LanEvent).filter(LanEvent.id == meal.event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")

    fields = data.model_fields_set
    if "slot" in fields and data.slot is not None:
        if data.slot not in VALID_SLOTS:
            raise HTTPException(400, f"Invalid meal slot (allowed: {', '.join(VALID_SLOTS)})")
        meal.slot = data.slot
    if "meal_date" in fields and data.meal_date is not None:
        _validate_meal_date(event, data.meal_date)
        meal.meal_date = data.meal_date
    if "title" in fields and data.title is not None:
        meal.title = data.title.strip()
    if "description" in fields:
        meal.description = (data.description or "").strip() or None
    if "chef_user_id" in fields and data.chef_user_id != meal.chef_user_id:
        if meal.likes:
            raise HTTPException(409, "Cannot reassign chef once a meal has received thanks")
        if data.chef_user_id is not None:
            if not db.query(User.id).filter(User.id == data.chef_user_id, User.is_active == True).first():  # noqa: E712
                raise HTTPException(404, "Chef user not found")
            if not _is_attendee(db, meal.event_id, data.chef_user_id):
                raise HTTPException(400, "Chef must be RSVP'd 'in' for this event")
        add_audit(
            db, current_user.id, "meal_chef_changed",
            clip(f"meal {meal.id} ({meal.title}): {meal.chef_user_id} -> {data.chef_user_id}"),
        )
        meal.chef_user_id = data.chef_user_id

    db.flush()
    if meal.chef_user_id:
        chef = db.query(User).filter(User.id == meal.chef_user_id).first()
        if chef:
            achievements.sync_user_achievements(db, chef, notify=True)
    db.commit()
    from xp import invalidate_ledger
    invalidate_ledger()
    db.refresh(meal)
    rsvps = _active_rsvps(db, meal.event_id)
    return _serialize(meal, event, rsvps, current_user.id)


@router.delete("/{meal_id}")
def delete_meal(
    meal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    meal = db.query(EventMeal).filter(EventMeal.id == meal_id).first()
    if not meal:
        raise HTTPException(404, "Meal not found")
    if not _can_edit(meal, current_user):
        raise HTTPException(403, "Forbidden")

    old_photo = meal.photo_url
    db.delete(meal)
    db.commit()
    if old_photo:
        remove_upload(old_photo, MEAL_UPLOAD_SUBDIR)
    from xp import invalidate_ledger
    invalidate_ledger()
    return {"ok": True}


@router.post("/{meal_id}/photo")
async def upload_meal_photo(
    meal_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    meal = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes).selectinload(EventMealLike.user))
        .filter(EventMeal.id == meal_id)
        .first()
    )
    if not meal:
        raise HTTPException(404, "Meal not found")
    # Any crew member at the LAN can snap a photo of the dish for culinary memory!
    url = await save_image_upload(
        file,
        subdir=MEAL_UPLOAD_SUBDIR,
        prefix=f"meal_{meal.id}",
        box=(1200, 1200),
        quality=82,
        replaces=meal.photo_url,
    )
    meal.photo_url = url
    db.flush()
    if meal.chef_user_id:
        chef = db.query(User).filter(User.id == meal.chef_user_id).first()
        if chef:
            achievements.sync_user_achievements(db, chef, notify=True)
    db.commit()
    db.refresh(meal)
    event = db.query(LanEvent).filter(LanEvent.id == meal.event_id).first()
    rsvps = _active_rsvps(db, meal.event_id)
    return _serialize(meal, event, rsvps, current_user.id)


@router.delete("/{meal_id}/photo")
def delete_meal_photo(
    meal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    meal = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes).selectinload(EventMealLike.user))
        .filter(EventMeal.id == meal_id)
        .first()
    )
    if not meal:
        raise HTTPException(404, "Meal not found")
    if not _can_edit(meal, current_user):
        raise HTTPException(403, "Forbidden")
    old = meal.photo_url
    meal.photo_url = None
    db.commit()
    if old:
        remove_upload(old, MEAL_UPLOAD_SUBDIR)
    event = db.query(LanEvent).filter(LanEvent.id == meal.event_id).first()
    rsvps = _active_rsvps(db, meal.event_id)
    return _serialize(meal, event, rsvps, current_user.id)


@router.post("/{meal_id}/like")
@limiter.limit("60/minute", key_func=account_key)
def toggle_meal_like(
    request: Request,
    meal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    meal = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes).selectinload(EventMealLike.user))
        .filter(EventMeal.id == meal_id)
        .first()
    )
    if not meal:
        raise HTTPException(404, "Meal not found")
    _require_attendee(db, meal.event_id, current_user, allow_admin=False)
    if meal.chef_user_id is not None and meal.chef_user_id == current_user.id:
        raise HTTPException(400, "The chef cannot thank themselves")

    existing = (
        db.query(EventMealLike)
        .filter(EventMealLike.meal_id == meal_id, EventMealLike.user_id == current_user.id)
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()
    else:
        db.add(EventMealLike(meal_id=meal_id, user_id=current_user.id))
        try:
            db.flush()
            achievements.sync_user_achievements(db, current_user, notify=True)
            if meal.chef_user_id:
                chef = db.query(User).filter(User.id == meal.chef_user_id).first()
                if chef:
                    achievements.sync_user_achievements(db, chef, notify=True)
            db.commit()
        except IntegrityError:
            db.rollback()

    from xp import invalidate_ledger
    invalidate_ledger()

    db.expire(meal, ["likes"])
    meal = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes).selectinload(EventMealLike.user))
        .filter(EventMeal.id == meal_id)
        .first()
    )
    event = db.query(LanEvent).filter(LanEvent.id == meal.event_id).first()
    rsvps = _active_rsvps(db, meal.event_id)
    return _serialize(meal, event, rsvps, current_user.id)


@router.post("/{meal_id}/to-groceries")
def push_meal_to_groceries(
    meal_id: int,
    data: MealToGroceriesIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    if not is_feature_enabled(db, "groceries"):
        raise HTTPException(400, "Groceries module is not enabled")
    meal = db.query(EventMeal).filter(EventMeal.id == meal_id).first()
    if not meal:
        raise HTTPException(404, "Meal not found")

    created = 0
    for item in data.items:
        name = item.name.strip()
        if not name:
            continue
        db.add(
            GroceryItem(
                event_id=meal.event_id,
                category=meal.title[:60],
                name=name,
                quantity=(item.quantity or "").strip() or None,
                assigned_to=meal.chef_user_id,
                is_bought=False,
                created_by=current_user.id,
            )
        )
        created += 1
    db.commit()
    return {"created": created}
