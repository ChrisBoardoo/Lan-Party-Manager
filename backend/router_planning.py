"""Planning "Calendar View" — /api/planning

One calendar per event (1.6.0, md/1.plan/planning_refonte_google_calendar.md):
a member selects a slot on the grid, then either locks it ("it's set") or
proposes it to the crew, who answer "I'm in" / "can't make it" on that very
slot. Before 1.6.0 a proposal was a game name without a time and members
approval-voted on hours one by one, on a heatmap per game: those proposals
wait in a "to place" list, and their hour votes stay in block_votes
(`hour_vote`) but count for nothing.

Times are naive, in the instance's local time, and on the half hour. A LAN's
nights run past midnight, so a day of the planning goes from 10:00 to 04:00
the next morning: a session from 23:00 to 02:00 is one block, filed under the
day it started. Every slot fits in one such day, and that day is one of the
event's.

Behaviour is governed by two independent per-event toggles (with a global
default): `can_propose` and `can_vote`. Both on = "Friends LAN", both off =
"Professional LAN" (only admins create, change and lock slots), propose-off +
vote-on = "admins propose, members vote".

Every write is serialized (BEGIN IMMEDIATE): a double click on "Propose",
"Lock" or "I'm in" sends the same request twice, and both copies would pass
their checks before either one wrote.

All endpoints are gated by the `planning` feature flag (non-admins get 404 when
it's off; admins always pass so they can configure it first).
"""
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

import achievements
from typing import Dict, Iterable, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import and_, func, or_, text
from sqlalchemy.orm import Session

from database import get_db
from models import ScheduleBlock, BlockVote, LanEvent, EventRSVP, User
from schemas import (
    ScheduleBlockCreate, ScheduleBlockUpdate, ScheduleBlockOut, BlockLock, BlockResponseSet,
    PlanningEventOut, ViewPreferenceSet,
)
from router_settings import require_feature, planning_defaults
from activity import add_activity
from limiter import account_key, limiter

router = APIRouter()

# A LAN's calendar is a few dozen slots. These stop one account from filling
# it (slots feed the kiosk and "coming up"): per member and per event, admins
# aside for the first; and per account and minute for the route itself.
MAX_BLOCKS_PER_MEMBER = 40
MAX_BLOCKS_PER_EVENT = 300
CREATE_RATE = "20/minute"


# ── The planning day ────────────────────────────────────────────────────────────
# The one place these rules live; the calendar's axis comes from the same
# constants (PlanningEventOut.planning_day_*_hour).

PLANNING_DAY_START_HOUR = 10  # a day of the planning starts at 10:00…
PLANNING_DAY_END_HOUR = 4     # …and ends at 04:00 the next morning
SLOT_STEP_MINUTES = 30        # times are on the hour or the half hour
MIN_SLOT = timedelta(minutes=SLOT_STEP_MINUTES)


def planning_day(dt: datetime) -> Optional[date]:
    """The day of the planning a start time belongs to: its own date from
    10:00 on, the day before until 04:00 (a LAN's night). None from 04:00 to
    10:00, when no day of the planning runs."""
    if dt.hour >= PLANNING_DAY_START_HOUR:
        return dt.date()
    if dt.hour < PLANNING_DAY_END_HOUR:
        return dt.date() - timedelta(days=1)
    return None


def planning_day_end(day: date) -> datetime:
    return datetime.combine(day + timedelta(days=1), time(PLANNING_DAY_END_HOUR))


def check_slot(start: datetime, end: datetime, event: LanEvent) -> date:
    """400 unless [start, end) is a valid slot of this event; returns its day
    of the planning. The frontend shows `detail` as is: plain sentences."""
    for dt in (start, end):
        if dt.tzinfo is not None:
            # An instant (a toISOString() in UTC) would land hours off once
            # read as local time: refuse it rather than guess.
            raise HTTPException(400, "Send local times without a timezone")
        if dt.minute % SLOT_STEP_MINUTES or dt.second or dt.microsecond:
            raise HTTPException(400, "Times must be on the hour or the half hour")
    if end - start < MIN_SLOT:
        raise HTTPException(400, "A slot ends at least 30 minutes after it starts")
    day = planning_day(start)
    if day is None:
        raise HTTPException(400, "A slot can't start between 04:00 and 10:00")
    if end > planning_day_end(day):
        raise HTTPException(400, "A slot must fit in one day of the planning: from 10:00 to 04:00 the next morning")
    if day < event.start_date or day > event.end_date:
        raise HTTPException(400, "This slot is outside the event's days")
    return day


def _answer_day(start: datetime) -> date:
    # A proposal placed through the pre-1.6.0 API may start at 08:00, outside
    # any day of the planning: its calendar date stands in.
    return planning_day(start) or start.date()


# ── Helpers ─────────────────────────────────────────────────────────────────────

def _serialize_writes(db: Session) -> None:
    """Take SQLite's write lock before the checks (card_trades.lock): a double
    click's second request then sees what the first one wrote."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _event_or_404(db: Session, event_id: int) -> LanEvent:
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    return event


def _block_or_404(db: Session, block_id: int) -> ScheduleBlock:
    block = db.query(ScheduleBlock).filter(ScheduleBlock.id == block_id).first()
    if not block:
        raise HTTPException(404, "Schedule block not found")
    return block


def _effective_toggles(db: Session, event: LanEvent) -> tuple[bool, bool]:
    """Resolve (can_propose, can_vote): the per-event override if set, else the
    global default from app_settings."""
    default_propose, default_vote = planning_defaults(db)
    propose = event.planning_can_propose if event.planning_can_propose is not None else default_propose
    vote = event.planning_can_vote if event.planning_can_vote is not None else default_vote
    return bool(propose), bool(vote)


def _my_rsvp(db: Session, event_id: int, user_id: int) -> EventRSVP | None:
    return (
        db.query(EventRSVP)
        .filter(
            EventRSVP.event_id == event_id,
            EventRSVP.user_id == user_id,
            EventRSVP.status == "in",
        )
        .first()
    )


@dataclass
class _Viewer:
    """Who's asking, and the event's mode: what can_edit/can_lock and the
    write permissions are computed from."""
    user: User
    pro: bool  # "Professional LAN": proposals and votes both off

    def may_manage(self, block: ScheduleBlock) -> bool:
        """Change, delete, lock or unlock a slot: its author or an admin; in a
        Professional LAN, admins only."""
        return self.user.role == "admin" or (not self.pro and block.created_by == self.user.id)


def _viewer(db: Session, event: LanEvent, user: User) -> _Viewer:
    can_propose, can_vote = _effective_toggles(db, event)
    return _Viewer(user=user, pro=not can_propose and not can_vote)


def _require_manage(viewer: _Viewer, block: ScheduleBlock) -> None:
    if viewer.may_manage(block):
        return
    if viewer.pro:
        raise HTTPException(403, "Only an admin can change the planning of a Professional LAN")
    raise HTTPException(403, "Only the slot's author or an admin can change it")


def _current_slot(block: ScheduleBlock) -> Tuple[Optional[datetime], Optional[datetime]]:
    if block.status == "locked":
        return block.locked_start, block.locked_end
    return block.proposed_start, block.proposed_end


def _is_placed(block: ScheduleBlock) -> bool:
    return block.proposed_start is not None and block.proposed_end is not None


Answer = Tuple[int, bool, str]  # (user_id, available, username)


def _counted_answers(db: Session, event_id: int, block_ids: Optional[Iterable[int]] = None) -> Dict[int, List[Answer]]:
    """The answers that count, by block, in one query: given to the block's
    current slot (slot_start = proposed_start — moving a proposal leaves the
    others behind, kept but stale), not an hour vote of the old heatmap, and
    from an active member still "in" for the event. One row per member and
    slot (the unique key), so yes_users can't outgrow the event's attendance."""
    query = (
        db.query(BlockVote.block_id, BlockVote.user_id, BlockVote.available, User.username)
        .join(ScheduleBlock, ScheduleBlock.id == BlockVote.block_id)
        .join(User, User.id == BlockVote.user_id)
        .join(EventRSVP, and_(
            EventRSVP.event_id == ScheduleBlock.event_id,
            EventRSVP.user_id == BlockVote.user_id,
        ))
        .filter(
            ScheduleBlock.event_id == event_id,
            BlockVote.slot_start == ScheduleBlock.proposed_start,
            BlockVote.hour_vote.is_(False),
            EventRSVP.status == "in",
            User.is_active == True,  # noqa: E712
        )
    )
    if block_ids is not None:
        query = query.filter(BlockVote.block_id.in_(list(block_ids)))
    answers: Dict[int, List[Answer]] = {}
    for block_id, user_id, available, username in query.all():
        answers.setdefault(block_id, []).append((user_id, bool(available), username))
    return answers


def _blocks_out(db: Session, event_id: int, blocks: List[ScheduleBlock], viewer: _Viewer) -> List[ScheduleBlockOut]:
    """ScheduleBlockOut for each block, with three queries whatever their
    number: the answers, and the authors' names."""
    if not blocks:
        return []
    answers = _counted_answers(db, event_id, None if len(blocks) > 1 else [blocks[0].id])
    authors = dict(
        db.query(User.id, User.username).filter(User.id.in_({b.created_by for b in blocks})).all()
    )
    out = []
    for block in blocks:
        given = answers.get(block.id, [])
        yes = sorted((name for _, available, name in given if available), key=str.lower)
        mine = next((available for uid, available, _ in given if uid == viewer.user.id), None)
        manage = viewer.may_manage(block)
        out.append(ScheduleBlockOut(
            id=block.id,
            event_id=block.event_id,
            game=block.game,
            proposed_start=block.proposed_start,
            proposed_end=block.proposed_end,
            status=block.status,
            locked_start=block.locked_start,
            locked_end=block.locked_end,
            color=block.color,
            created_by=block.created_by,
            created_by_username=authors.get(block.created_by),
            created_at=block.created_at,
            yes_count=len(yes),
            no_count=len(given) - len(yes),
            my_response=mine,
            yes_users=yes,
            can_edit=manage,
            can_lock=manage,
        ))
    return out


def _block_out(db: Session, block: ScheduleBlock, viewer: _Viewer) -> ScheduleBlockOut:
    db.refresh(block)
    return _blocks_out(db, block.event_id, [block], viewer)[0]


def _count_blocks(db: Session, event_id: int, user_id: Optional[int] = None) -> int:
    query = db.query(func.count(ScheduleBlock.id)).filter(ScheduleBlock.event_id == event_id)
    if user_id is not None:
        query = query.filter(ScheduleBlock.created_by == user_id)
    return query.scalar() or 0


def _same_slot_taken(db: Session, event_id: int, game: str, start: datetime, end: datetime) -> bool:
    """The same game on the same slot already: a double click's second
    request, or a crewmate who proposed it first (answer theirs instead)."""
    return db.query(ScheduleBlock.id).filter(
        ScheduleBlock.event_id == event_id,
        func.lower(ScheduleBlock.game) == game.lower(),
        or_(
            and_(ScheduleBlock.proposed_start == start, ScheduleBlock.proposed_end == end),
            and_(ScheduleBlock.locked_start == start, ScheduleBlock.locked_end == end),
        ),
    ).first() is not None


# ── Read ────────────────────────────────────────────────────────────────────────

@router.get("/events/{event_id}", response_model=PlanningEventOut)
def get_planning(
    event_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Everything the PLAN page needs for one event in a single call."""
    event = _event_or_404(db, event_id)
    can_propose, can_vote = _effective_toggles(db, event)
    viewer = _Viewer(user=user, pro=not can_propose and not can_vote)
    rsvp = _my_rsvp(db, event_id, user.id)
    blocks = (
        db.query(ScheduleBlock)
        .filter(ScheduleBlock.event_id == event_id)
        .order_by(ScheduleBlock.id)
        .all()
    )
    return PlanningEventOut(
        event_id=event.id,
        event_start=event.start_date,
        event_end=event.end_date,
        can_propose=can_propose,
        can_vote=can_vote,
        my_arrival_date=rsvp.arrival_date if rsvp else None,
        my_departure_date=rsvp.departure_date if rsvp else None,
        is_attending=rsvp is not None,
        my_schedule_view=user.planning_schedule_view,
        planning_day_start_hour=PLANNING_DAY_START_HOUR,
        planning_day_end_hour=PLANNING_DAY_END_HOUR,
        blocks=_blocks_out(db, event.id, blocks, viewer),
    )


@router.patch("/view-preference")
def set_view_preference(
    data: ViewPreferenceSet,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Save the current user's Schedule tab display preference (list/calendar)
    on their account — deliberately narrow (just this one field), not a
    general-purpose preferences endpoint."""
    user.planning_schedule_view = data.view
    db.commit()
    return {"ok": True}


# ── Create / change / delete ──────────────────────────────────────────────────────

@router.post("/events/{event_id}/blocks", response_model=ScheduleBlockOut, status_code=201)
@limiter.limit(CREATE_RATE, key_func=account_key)
def create_block(
    request: Request,
    event_id: int,
    data: ScheduleBlockCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """A slot selected on the calendar, proposed or locked straight away.
    Either needs `can_propose` (or an admin): locking directly is the author's
    right in a Friends LAN, and in a Professional LAN only admins create
    anything, both toggles being off. A member also has to be "in" for the
    event, like for an answer: its calendar belongs to those who come."""
    _serialize_writes(db)
    event = _event_or_404(db, event_id)
    can_propose, _ = _effective_toggles(db, event)
    if user.role != "admin":
        if not can_propose:
            raise HTTPException(403, "Proposing games is disabled for this event")
        if _my_rsvp(db, event_id, user.id) is None:
            raise HTTPException(403, "RSVP to the event before adding to its planning")
        if _count_blocks(db, event_id, user.id) >= MAX_BLOCKS_PER_MEMBER:
            raise HTTPException(409, f"You already have {MAX_BLOCKS_PER_MEMBER} slots on this planning")
    if _count_blocks(db, event_id) >= MAX_BLOCKS_PER_EVENT:
        raise HTTPException(409, f"This planning is full ({MAX_BLOCKS_PER_EVENT} slots)")
    check_slot(data.start, data.end, event)
    if _same_slot_taken(db, event_id, data.game, data.start, data.end):
        raise HTTPException(409, f"{data.game} is already on the calendar at this time")

    block = ScheduleBlock(
        event_id=event_id,
        game=data.game,
        color=data.color,
        created_by=user.id,
        # A locked block keeps its slot as the proposed one too: unlocking
        # turns it back into a proposal on the same slot.
        proposed_start=data.start,
        proposed_end=data.end,
        status="locked" if data.lock else "proposed",
        locked_start=data.start if data.lock else None,
        locked_end=data.end if data.lock else None,
    )
    db.add(block)
    db.flush()
    if data.lock:
        add_activity(db, user.id, "block_locked", f"Locked {block.game}", "schedule_block", block.id)
    else:
        add_activity(db, user.id, "block_proposed", f"Proposed {block.game}", "schedule_block", block.id)
    db.commit()
    return _block_out(db, block, _viewer(db, event, user))


@router.patch("/blocks/{block_id}", response_model=ScheduleBlockOut)
def update_block(
    block_id: int,
    data: ScheduleBlockUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Move, resize, rename or recolor the current slot. Moving a proposal
    makes the answers given so far stale (to answer again); they stay in the
    table. Placing a pre-1.6.0 proposal ("to place") takes both start and end."""
    _serialize_writes(db)
    block = _block_or_404(db, block_id)
    event = _event_or_404(db, block.event_id)
    viewer = _viewer(db, event, user)
    _require_manage(viewer, block)

    if data.start is not None or data.end is not None:
        current_start, current_end = _current_slot(block)
        start = data.start if data.start is not None else current_start
        end = data.end if data.end is not None else current_end
        if start is None or end is None:
            raise HTTPException(400, "Give both a start and an end to place this proposal")
        check_slot(start, end, event)
        block.proposed_start, block.proposed_end = start, end
        if block.status == "locked":
            block.locked_start, block.locked_end = start, end
    if data.game is not None:
        block.game = data.game
    if "color" in data.model_fields_set:
        block.color = data.color
    db.commit()
    return _block_out(db, block, viewer)


@router.delete("/blocks/{block_id}")
def delete_block(
    block_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    _serialize_writes(db)
    block = _block_or_404(db, block_id)
    event = _event_or_404(db, block.event_id)
    _require_manage(_viewer(db, event, user), block)
    db.delete(block)  # its answers (and old hour votes) go with it: the ORM cascades
    db.commit()
    return {"ok": True}


# ── Answer ────────────────────────────────────────────────────────────────────────

@router.put("/blocks/{block_id}/response", response_model=ScheduleBlockOut)
def set_response(
    block_id: int,
    data: BlockResponseSet,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Answer a proposal's current slot: "I'm in" (true), "can't make it"
    (false), or take the answer back (null). An answer is only given by a
    member who is "in", on a day of the planning within their own arrival and
    departure dates (honest slots). Taking it back is always possible."""
    _serialize_writes(db)
    block = _block_or_404(db, block_id)
    event = _event_or_404(db, block.event_id)
    can_propose, can_vote = _effective_toggles(db, event)
    if user.role != "admin" and not can_vote:
        raise HTTPException(403, "Voting is disabled for this event")
    if block.status != "proposed" or not _is_placed(block):
        raise HTTPException(409, "Only a proposal placed on the calendar can be answered")

    row = (
        db.query(BlockVote)
        .filter(
            BlockVote.block_id == block.id,
            BlockVote.user_id == user.id,
            BlockVote.slot_start == block.proposed_start,
        )
        .first()
    )
    if data.available is None:
        # An hour vote of the old heatmap on that hour isn't an answer: it
        # stays (it counts for nothing, and the monthly contract counted it).
        if row is not None and not row.hour_vote:
            db.delete(row)
    else:
        rsvp = _my_rsvp(db, event.id, user.id)
        if rsvp is None:
            raise HTTPException(400, "RSVP to the event before answering")
        day = _answer_day(block.proposed_start)
        if day < (rsvp.arrival_date or event.start_date) or day > (rsvp.departure_date or event.end_date):
            raise HTTPException(400, "This slot is outside your arrival/departure dates")
        if row is None:
            db.add(BlockVote(
                block_id=block.id, user_id=user.id, slot_start=block.proposed_start, available=data.available,
            ))
        else:
            # The unique key (block, member, slot) holds one row: an old hour
            # vote on that very hour becomes the answer.
            row.available = data.available
            row.hour_vote = False
    db.flush()
    achievements.sync_user_achievements(db, user, notify=True)
    db.commit()
    return _block_out(db, block, _Viewer(user=user, pro=not can_propose and not can_vote))


# ── Lock / unlock ─────────────────────────────────────────────────────────────────

@router.post("/blocks/{block_id}/lock", response_model=ScheduleBlockOut)
def lock_block(
    block_id: int,
    data: Optional[BlockLock] = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Lock a proposal, on its proposed slot unless the body says otherwise
    (a missing `start` or `end` is taken from the proposed slot). Locking on
    another slot moves the proposal there too, so its answers then stand
    for the slot they were given to — stale."""
    data = data or BlockLock()
    _serialize_writes(db)
    block = _block_or_404(db, block_id)
    event = _event_or_404(db, block.event_id)
    viewer = _viewer(db, event, user)
    _require_manage(viewer, block)
    if block.status == "locked":
        raise HTTPException(409, "This slot is already locked")
    if not _is_placed(block) and data.start is None and data.end is None:
        raise HTTPException(409, "Place this proposal on the calendar before locking it")
    start = data.start if data.start is not None else block.proposed_start
    end = data.end if data.end is not None else block.proposed_end
    if start is None or end is None:
        raise HTTPException(400, "Give both a start and an end to place this proposal")
    check_slot(start, end, event)

    block.status = "locked"
    block.proposed_start, block.proposed_end = start, end
    block.locked_start, block.locked_end = start, end
    if "color" in data.model_fields_set:
        block.color = data.color
    add_activity(db, user.id, "block_locked", f"Locked {block.game}", "schedule_block", block.id)
    db.commit()
    return _block_out(db, block, viewer)


@router.post("/blocks/{block_id}/unlock", response_model=ScheduleBlockOut)
def unlock_block(
    block_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("planning")),
):
    """Back to a proposal, on the slot it was locked on: the answers given to
    that slot count again."""
    _serialize_writes(db)
    block = _block_or_404(db, block_id)
    event = _event_or_404(db, block.event_id)
    viewer = _viewer(db, event, user)
    _require_manage(viewer, block)
    if block.status != "locked":
        raise HTTPException(409, "This slot isn't locked")
    # Blocks locked before 1.6.0 had their proposed slot apart (or none).
    block.proposed_start, block.proposed_end = block.locked_start, block.locked_end
    block.status = "proposed"
    block.locked_start = None
    block.locked_end = None
    db.commit()
    return _block_out(db, block, viewer)
