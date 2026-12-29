"""WAN Warmup — express between-LAN online gaming sessions (1.8.0-rc1).

Allows any active crew member to spin up a quick game session ("WAN Warmup")
on the Hub and Craving Chat in 10 seconds, collect 1-tap RSVPs ('in' | 'late' | 'out')
with strict max-player enforcement, push Web Push reminders 15 minutes before
start, and feed the monthly contract (`quests.py` `warmup_join`).
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import func, text
from sqlalchemy.orm import Session, selectinload

import achievements
import push
from database import SessionLocal, get_db
from auth import get_current_user
from event_utils import local_day_start_utc, local_today
from limiter import account_key, limiter
from models import (
    CapturedMatch,
    CapturedMatchPlayer,
    ChatMessage,
    LanEvent,
    LolMatch,
    LolMatchPlayer,
    User,
    WarmUpRSVP,
    WarmUpSession,
)
from router_settings import get_setting, is_feature_enabled
from ics_utils import build_warmup_ics
from schemas import WarmUpActiveOut, WarmUpCreate, WarmUpRsvpIn, WarmUpRsvpOut, WarmUpSessionOut

logger = logging.getLogger(__name__)

router = APIRouter()

WARMUP_LIFETIME_HOURS = 4
WARMUP_MAX_ACTIVE_PER_USER = 1
_VALID_RSVPS = ("in", "late", "out")


def _to_naive_utc(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _require_enabled(db: Session) -> None:
    if not is_feature_enabled(db, "warmups"):
        raise HTTPException(404, "WAN Warmup is not enabled")


def _lock(db: Session) -> None:
    if db.bind and db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _session_load_options():
    return (
        selectinload(WarmUpSession.creator),
        selectinload(WarmUpSession.rsvps).selectinload(WarmUpRSVP.user),
    )


def _load_session(db: Session, session_id: int) -> Optional[WarmUpSession]:
    return (
        db.query(WarmUpSession)
        .options(*_session_load_options())
        .filter(WarmUpSession.id == session_id)
        .first()
    )


def _bump_chat_message(db: Session, chat_message_id: Optional[int]) -> None:
    if chat_message_id is None:
        return
    db.query(ChatMessage).filter(ChatMessage.id == chat_message_id).update(
        {ChatMessage.updated_at: datetime.utcnow()}, synchronize_session=False
    )


def serialize_warmup(session: WarmUpSession, viewer_id: int) -> WarmUpSessionOut:
    """Build WarmUpSessionOut, keeping only active non-deleted RSVP rows."""
    order = {"in": 0, "late": 1, "out": 2}
    active_rsvps = [
        r for r in session.rsvps
        if r.user is not None and r.user.is_active and r.user.deleted_at is None
    ]
    active_rsvps.sort(key=lambda r: (order.get(r.status, 9), (r.user.username or "").lower()))

    my_status: Optional[str] = None
    in_count = 0
    late_count = 0
    rsvps_out: list[WarmUpRsvpOut] = []
    for r in active_rsvps:
        if r.user_id == viewer_id:
            my_status = r.status
        if r.status == "in":
            in_count += 1
        elif r.status == "late":
            late_count += 1
        rsvps_out.append(
            WarmUpRsvpOut(
                user_id=r.user_id,
                username=r.user.username,
                avatar_url=r.user.avatar_url,
                status=r.status,
                updated_at=r.updated_at,
            )
        )

    return WarmUpSessionOut(
        id=session.id,
        created_by=session.created_by,
        creator_username=session.creator.username if session.creator else "Unknown",
        creator_avatar_url=session.creator.avatar_url if session.creator else None,
        event_id=session.event_id,
        chat_message_id=session.chat_message_id,
        game_name=session.game_name,
        note=session.note,
        starts_at=session.starts_at,
        expires_at=session.expires_at,
        max_players=session.max_players,
        status=session.status,
        in_count=in_count,
        late_count=late_count,
        my_status=my_status,
        rsvps=rsvps_out,
        recap_posted_at=session.recap_posted_at,
        created_at=session.created_at,
    )


def _upcoming_and_last_lan(db: Session) -> tuple[Optional[LanEvent], Optional[LanEvent]]:
    today = local_today(db)
    upcoming = (
        db.query(LanEvent)
        .filter(LanEvent.end_date >= today)
        .order_by(LanEvent.start_date.asc(), LanEvent.id.asc())
        .first()
    )
    last_past = (
        db.query(LanEvent)
        .filter(LanEvent.end_date < today)
        .order_by(LanEvent.end_date.desc(), LanEvent.id.desc())
        .first()
    )
    return upcoming, last_past


@router.get("/active", response_model=WarmUpActiveOut)
def list_active_warmups(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    now = datetime.utcnow()
    sessions = (
        db.query(WarmUpSession)
        .options(*_session_load_options())
        .filter(WarmUpSession.status == "open", WarmUpSession.expires_at > now)
        .order_by(WarmUpSession.starts_at.asc(), WarmUpSession.id.asc())
        .all()
    )

    upcoming, last_past = _upcoming_and_last_lan(db)
    count_q = db.query(func.count(WarmUpSession.id)).filter(WarmUpSession.status != "cancelled")
    if last_past is not None:
        cutoff = local_day_start_utc(db, last_past.end_date + timedelta(days=1))
        count_q = count_q.filter(WarmUpSession.starts_at >= cutoff)
    pre_lan_count = int(count_q.scalar() or 0)

    return WarmUpActiveOut(
        sessions=[serialize_warmup(s, current_user.id) for s in sessions],
        pre_lan_count=pre_lan_count,
        next_lan_title=upcoming.title if upcoming else None,
    )


@router.post("/", response_model=WarmUpSessionOut, status_code=201)
@limiter.limit("5/hour", key_func=account_key)
def create_warmup(
    request: Request,
    data: WarmUpCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    now = datetime.utcnow()
    starts_at = _to_naive_utc(data.starts_at)
    if starts_at < now - timedelta(hours=12) or starts_at > now + timedelta(days=14):
        raise HTTPException(400, "Warmup start time must be within the next 14 days")

    active_own = (
        db.query(WarmUpSession.id)
        .filter(
            WarmUpSession.created_by == current_user.id,
            WarmUpSession.status == "open",
            WarmUpSession.expires_at > now,
        )
        .count()
    )
    if current_user.role != "admin" and active_own >= WARMUP_MAX_ACTIVE_PER_USER:
        raise HTTPException(409, "You already have an active WAN Warmup")

    upcoming, _ = _upcoming_and_last_lan(db)
    session = WarmUpSession(
        created_by=current_user.id,
        event_id=upcoming.id if upcoming else None,
        game_name=data.game_name,
        note=data.note,
        starts_at=starts_at,
        expires_at=starts_at + timedelta(hours=WARMUP_LIFETIME_HOURS),
        max_players=data.max_players,
        status="open",
    )
    db.add(session)
    db.flush()

    db.add(WarmUpRSVP(session_id=session.id, user_id=current_user.id, status="in", updated_at=now))

    if is_feature_enabled(db, "craving_chat"):
        from router_chat import thread_event

        chat_ev = thread_event(db)
        if chat_ev is not None:
            msg = ChatMessage(
                event_id=chat_ev.id,
                user_id=current_user.id,
                content=f"⚡ WAN Warmup · {data.game_name}",
                updated_at=now,
            )
            db.add(msg)
            db.flush()
            session.chat_message_id = msg.id

    if data.notify_crew:
        push.queue_warmup_alert(
            db,
            creator_id=current_user.id,
            session_id=session.id,
            text=f"⚡ {current_user.username}: WAN Warmup · {data.game_name}",
        )

    db.flush()
    achievements.sync_user_achievements(db, current_user, notify=True)
    db.commit()
    reloaded = _load_session(db, session.id)
    assert reloaded is not None
    return serialize_warmup(reloaded, current_user.id)


@router.put("/{session_id}/rsvp", response_model=WarmUpSessionOut)
@limiter.limit("30/minute", key_func=account_key)
def rsvp_warmup(
    request: Request,
    session_id: int,
    data: WarmUpRsvpIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    _lock(db)
    now = datetime.utcnow()
    session = db.query(WarmUpSession).filter(WarmUpSession.id == session_id).first()
    if not session:
        raise HTTPException(404, "WAN Warmup not found")
    if session.status != "open" or session.expires_at <= now:
        raise HTTPException(409, "This WAN Warmup is no longer open")

    existing = (
        db.query(WarmUpRSVP)
        .filter(WarmUpRSVP.session_id == session_id, WarmUpRSVP.user_id == current_user.id)
        .first()
    )
    if data.status == "in" and session.max_players is not None:
        other_in = (
            db.query(WarmUpRSVP.id)
            .join(User, User.id == WarmUpRSVP.user_id)
            .filter(
                WarmUpRSVP.session_id == session_id,
                WarmUpRSVP.status == "in",
                WarmUpRSVP.user_id != current_user.id,
                User.is_active.is_(True),
                User.deleted_at.is_(None),
            )
            .count()
        )
        if other_in >= session.max_players:
            raise HTTPException(409, "WAN Warmup is full")

    if existing:
        existing.status = data.status
        existing.updated_at = now
    else:
        db.add(WarmUpRSVP(session_id=session_id, user_id=current_user.id, status=data.status, updated_at=now))

    _bump_chat_message(db, session.chat_message_id)
    db.flush()
    achievements.sync_user_achievements(db, current_user, notify=True)
    # When a second crew member joins, the host also becomes eligible for the
    # anti-farming-guarded `warmup_first_session` (>= 2 active participants).
    if data.status in ("in", "late") and session.created_by != current_user.id:
        host = db.query(User).filter(User.id == session.created_by).first()
        if host is not None:
            achievements.sync_user_achievements(db, host, notify=True)
    db.commit()
    reloaded = _load_session(db, session_id)
    assert reloaded is not None
    return serialize_warmup(reloaded, current_user.id)


@router.post("/{session_id}/cancel", response_model=WarmUpSessionOut)
def cancel_warmup(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    session = db.query(WarmUpSession).filter(WarmUpSession.id == session_id).first()
    if not session:
        raise HTTPException(404, "WAN Warmup not found")
    if session.created_by != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Only the host or an admin can cancel this WAN Warmup")
    if session.status != "cancelled":
        session.status = "cancelled"
        _bump_chat_message(db, session.chat_message_id)
        db.commit()
    reloaded = _load_session(db, session_id)
    assert reloaded is not None
    return serialize_warmup(reloaded, current_user.id)


@router.get("/{session_id}/calendar.ics")
def export_warmup_ics(
    session_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_enabled(db)
    session = _load_session(db, session_id)
    if not session:
        raise HTTPException(404, "Warmup session not found")
    base = (get_setting(db, "app_url") or str(request.base_url)).strip().rstrip("/")
    ics = build_warmup_ics(
        session_id=session.id,
        game_name=session.game_name,
        starts_at=session.starts_at,
        creator_name=session.creator.username if session.creator else None,
        note=session.note,
        url=base or None,
    )
    return Response(
        content=ics,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="wan-warmup-{session.id}.ics"'},
    )


def send_warmup_reminders() -> None:
    """APScheduler job: push a reminder 10–20 min before an open WAN Warmup starts."""
    db = SessionLocal()
    try:
        if not is_feature_enabled(db, "warmups") or not is_feature_enabled(db, "push"):
            return
        now = datetime.utcnow()
        window_start = now + timedelta(minutes=10)
        window_end = now + timedelta(minutes=20)
        due = (
            db.query(WarmUpSession)
            .options(selectinload(WarmUpSession.rsvps).selectinload(WarmUpRSVP.user))
            .filter(
                WarmUpSession.status == "open",
                WarmUpSession.reminded_at.is_(None),
                WarmUpSession.starts_at >= window_start,
                WarmUpSession.starts_at <= window_end,
            )
            .all()
        )
        if not due:
            return
        for session in due:
            attendees = [
                r for r in session.rsvps
                if r.status in ("in", "late") and r.user and r.user.is_active and r.user.deleted_at is None
            ]
            session.reminded_at = now
            count = len(attendees)
            text = f"⚡ WAN Warmup · {session.game_name} ({count} in)"
            for r in attendees:
                push.queue_warmup_reminder(db, user_id=r.user_id, session_id=session.id, text=text)
        db.commit()
    except Exception:
        logger.exception("Failed sending WAN Warmup reminders")
    finally:
        db.close()


def _build_warmup_recap_text(db: Session, session: WarmUpSession) -> str:
    attendees = [
        r for r in session.rsvps
        if r.status in ("in", "late") and r.user and r.user.is_active and r.user.deleted_at is None
    ]
    attendee_ids = [r.user_id for r in attendees]
    names = [r.user.username for r in attendees]
    names_preview = ", ".join(names[:6]) + (f" +{len(names) - 6}" if len(names) > 6 else "")

    window_start = session.starts_at - timedelta(minutes=15)
    window_end = max(session.expires_at, datetime.utcnow()) + timedelta(hours=1)
    tracked_count = 0
    if attendee_ids:
        cap_ids = {
            mid
            for (mid,) in db.query(CapturedMatch.id)
            .join(CapturedMatchPlayer, CapturedMatchPlayer.match_id == CapturedMatch.id)
            .filter(
                CapturedMatch.created_at >= window_start,
                CapturedMatch.created_at <= window_end,
                CapturedMatchPlayer.user_id.in_(attendee_ids),
            )
            .distinct()
            .all()
        }
        lol_ids = {
            mid
            for (mid,) in db.query(LolMatch.id)
            .join(LolMatchPlayer, LolMatchPlayer.match_id == LolMatch.id)
            .filter(
                LolMatch.created_at >= window_start,
                LolMatch.created_at <= window_end,
                LolMatchPlayer.user_id.in_(attendee_ids),
            )
            .distinct()
            .all()
        }
        tracked_count = len(cap_ids) + len(lol_ids)

    parts = [f"🏁 WAN Warmup · {session.game_name}"]
    if names:
        parts.append(f"{len(names)} joueurs ({names_preview})")
    if tracked_count > 0:
        parts.append(f"{tracked_count} match(s) capturé(s)")
    return " — ".join(parts)


def post_single_warmup_recap(db: Session, session: WarmUpSession, actor_id: Optional[int] = None) -> bool:
    """Idempotently post a compact post-session recap in Craving Chat."""
    if session.recap_posted_at is not None or session.status == "cancelled":
        return False
    now = datetime.utcnow()
    if is_feature_enabled(db, "craving_chat"):
        from router_chat import thread_event

        chat_ev = thread_event(db)
        if chat_ev is not None:
            author_id = actor_id or session.created_by
            msg = ChatMessage(
                event_id=chat_ev.id,
                user_id=author_id,
                content=_build_warmup_recap_text(db, session),
                reply_to_id=session.chat_message_id,
                updated_at=now,
            )
            db.add(msg)
    session.recap_posted_at = now
    _bump_chat_message(db, session.chat_message_id)
    return True


@router.post("/{session_id}/recap", response_model=WarmUpSessionOut)
def trigger_warmup_recap(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Host/admin manual trigger to post the post-session WAN Warmup recap in Craving Chat."""
    _require_enabled(db)
    session = _load_session(db, session_id)
    if not session:
        raise HTTPException(404, "WAN Warmup not found")
    if session.created_by != current_user.id and current_user.role != "admin":
        raise HTTPException(403, "Only the host or an admin can post the recap")
    if session.status == "cancelled":
        raise HTTPException(409, "Cannot post a recap for a cancelled WAN Warmup")
    if session.starts_at > datetime.utcnow():
        raise HTTPException(409, "This WAN Warmup has not started yet")
    if post_single_warmup_recap(db, session, actor_id=current_user.id):
        db.commit()
    reloaded = _load_session(db, session_id)
    assert reloaded is not None
    return serialize_warmup(reloaded, current_user.id)


def post_warmup_recaps(db: Optional[Session] = None) -> int:
    """APScheduler job: auto-post a compact recap in Craving Chat after a WAN Warmup ends."""
    own_session = db is None
    sess = db or SessionLocal()
    posted = 0
    try:
        if not is_feature_enabled(sess, "warmups"):
            return 0
        now = datetime.utcnow()
        cutoff = now - timedelta(hours=24)
        ended = (
            sess.query(WarmUpSession)
            .options(*_session_load_options())
            .filter(
                WarmUpSession.status == "open",
                WarmUpSession.recap_posted_at.is_(None),
                WarmUpSession.expires_at <= now,
                WarmUpSession.expires_at >= cutoff,
            )
            .all()
        )
        for s in ended:
            if post_single_warmup_recap(sess, s):
                posted += 1
        if posted:
            sess.commit()
        return posted
    except Exception:
        logger.exception("Failed posting WAN Warmup recaps")
        return posted
    finally:
        if own_session:
            sess.close()
