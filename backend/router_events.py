import secrets
from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, UploadFile, File
from fastapi.responses import Response
from sqlalchemy.orm import Session, joinedload, selectinload
from sqlalchemy import func, select, text

from database import get_db
from models import (
    AppSetting, LanEvent, EventRSVP, EventInvite, Expense, SettlementPayment, SettlementPlan, Transfer,
    Announcement, CapturedMatch, Card, CardBooster, CardFace, CardListing, ChatMessage, ChatMessageMention,
    ChatMessageReaction, ChatPollOption, ChatPollVote, EventBingoCell, EventBingoVote, EventCarpool, EventCarpoolPassenger, EventFloorplan,
    EventFloorplanSeat, EventChecklist, EventChecklistField, EventMeal,
    EventMealLike, EventReminderSent,
    GameServer, GameSession, GearItem,
    EventTrophy, EventTrophyWinner, GroceryItem, LanCountdownSent, LolMatch, MediaItem, RecapShare,
    ScheduleBlock, SouvenirDeck, SouvenirWithdrawalRequest, Tournament, WarmUpSession,
)
from schemas import (
    EventCreate, EventUpdate, EventOut, EventRSVPIn, EventRSVPAdjust, EventInviteOut, EventInviteValidate,
)
from auth import get_current_user, require_admin, require_treasurer
from activity import add_activity, add_audit
from event_utils import has_started, local_now, local_to_utc, local_today
from limiter import limiter
from discord_notify import send_event_announcement
from uploads import remove_upload, rotate_image_file, save_image_upload
from router_chat import PIN_KEY as CHAT_PIN_KEY, UPLOAD_SUBDIR as CHAT_UPLOAD_SUBDIR, thread_event
from router_meals import UPLOAD_SUBDIR as MEAL_UPLOAD_SUBDIR
from router_presence import effective_live_status
from router_settings import get_setting, is_feature_enabled
from ics_utils import build_event_ics
import achievements
import models

router = APIRouter()

_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I/L — hand-typed by guests
# 10 characters out of 32 = 50 bits: out of reach of guessing through the
# (rate-limited) validate route. Codes generated before 1.3.4 had 6.
INVITE_CODE_LENGTH = 10


def _generate_invite_code(db: Session) -> str:
    while True:
        code = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(INVITE_CODE_LENGTH))
        if not db.query(EventInvite).filter(EventInvite.code == code).first():
            return code


def _seats_left(event: LanEvent, rsvp_count: int) -> int | None:
    return None if event.capacity is None else max(0, event.capacity - rsvp_count)


def _rsvp_in(
    db: Session, event: LanEvent, user_id: int, arrival_date: date, departure_date: date
) -> EventRSVP:
    if arrival_date > departure_date:
        raise HTTPException(400, "Arrival date must be on or before departure date")
    if arrival_date < event.start_date or departure_date > event.end_date:
        raise HTTPException(
            400, f"Dates must fall within the event window ({event.start_date} — {event.end_date})"
        )

    if event.capacity:
        in_count = (
            db.query(func.count(EventRSVP.id))
            .join(models.User, EventRSVP.user_id == models.User.id)
            .filter(EventRSVP.event_id == event.id, EventRSVP.status == "in", models.User.is_active == True)  # noqa: E712
            .scalar() or 0
        )
        existing = db.query(EventRSVP).filter(
            EventRSVP.event_id == event.id, EventRSVP.user_id == user_id
        ).first()
        if in_count >= event.capacity and (not existing or existing.status != "in"):
            raise HTTPException(400, f"Event is at full capacity ({event.capacity})")

    rsvp = db.query(EventRSVP).filter(
        EventRSVP.event_id == event.id, EventRSVP.user_id == user_id
    ).first()
    if rsvp:
        rsvp.status = "in"
        rsvp.arrival_date = arrival_date
        rsvp.departure_date = departure_date
    else:
        rsvp = EventRSVP(
            event_id=event.id,
            user_id=user_id,
            status="in",
            arrival_date=arrival_date,
            departure_date=departure_date,
        )
        db.add(rsvp)
    return rsvp


def _enrich(event: LanEvent, db: Session, user_id: int) -> LanEvent:
    return _enrich_many([event], db, user_id)[0]


def _enrich_many(events: list, db: Session, user_id: int) -> list:
    """Attendees, the viewer's own RSVP and the lock flag for a list of events:
    three queries for the list, not three per event (Q-7 of the 2026-10-20
    review — the Events page did 3N+2 for N events)."""
    if not events:
        return events
    ids = [e.id for e in events]
    today = local_today(db)
    in_rsvps = (
        db.query(EventRSVP)
        .join(models.User, EventRSVP.user_id == models.User.id)
        .options(joinedload(EventRSVP.user))
        .filter(EventRSVP.event_id.in_(ids), EventRSVP.status == "in", models.User.is_active == True)  # noqa: E712
        .all()
    )
    by_event: dict = {}
    for r in in_rsvps:
        by_event.setdefault(r.event_id, []).append(r)
    mine = {
        r.event_id: r
        for r in db.query(EventRSVP).filter(EventRSVP.event_id.in_(ids), EventRSVP.user_id == user_id).all()
    }
    for event in events:
        rows = sorted(by_event.get(event.id, []), key=lambda r: r.arrival_date or date.max)
        event.rsvp_count = len(rows)
        event.attendees = [
            {
                "user_id": r.user_id,
                "username": r.user.username,
                "avatar_url": r.user.avatar_url,
                "arrival_date": r.arrival_date,
                "departure_date": r.departure_date,
            }
            for r in rows
        ]
        rsvp = mine.get(event.id)
        event.my_rsvp = rsvp.status if rsvp else None
        event.my_arrival_date = rsvp.arrival_date if rsvp else None
        event.my_departure_date = rsvp.departure_date if rsvp else None
        event.attendance_locked = has_started(event, today)
    return events


@router.get("/", response_model=list[EventOut])
def list_events(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    events = db.query(LanEvent).order_by(LanEvent.start_date).all()
    return _enrich_many(events, db, current_user.id)


@router.get("/{event_id}", response_model=EventOut)
def get_event(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    return _enrich(event, db, current_user.id)


@router.post("/", response_model=EventOut, status_code=201)
def create_event(
    data: EventCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_admin),
):
    if data.end_date < data.start_date:
        raise HTTPException(400, "End date must be on or after start date")
    event = LanEvent(
        title=data.title,
        description=data.description,
        location=data.location,
        start_date=data.start_date,
        end_date=data.end_date,
        capacity=data.capacity,
        planning_can_propose=data.planning_can_propose,
        planning_can_vote=data.planning_can_vote,
        created_by=current_user.id,
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    add_audit(db, current_user.id, "event_created", f"Event: {event.title}")
    db.commit()
    background_tasks.add_task(send_event_announcement, event.id)
    return _enrich(event, db, current_user.id)


@router.put("/{event_id}", response_model=EventOut)
def update_event(
    event_id: int,
    data: EventUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_admin),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    changes = data.model_dump(exclude_unset=True)
    old_start, old_end = event.start_date, event.end_date
    new_start = changes.get("start_date") or old_start
    new_end = changes.get("end_date") or old_end
    if new_end < new_start:
        raise HTTPException(400, "End date must be on or after start date")
    for field, value in changes.items():
        setattr(event, field, value)
    event.start_date, event.end_date = new_start, new_end

    if (new_start, new_end) != (old_start, old_end):
        # Postponing the LAN as a whole moves everyone's stay with it —
        # otherwise every RSVP falls outside the new window, everyone counts 0
        # nights and the treasury reads "all settled". A resize leaves the
        # RSVPs alone: the split clamps them to the new window.
        shift = new_start - old_start
        if shift and new_end - old_end == shift:
            for rsvp in db.query(EventRSVP).filter(EventRSVP.event_id == event.id).all():
                if rsvp.arrival_date:
                    rsvp.arrival_date += shift
                if rsvp.departure_date:
                    rsvp.departure_date += shift
            for meal in db.query(EventMeal).filter(EventMeal.event_id == event.id).all():
                if meal.meal_date:
                    meal.meal_date += shift
        add_audit(
            db, current_user.id, "event_dates_changed",
            f"Event: {event.title} — {old_start}→{old_end} became {new_start}→{new_end}",
        )
    db.commit()
    db.refresh(event)
    return _enrich(event, db, current_user.id)


@router.post("/{event_id}/cover", response_model=EventOut)
async def upload_event_cover(
    event_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    if current_user.id != event.created_by and current_user.role != "admin":
        raise HTTPException(403, "Forbidden")

    event.cover_image_url = await save_image_upload(
        file, subdir="covers", prefix=f"event_cover_{event_id}", box=(1200, 675),
        replaces=event.cover_image_url,
    )
    db.commit()
    db.refresh(event)
    return _enrich(event, db, current_user.id)


@router.post("/{event_id}/cover/rotate", response_model=EventOut)
def rotate_event_cover(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    if current_user.id != event.created_by and current_user.role != "admin":
        raise HTTPException(403, "Forbidden")
    if not event.cover_image_url:
        raise HTTPException(400, "No cover image to rotate")

    event.cover_image_url = rotate_image_file(
        event.cover_image_url, subdir="covers", prefix=f"event_cover_{event_id}",
    )
    db.commit()
    db.refresh(event)
    return _enrich(event, db, current_user.id)


@router.delete("/{event_id}")
def delete_event(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_admin),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    # The treasury's writes take the same lock: a payment recorded while the
    # event is being deleted is either seen by the check below, or written
    # after the event is gone, where its foreign key refuses it.
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))
    if _cards_handed_out(db, event.id):
        raise HTTPException(
            409,
            "Cards were handed out at this event (boosters, cards or a locked Souvenir deck): "
            "deleting it would take them out of the crew's collections.",
        )
    if _payments_recorded(db, event.id):
        raise HTTPException(
            409,
            "Transfers were recorded for this event: deleting it would erase who already paid whom. "
            "Delete its transfers in the treasury first.",
        )
    if _trophies_awarded(db, event.id):
        raise HTTPException(
            409,
            "Trophies were revealed at this event: deleting it would take them, and their XP, away from "
            "their winners. Undo their reveal first.",
        )
    add_audit(db, current_user.id, "event_deleted", f"Event: {event.title}")
    chat_images, meal_images = _clear_event_children(db, event)
    db.delete(event)  # the ORM cascades: RSVPs, sponsors, prizes, planning blocks, trophy editions
    db.commit()
    for url in chat_images:  # after the commit: a failed delete keeps its files
        remove_upload(url, CHAT_UPLOAD_SUBDIR)
    for url in meal_images:
        remove_upload(url, MEAL_UPLOAD_SUBDIR)
    from xp import invalidate_ledger  # lazy: xp imports router_settings

    invalidate_ledger()  # its chat messages and chef likes counted in the XP ledger
    return {"ok": True}


# Every table pointing at lan_events, and what happens to its rows when the
# event goes (foreign keys are enforced since 1.6.0, Q-3 of the 2026-10-20
# review: a table missing here makes the delete fail instead of leaving
# orphans; tests/test_foreign_keys.py walks the schema to keep this complete).
# Kept but detached: the players' history outlives the event row. Expenses
# show up again in the treasury's "unassigned" banner for the treasurer to
# re-file; photos stay in the gallery.
_DETACHED = (Expense, MediaItem, Tournament, LolMatch, GameSession, CapturedMatch, WarmUpSession)
# Deleted with it: they mean nothing without the event. Transfers and paid
# markers are listed for completeness only: delete_event refuses while any
# exists (_payments_recorded), so each one goes through its own audited
# deletion first. A frozen plan with no payment left is only a pairing of
# who owes whom, recomputed from the expenses when they're filed again.
# A game server set for this LAN only goes too (a permanent one has no event).
_DELETED = (
    SettlementPayment, Transfer, SettlementPlan, Announcement, EventInvite, EventReminderSent,
    LanCountdownSent, GearItem, GroceryItem, RecapShare, EventChecklist, CardFace, SouvenirDeck,
    GameServer, EventFloorplanSeat, EventFloorplan, EventBingoCell, EventCarpool,
)


def _cards_handed_out(db: Session, event_id: int) -> bool:
    """Boosters, cards, listings or withdrawal requests for this event's faces,
    or a locked Souvenir deck: what deleting the event would take away from
    members. A draft deck and faces nobody holds go with the event."""
    faces = select(CardFace.id).where(CardFace.event_id == event_id)
    checks = (
        db.query(CardBooster.id).filter(CardBooster.event_id == event_id),
        db.query(Card.id).filter(Card.face_id.in_(faces)),
        db.query(CardListing.id).filter(CardListing.face_id.in_(faces)),
        db.query(SouvenirWithdrawalRequest.id).filter(SouvenirWithdrawalRequest.face_id.in_(faces)),
        db.query(SouvenirDeck.id).filter(SouvenirDeck.event_id == event_id, SouvenirDeck.status == "locked"),
    )
    return any(q.first() is not None for q in checks)


def _trophies_awarded(db: Session, event_id: int) -> bool:
    """A revealed trophy with a winner: XP and a showcase entry its winners
    keep. Undoing the reveal (audited) is how an admin takes one back."""
    return (
        db.query(EventTrophy.id)
        .join(EventTrophyWinner, EventTrophyWinner.event_trophy_id == EventTrophy.id)
        .filter(EventTrophy.event_id == event_id, EventTrophy.status == "revealed")
        .first()
        is not None
    )


def _payments_recorded(db: Session, event_id: int) -> bool:
    """Transfers or "paid" markers for this event: who already paid whom.
    Deleting them with the event would leave its detached expenses owed again
    in full the day they're filed under another event."""
    return any(
        q.first() is not None
        for q in (
            db.query(Transfer.id).filter(Transfer.event_id == event_id),
            db.query(SettlementPayment.id).filter(SettlementPayment.event_id == event_id),
        )
    )


def _clear_event_children(db: Session, event: LanEvent) -> tuple[list[str], list[str]]:
    """Detach or delete what points at the event, children before parents.
    Bulk statements: they run now, in this order, before the ORM's flush.
    Returns (chat_images, meal_images) to delete once committed."""
    for model in _DETACHED:
        db.query(model).filter(model.event_id == event.id).update(
            {model.event_id: None}, synchronize_session=False
        )
    # The chat: since 1.6.0 one thread for the crew (router_chat.py), so its
    # messages stay — handed to the LAN a new message would go to. Only with
    # no other LAN left do they go: the reply links and the pins first (they
    # point at messages), then poll votes (they point at poll choices), poll
    # choices, mentions and reactions, then the messages and their images.
    db.query(LanEvent).filter(LanEvent.id == event.id).update(
        {LanEvent.pinned_message_id: None}, synchronize_session=False
    )
    heir = thread_event(db, exclude_id=event.id)
    chat_images: list[str] = []
    if heir is not None:
        db.query(ChatMessage).filter(ChatMessage.event_id == event.id).update(
            {ChatMessage.event_id: heir.id}, synchronize_session=False
        )
    else:
        messages = select(ChatMessage.id).where(ChatMessage.event_id == event.id)
        db.query(ChatMessage).filter(ChatMessage.event_id == event.id).update(
            {ChatMessage.reply_to_id: None}, synchronize_session=False
        )
        db.query(AppSetting).filter(AppSetting.key == CHAT_PIN_KEY).update(
            {AppSetting.value: None}, synchronize_session=False
        )
        db.query(WarmUpSession).filter(WarmUpSession.chat_message_id.in_(messages)).update(
            {WarmUpSession.chat_message_id: None}, synchronize_session=False
        )
        for model in (ChatPollVote, ChatPollOption, ChatMessageMention, ChatMessageReaction):
            db.query(model).filter(model.message_id.in_(messages)).delete(synchronize_session=False)
        chat_images = [
            url for (url,) in db.query(ChatMessage.image_url).filter(
                ChatMessage.event_id == event.id, ChatMessage.image_url.isnot(None),
            ).all()
        ]
        db.query(ChatMessage).filter(ChatMessage.event_id == event.id).delete(synchronize_session=False)
    checklists = select(EventChecklist.id).where(EventChecklist.event_id == event.id)
    db.query(EventChecklistField).filter(EventChecklistField.checklist_id.in_(checklists)).delete(
        synchronize_session=False
    )
    meals = select(EventMeal.id).where(EventMeal.event_id == event.id)
    db.query(EventMealLike).filter(EventMealLike.meal_id.in_(meals)).delete(synchronize_session=False)
    meal_images = [
        url for (url,) in db.query(EventMeal.photo_url).filter(
            EventMeal.event_id == event.id, EventMeal.photo_url.isnot(None),
        ).all()
    ]
    db.query(EventMeal).filter(EventMeal.event_id == event.id).delete(synchronize_session=False)
    bingo_cells = select(EventBingoCell.id).where(EventBingoCell.event_id == event.id)
    db.query(EventBingoVote).filter(EventBingoVote.cell_id.in_(bingo_cells)).delete(synchronize_session=False)
    carpool_ids = select(EventCarpool.id).where(EventCarpool.event_id == event.id)
    db.query(EventCarpoolPassenger).filter(EventCarpoolPassenger.carpool_id.in_(carpool_ids)).delete(
        synchronize_session=False
    )
    for model in _DELETED:
        db.query(model).filter(model.event_id == event.id).delete(synchronize_session=False)
    return chat_images, meal_images


# ── RSVP ──────────────────────────────────────────────────────────────────────

@router.post("/{event_id}/rsvp")
def rsvp_in(
    event_id: int,
    data: EventRSVPIn,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    _refuse_if_locked(db, event)

    _rsvp_in(db, event, current_user.id, data.arrival_date, data.departure_date)
    db.flush()
    achievements.sync_user_achievements(db, current_user, notify=True)
    db.commit()
    return {"status": "in", "arrival_date": data.arrival_date, "departure_date": data.departure_date}


@router.delete("/{event_id}/rsvp")
def rsvp_out(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if event:
        _refuse_if_locked(db, event)
    rsvp = db.query(EventRSVP).filter(
        EventRSVP.event_id == event_id, EventRSVP.user_id == current_user.id
    ).first()
    if rsvp:
        rsvp.status = "out"
        db.commit()
    return {"status": "out"}


def _refuse_if_locked(db: Session, event: LanEvent) -> None:
    # Once the LAN has started, a member changing their own nights (or
    # leaving) moves everyone else's share: that goes through a treasurer.
    if has_started(event, local_today(db)):
        raise HTTPException(
            409, "The LAN has started: arrival and departure are locked. Ask the treasurer or an admin."
        )


def _describe_rsvp(rsvp) -> str:
    if rsvp is None or rsvp.status != "in":
        return "not attending"
    return f"{rsvp.arrival_date} → {rsvp.departure_date}"


@router.put("/{event_id}/rsvps/{user_id}")
def adjust_rsvp(
    event_id: int,
    user_id: int,
    data: EventRSVPAdjust,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_treasurer),
):
    """A treasurer or an admin sets a member's attendance — the only way to
    change it once the LAN has started (someone stays a night more or less,
    a latecomer). Logged in the audit trail, and the member is notified,
    since it moves everyone's share."""
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    member = db.query(models.User).filter(models.User.id == user_id).first()
    # A deleted member can still be taken out of an event (their RSVP is kept
    # on purpose and freezes them into a started event's split), never put in.
    if not member or (member.deleted_at is not None and data.status == "in"):
        raise HTTPException(404, "User not found")

    rsvp = db.query(EventRSVP).filter(EventRSVP.event_id == event_id, EventRSVP.user_id == user_id).first()
    before = _describe_rsvp(rsvp)
    if data.status == "in":
        if not data.arrival_date or not data.departure_date:
            raise HTTPException(400, "Arrival and departure dates are required")
        rsvp = _rsvp_in(db, event, user_id, data.arrival_date, data.departure_date)
    elif rsvp:
        rsvp.status = "out"
    after = _describe_rsvp(rsvp)
    if after == before:
        return {"status": data.status, "changed": False}

    add_audit(
        db, current_user.id, "rsvp_adjusted",
        f"{member.username} @ {event.title}: {before} became {after}",
    )
    if member.id != current_user.id and member.deleted_at is None:
        add_activity(
            db, user_id=current_user.id, action="rsvp_adjusted",
            description=(
                f"set your stay at {event.title} to {after}"
                if data.status == "in" else f"marked you as not attending {event.title}"
            ),
            entity_type="event", entity_id=event.id, recipient_user_id=member.id,
        )
    db.commit()
    return {"status": data.status, "changed": True}


# ── Invite codes ──────────────────────────────────────────────────────────────

def _invite_out(invite: EventInvite, event: LanEvent, db: Session) -> dict:
    rsvp_count = (
        db.query(func.count(EventRSVP.id))
        .filter(EventRSVP.event_id == event.id, EventRSVP.status == "in")
        .scalar() or 0
    )
    return {
        "id": invite.id,
        "event_id": event.id,
        "code": invite.code,
        "event_title": event.title,
        "capacity": event.capacity,
        "rsvp_count": rsvp_count,
        "seats_left": _seats_left(event, rsvp_count),
        "created_by": invite.created_by,
        "created_at": invite.created_at,
    }


@router.get("/{event_id}/invite", response_model=EventInviteOut | None)
def get_event_invite(
    event_id: int,
    db: Session = Depends(get_db),
    _: models.User = Depends(require_admin),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    invite = db.query(EventInvite).filter(EventInvite.event_id == event_id).first()
    return _invite_out(invite, event, db) if invite else None


@router.post("/{event_id}/invite", response_model=EventInviteOut, status_code=201)
def create_event_invite(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_admin),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")

    invite = db.query(EventInvite).filter(EventInvite.event_id == event_id).first()
    code = _generate_invite_code(db)
    if invite:
        invite.code = code
    else:
        invite = EventInvite(event_id=event_id, code=code, created_by=current_user.id)
        db.add(invite)
    db.commit()
    db.refresh(invite)
    add_audit(db, current_user.id, "event_invite_created", f"Event: {event.title}, code: {code}")
    db.commit()
    return _invite_out(invite, event, db)


@router.delete("/{event_id}/invite")
def revoke_event_invite(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(require_admin),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    invite = db.query(EventInvite).filter(EventInvite.event_id == event_id).first()
    if not invite:
        raise HTTPException(404, "No invite code for this event")
    add_audit(db, current_user.id, "event_invite_revoked", f"Event: {event.title if event else event_id}")
    db.delete(invite)
    db.commit()
    return {"ok": True}


def lookup_event_invite(db: Session, code: str) -> tuple[LanEvent, bool] | tuple[None, None]:
    """Resolve an invite code to (event, is_full), or (None, None) if unknown —
    or if its event is over: a code shared in a group chat months ago must not
    keep creating accounts."""
    invite = db.query(EventInvite).filter(EventInvite.code == code.upper()).first()
    if not invite:
        return None, None
    event = db.query(LanEvent).filter(LanEvent.id == invite.event_id).first()
    if not event or event.end_date < local_today(db):
        return None, None
    rsvp_count = (
        db.query(func.count(EventRSVP.id))
        .filter(EventRSVP.event_id == event.id, EventRSVP.status == "in")
        .scalar() or 0
    )
    full = event.capacity is not None and rsvp_count >= event.capacity
    return event, full


@router.get("/{event_id}/live")
def get_event_live(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Aggregate everything happening right now during an active LAN (1.8.0-rc2 Jalon 3)."""
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")

    today = local_today(db)
    here_now = local_now(db)
    now_utc = datetime.utcnow()
    is_live = event.start_date <= today <= event.end_date

    now_slots = []
    next_slots = []
    if is_feature_enabled(db, "planning"):
        horizon = here_now + timedelta(hours=6)
        blocks = (
            db.query(ScheduleBlock)
            .filter(
                ScheduleBlock.event_id == event_id,
                ScheduleBlock.status == "locked",
                ScheduleBlock.locked_start.isnot(None),
                ScheduleBlock.locked_end.isnot(None),
                ScheduleBlock.locked_end > here_now,
                ScheduleBlock.locked_start <= horizon,
            )
            .order_by(ScheduleBlock.locked_start.asc())
            .limit(8)
            .all()
        )
        for b in blocks:
            item = {
                "id": b.id,
                "game": b.game,
                "start": local_to_utc(db, b.locked_start).isoformat(),
                "end": local_to_utc(db, b.locked_end).isoformat(),
                "color": b.color,
            }
            if b.locked_start <= here_now < b.locked_end:
                now_slots.append(item)
            elif b.locked_start > here_now:
                next_slots.append(item)

    active_tournaments = []
    tournaments = (
        db.query(Tournament)
        .options(selectinload(Tournament.matches))
        .filter(
            Tournament.event_id == event_id,
            Tournament.status.notin_(("pending", "completed")),
        )
        .order_by(Tournament.id.asc())
        .all()
    )
    for t in tournaments:
        pending_matches = sum(1 for m in t.matches if m.status != "completed" and m.team_a_id and m.team_b_id)
        active_tournaments.append(
            {
                "id": t.id,
                "game_name": t.game_name,
                "bracket_type": t.bracket_type,
                "status": t.status,
                "pending_matches": pending_matches,
            }
        )

    upcoming_meals = []
    if is_feature_enabled(db, "meals"):
        meals = (
            db.query(EventMeal)
            .options(joinedload(EventMeal.chef))
            .filter(EventMeal.event_id == event_id, EventMeal.meal_date == today)
            .order_by(EventMeal.id.asc())
            .all()
        )
        slot_order = {"breakfast": 0, "lunch": 1, "dinner": 2, "snack": 3}
        meals.sort(key=lambda m: (slot_order.get(m.slot, 9), m.id))
        for ml in meals:
            upcoming_meals.append(
                {
                    "id": ml.id,
                    "slot": ml.slot,
                    "title": ml.title,
                    "chef_username": ml.chef.username if ml.chef else None,
                }
            )

    my_seat_number = None
    if is_feature_enabled(db, "floorplan"):
        seat_row = (
            db.query(EventFloorplanSeat.seat_number)
            .filter(EventFloorplanSeat.event_id == event_id, EventFloorplanSeat.user_id == current_user.id)
            .first()
        )
        if seat_row is not None:
            my_seat_number = seat_row[0]

    crew_statuses = []
    attendees = (
        db.query(models.User)
        .join(EventRSVP, EventRSVP.user_id == models.User.id)
        .filter(
            EventRSVP.event_id == event_id,
            EventRSVP.status == "in",
            models.User.is_active.is_(True),
            models.User.deleted_at.is_(None),
        )
        .all()
    )
    for u in attendees:
        st, note = effective_live_status(u, now_utc)
        if st:
            crew_statuses.append(
                {
                    "user_id": u.id,
                    "username": u.username,
                    "avatar_url": u.avatar_url,
                    "live_status": st,
                    "live_status_note": note,
                }
            )

    checked_in_count = 0
    if is_feature_enabled(db, "floorplan"):
        checked_in_count = int(
            db.query(func.count(EventFloorplanSeat.id))
            .filter(EventFloorplanSeat.event_id == event.id, EventFloorplanSeat.checked_in_at.isnot(None))
            .scalar()
            or 0
        )

    return {
        "event_id": event.id,
        "event_title": event.title,
        "is_live": is_live,
        "server_time": now_utc.isoformat(),
        "now_slots": now_slots,
        "next_slots": next_slots[:4],
        "active_tournaments": active_tournaments,
        "upcoming_meals": upcoming_meals,
        "my_seat_number": my_seat_number,
        "checked_in_count": checked_in_count,
        "crew_statuses": crew_statuses,
    }


@router.get("/invite/validate/{code}", response_model=EventInviteValidate)
@limiter.limit("20/minute")
def validate_event_invite(request: Request, code: str, db: Session = Depends(get_db)):
    event, full = lookup_event_invite(db, code)
    if not event:
        return EventInviteValidate(valid=False)
    return EventInviteValidate(
        valid=True,
        full=full,
        event_id=event.id,
        event_title=event.title,
        event_start=event.start_date,
        event_end=event.end_date,
    )


@router.get("/{event_id}/calendar.ics")
def export_event_ics(
    event_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    rsvp = (
        db.query(EventRSVP)
        .filter(EventRSVP.event_id == event_id, EventRSVP.user_id == current_user.id, EventRSVP.status == "in")
        .first()
    )
    start_d = (rsvp.arrival_date if rsvp and rsvp.arrival_date else event.start_date)
    end_d = (rsvp.departure_date if rsvp and rsvp.departure_date else event.end_date)
    base = (get_setting(db, "app_url") or str(request.base_url)).strip().rstrip("/")
    ics = build_event_ics(
        event_id=event.id,
        title=event.title,
        start_date=start_d,
        end_date=end_d,
        location=event.location,
        description=event.description,
        url=f"{base}/events/{event.id}" if base else None,
    )
    safe_slug = "".join(c if c.isalnum() or c in "-_" else "-" for c in event.title.lower()).strip("-") or f"lan-{event.id}"
    return Response(
        content=ics,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug[:48]}.ics"'},
    )
