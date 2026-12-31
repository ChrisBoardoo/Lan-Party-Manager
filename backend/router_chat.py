"""Craving Chat — /api/chat

One continuous thread for the whole crew (decided by CrossWax on 2026-11-13,
"le plus simple à comprendre pour les users"; md/2.features/cravingchat/
craving_chat_suggestions.md). Until 1.6.0 each LAN had its own room, open only
around the LAN and only to its attendees, and the history "disappeared" when
the next LAN came. Now:
- every active member reads and writes, all year round (CrossWax,
  2026-11-25); the `craving_chat` flag still switches it off;
- the thread is every message, by date; the screen marks each LAN with a
  separator, from the LANs' own dates (`lans` in the history);
- a message still belongs to a LAN (`event_id`, NOT NULL): the one in
  progress, else the next one, else the latest (`thread_event`) — the rooms
  of before simply read as one thread, nothing was migrated. No LAN at all
  yet: the thread can be read, not written;
- one pin for the thread (app_settings PIN_KEY), not one per LAN;
- the history comes a page at a time (`before_id`): the thread keeps growing.

Lot 3 (0058): a message can carry a photo or a GIF (POST /messages/image, the
content is then its caption) or be a quick poll (`poll_options` on POST
/messages, the content is its question; POST /messages/{id}/vote).

Real-time delivery reuses router_activity.py's "poll-and-push" WebSocket
idea: chat messages can be *edited* or *reacted to* after the fact with no
new row appearing, so it polls on `updated_at > last_seen_time` (indexed since
0056) — an edit or a reaction both bump `updated_at`, a new message already
has `updated_at == created_at`.

Moderation: a member deletes only their own messages.
"""
import asyncio
import logging
import re
import time

import achievements
from collections import defaultdict, deque
from datetime import date, datetime, timedelta
from typing import Optional

from starlette.concurrency import run_in_threadpool
from fastapi import (
    APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile, WebSocket,
    WebSocketDisconnect,
)
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

import link_preview
from activity import add_activity, add_audit, clip
from auth import (
    WS_RECHECK_EVERY,
    authenticate_websocket,
    close_unauthorized,
    get_current_user,
    session_still_valid,
)
from database import SessionLocal, get_db
from limiter import account_key, limiter
from models import (
    ActivityLog, AppSetting, ChatMessage, ChatMessageMention, ChatMessageReaction, ChatPollOption, ChatPollVote,
    ChatRead, LanEvent, User, WarmUpRSVP, WarmUpSession,
)
from router_warmups import serialize_warmup
from schemas import (
    ChatLinkPreviewOut, ChatMentionOut, ChatMessageCreate, ChatMessageOut, ChatMessageReplyPreview,
    ChatMessageUpdate, ChatNotifyIn, ChatPollOptionOut, ChatPollOut, ChatReactionIn, ChatReactionOut, ChatReadIn,
    ChatSeenOut, ChatThreadOut, ChatUnreadOut, ChatVoteIn, PinnedMessageOut,
)
from event_utils import local_today
from uploads import MAX_IMAGE_BYTES, read_capped, remove_upload, store_image_or_gif
from router_settings import get_setting, is_feature_enabled

logger = logging.getLogger(__name__)

router = APIRouter()

# A page of history: the latest messages first, then older ones on demand.
PAGE_SIZE = 100
PAGE_MAX = 200
EDIT_WINDOW = timedelta(minutes=10)
REPLY_PREVIEW_LEN = 140
# The thread's one pinned message (app_settings; not an admin setting, so not
# in router_settings.ALLOWED_KEYS). Migration 0056 carried the latest LAN pin
# over. Cleared when that message is deleted.
PIN_KEY = "craving_chat_pinned_message_id"
# Lot 2: the unread count stops here (the badge says 99+), and a member who
# asked for every message gets at most one notification per NOTIFY_EVERY.
UNREAD_CAP = 99
NOTIFY_EVERY = timedelta(minutes=10)
# Lot 3: photos and GIFs, under uploads/chat/. A photo is re-encoded to WebP
# within IMAGE_BOX (a phone screen, zoomed); 12 MB at most as sent, like every
# image upload (nginx lets this route through: frontend/nginx.conf).
UPLOAD_SUBDIR = "chat"
IMAGE_BOX = (1600, 1600)
IMAGE_QUALITY = 80
CAPTION_MAX = 2000
# Per account (everyone shares one IP at a LAN): a burst of photos, not a flood.
IMAGE_RATE = "10/minute"
# The thread is open all year: a member types fast, a script floods. A message
# is the costly write (mentions, notifications, a link preview fetched); a
# reaction, a vote, an edit, a delete or a read mark is one row.
MESSAGE_RATE = "30/minute"
ACTION_RATE = "60/minute"

_MESSAGE_LOAD_OPTIONS = (
    selectinload(ChatMessage.user),
    selectinload(ChatMessage.reply_to).selectinload(ChatMessage.user),
    selectinload(ChatMessage.reactions).selectinload(ChatMessageReaction.user),
    selectinload(ChatMessage.mentions).selectinload(ChatMessageMention.user),
    selectinload(ChatMessage.poll_options),
    selectinload(ChatMessage.poll_votes).selectinload(ChatPollVote.user),
    selectinload(ChatMessage.warmup).selectinload(WarmUpSession.creator),
    selectinload(ChatMessage.warmup).selectinload(WarmUpSession.rsvps).selectinload(WarmUpRSVP.user),
)


# ── Helpers ─────────────────────────────────────────────────────────────────────

def _message_or_404(db: Session, message_id: int) -> ChatMessage:
    msg = db.query(ChatMessage).options(*_MESSAGE_LOAD_OPTIONS).filter(ChatMessage.id == message_id).first()
    if not msg:
        raise HTTPException(404, "Message not found")
    return msg


def thread_event(db: Session, today: Optional[date] = None, exclude_id: Optional[int] = None) -> Optional[LanEvent]:
    """The LAN a new message belongs to: the one in progress, else the next
    one, else the latest. None: no LAN yet. `exclude_id`: a LAN being deleted
    (router_events hands its messages to this one)."""
    today = today or local_today(db)
    q = db.query(LanEvent)
    if exclude_id is not None:
        q = q.filter(LanEvent.id != exclude_id)
    return (
        q.filter(LanEvent.start_date <= today, LanEvent.end_date >= today)
        .order_by(LanEvent.start_date.desc(), LanEvent.id.desc()).first()
        or q.filter(LanEvent.start_date > today).order_by(LanEvent.start_date, LanEvent.id).first()
        or q.order_by(LanEvent.start_date.desc(), LanEvent.id.desc()).first()
    )


def _members(db: Session) -> list[User]:
    """Who can be @-mentioned: every active member."""
    return (
        db.query(User)
        .filter(User.is_active == True, User.deleted_at.is_(None))  # noqa: E712
        .order_by(User.username)
        .all()
    )


MAX_MENTIONS_PER_MESSAGE = 10
MENTION_NOTIFY_COOLDOWN = timedelta(minutes=10)


def _resolve_mentions(db: Session, content: str, author_id: int) -> list[User]:
    """Which members does `content` @-mention? Matched against the member list
    (never a free-form "@token" regex), so only someone the autocomplete could
    have proposed is ever recorded or notified — and "@Cross" can't match both
    "CrossWax" and "Crossy". Usernames can't contain '@' or whitespace
    (schemas._check_username); regex-special characters are escaped.
    Capped at MAX_MENTIONS_PER_MESSAGE (2026-12/P3-2)."""
    mentioned = []
    for member in _members(db):
        if member.id == author_id:
            continue
        pattern = r"(?:^|\s)@" + re.escape(member.username) + r"(?=$|\s|[.,!?;:])"
        if re.search(pattern, content, re.IGNORECASE):
            mentioned.append(member)
            if len(mentioned) >= MAX_MENTIONS_PER_MESSAGE:
                break
    return mentioned


def _require_access(db: Session, user: User) -> None:
    """Every active member, all year round; the flag switches the chat off
    (admins pass, to look at it before turning it on — require_feature's
    convention)."""
    if user.role != "admin" and not is_feature_enabled(db, "craving_chat"):
        raise HTTPException(404, "This feature is not enabled")


def _read_row(db: Session, user_id: int) -> ChatRead:
    """The member's place in the thread, created on first use."""
    row = db.get(ChatRead, user_id)
    if row is None:
        row = ChatRead(user_id=user_id, last_read_message_id=0, notify_all=False)
        db.add(row)
    return row


def _notify_subscribers(db: Session, msg: ChatMessage, author: User, skip: set[int]) -> None:
    """Lot 2: a notification for a plain message, to the members who asked for
    every message (`notify_all`), at most one per NOTIFY_EVERY each — the eve
    of a LAN would drown them otherwise. Mentioned members already have theirs.
    An addressed activity, like a mention: the desktop app and Web Push carry it."""
    now = datetime.utcnow()
    rows = (
        db.query(ChatRead)
        .join(User, User.id == ChatRead.user_id)
        .filter(ChatRead.notify_all == True, User.is_active == True, User.deleted_at.is_(None))  # noqa: E712
        .all()
    )
    for row in rows:
        if row.user_id == author.id or row.user_id in skip:
            continue
        if row.last_notified_at is not None and now - row.last_notified_at < NOTIFY_EVERY:
            continue
        row.last_notified_at = now
        add_activity(
            db, user_id=author.id, action="chat_message", description="wrote in the Craving Chat",
            entity_type="chat_message", entity_id=msg.id, recipient_user_id=row.user_id,
        )


def _pin_id(db: Session) -> Optional[int]:
    raw = get_setting(db, PIN_KEY)
    return int(raw) if raw and raw.isdigit() else None


def _set_pin(db: Session, message_id: Optional[int]) -> None:
    row = db.query(AppSetting).filter(AppSetting.key == PIN_KEY).first()
    value = str(message_id) if message_id is not None else None
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=PIN_KEY, value=value))


def _reaction_summaries(msg: ChatMessage, viewer_id: int) -> list[ChatReactionOut]:
    tallies: dict[str, ChatReactionOut] = {}
    for r in msg.reactions:
        tally = tallies.get(r.emoji)
        if tally is None:
            tally = tallies[r.emoji] = ChatReactionOut(emoji=r.emoji, count=0, mine=False, users=[])
        tally.count += 1
        if r.user is not None and r.user.username:
            tally.users.append(r.user.username)
        if r.user_id == viewer_id:
            tally.mine = True
    for tally in tallies.values():
        tally.users.sort(key=str.lower)
    return list(tallies.values())


def _link_preview_out(msg: ChatMessage) -> ChatLinkPreviewOut | None:
    if not msg.link_preview_url:
        return None
    if not (msg.link_preview_title or msg.link_preview_description or msg.link_preview_image_url):
        return None
    return ChatLinkPreviewOut(
        url=msg.link_preview_url,
        title=msg.link_preview_title,
        description=msg.link_preview_description,
        image_url=msg.link_preview_image_url,
        site_name=msg.link_preview_site_name,
    )


def _pinned_out(msg: ChatMessage) -> PinnedMessageOut:
    return PinnedMessageOut(
        id=msg.id,
        user_id=msg.user_id,
        username=msg.user.username,
        avatar_url=msg.user.avatar_url,
        content=msg.content,
        created_at=msg.created_at,
        has_image=msg.image_url is not None,
    )


def _poll_out(msg: ChatMessage, viewer_id: int) -> Optional[ChatPollOut]:
    if not msg.poll_options:
        return None
    voters_by_option: dict[int, list[str]] = defaultdict(list)
    mine = None
    for v in msg.poll_votes:
        if v.user is not None:
            voters_by_option[v.option_id].append(v.user.username)
        if v.user_id == viewer_id:
            mine = v.option_id
    closed = bool(msg.poll_expires_at is not None and datetime.utcnow() >= msg.poll_expires_at)
    return ChatPollOut(
        options=[
            ChatPollOptionOut(
                id=o.id,
                label=o.label,
                count=len(voters_by_option[o.id]),
                voters=sorted(voters_by_option[o.id], key=str.casefold),
            )
            for o in msg.poll_options
        ],
        total=len(msg.poll_votes),
        my_option_id=mine,
        expires_at=msg.poll_expires_at,
        closed=closed,
    )


def _serialize(msg: ChatMessage, viewer_id: int) -> ChatMessageOut:
    reply_to = None
    if msg.reply_to is not None:
        content = msg.reply_to.content
        reply_to = ChatMessageReplyPreview(
            id=msg.reply_to.id,
            username=msg.reply_to.user.username,
            content=content[:REPLY_PREVIEW_LEN] + "…" if len(content) > REPLY_PREVIEW_LEN else content,
            has_image=msg.reply_to.image_url is not None,
        )
    return ChatMessageOut(
        id=msg.id,
        event_id=msg.event_id,
        user_id=msg.user_id,
        username=msg.user.username,
        avatar_url=msg.user.avatar_url,
        is_admin=msg.user.role == "admin",
        content=msg.content,
        created_at=msg.created_at,
        edited_at=msg.edited_at,
        is_mine=msg.user_id == viewer_id,
        reply_to=reply_to,
        reactions=_reaction_summaries(msg, viewer_id),
        link_preview=_link_preview_out(msg),
        mentions=[ChatMentionOut(user_id=m.user_id, username=m.user.username) for m in msg.mentions],
        image_url=msg.image_url,
        poll=_poll_out(msg, viewer_id),
        warmup=serialize_warmup(msg.warmup, viewer_id) if msg.warmup is not None else None,
    )


def _sync_chat_achievements_bg(
    sender_id: int, other_user_ids: list[int], *, check_clock: bool = False
) -> None:
    """Evaluate chat-related achievements in a BackgroundTask after the HTTP
    response has already been sent. On a Raspberry Pi with SQLite,
    `sync_user_achievements` runs dozens of queries (tournaments, bingo, cards,
    XP ledger) — running it inline on POST /api/chat/messages added 300-1500 ms
    of visible stutter to every message. FastAPI's TestClient still executes
    BackgroundTasks synchronously before returning, so tests stay deterministic."""
    db = SessionLocal()
    try:
        sender = db.get(User, sender_id)
        if sender is not None:
            if check_clock:
                achievements.check_clock_message_unlocks(db, sender, is_chat_message=True)
            achievements.sync_user_achievements(db, sender, notify=True)
        seen = {sender_id}
        for uid in other_user_ids:
            if uid in seen:
                continue
            seen.add(uid)
            other = db.get(User, uid)
            if other is not None:
                achievements.sync_user_achievements(db, other, notify=True)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Background chat achievement sync failed for user %s", sender_id)
    finally:
        db.close()


def _fetch_and_store_link_preview(message_id: int, url: str) -> None:
    """Runs in a FastAPI BackgroundTask, after the response for the send/edit
    that scheduled it has already gone out — the message appears instantly,
    the preview card pops in a moment later once this lands (same UX as
    WhatsApp/Discord/Slack), rather than making the sender wait on an
    outbound fetch to an arbitrary external site before their message even
    shows up. Own DB session: the request's session is long closed by the
    time this runs."""
    try:
        preview = link_preview.fetch_preview(url)
    except Exception:
        logger.exception("Link preview fetch crashed for message %s", message_id)
        return
    if not preview:
        return

    db = SessionLocal()
    try:
        msg = db.query(ChatMessage).filter(ChatMessage.id == message_id).first()
        if not msg or link_preview.first_url(msg.content) != url:
            # Deleted, or edited to a different (or no) link, before this
            # background fetch landed — applying a stale preview here would
            # silently reattach a link the sender already removed/changed.
            return
        msg.link_preview_url = preview["url"]
        msg.link_preview_title = preview["title"]
        msg.link_preview_description = preview["description"]
        msg.link_preview_image_url = preview["image_url"]
        msg.link_preview_site_name = preview["site_name"]
        msg.updated_at = datetime.utcnow()  # bump the WS poll watermark
        db.commit()
        _notify_ws_change()
    finally:
        db.close()


# ── REST ──────────────────────────────────────────────────────────────────────

@router.get("/messages", response_model=ChatThreadOut)
def list_messages(
    before_id: Optional[int] = Query(None, ge=1),
    limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_MAX),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """A page of the thread, oldest first: the latest `limit` messages, or the
    ones before `before_id` (scrolling up). With the LANs (the separators) and
    the members (the @-mention list), and whether older messages remain."""
    _require_access(db, user)
    q = db.query(ChatMessage).options(*_MESSAGE_LOAD_OPTIONS)
    if before_id is not None:
        q = q.filter(ChatMessage.id < before_id)
    page = q.order_by(ChatMessage.id.desc()).limit(limit + 1).all()
    has_more = len(page) > limit
    page = page[:limit]
    read = db.get(ChatRead, user.id)
    mine = db.query(ChatMessage.id).filter(ChatMessage.user_id == user.id).order_by(ChatMessage.id.desc()).first()
    seen_by = None
    if mine is not None:
        count = db.query(ChatRead).join(User, User.id == ChatRead.user_id).filter(
            ChatRead.user_id != user.id, ChatRead.last_read_message_id >= mine.id,
            User.is_active == True, User.deleted_at.is_(None),  # noqa: E712
        ).count()
        seen_by = ChatSeenOut(message_id=mine.id, count=count)
    lans = db.query(LanEvent.id, LanEvent.title, LanEvent.start_date, LanEvent.end_date).order_by(
        LanEvent.start_date, LanEvent.id,
    ).all()
    return ChatThreadOut(
        messages=[_serialize(m, user.id) for m in reversed(page)],
        has_more=has_more,
        lans=[{"id": i, "title": t, "start_date": s, "end_date": e} for i, t, s, e in lans],
        members=[{"user_id": m.id, "username": m.username, "avatar_url": m.avatar_url} for m in _members(db)],
        can_write=thread_event(db) is not None,
        last_read_id=read.last_read_message_id if read else 0,
        seen_by=seen_by,
    )


@router.get("/unread", response_model=ChatUnreadOut)
def unread(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """For the badges (Navbar, Hub), polled: messages of others past the last
    one read, up to UNREAD_CAP + 1 (the badge shows 99+). Cheap: an indexed
    count, stopped early."""
    _require_access(db, user)
    read = db.get(ChatRead, user.id)
    last = read.last_read_message_id if read else 0
    count = (
        db.query(ChatMessage.id)
        .filter(ChatMessage.id > last, ChatMessage.user_id != user.id)
        .limit(UNREAD_CAP + 1)
        .count()
    )
    return ChatUnreadOut(count=count, notify_all=bool(read and read.notify_all))


@router.post("/read", response_model=ChatUnreadOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def mark_read(
    request: Request,
    data: ChatReadIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Read up to this message. Only ever forward: an older tab catching up
    can't put the member back. Never past the latest message either: a mark
    beyond it would count every future message as read, for good."""
    _require_access(db, user)
    row = _read_row(db, user.id)
    latest = db.query(func.max(ChatMessage.id)).scalar() or 0
    row.last_read_message_id = max(row.last_read_message_id or 0, min(data.message_id, latest))
    db.commit()
    return unread(db, user)


@router.put("/notify", response_model=ChatUnreadOut)
def set_notify(data: ChatNotifyIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """A notification for every message (at most one per NOTIFY_EVERY), or
    only mentions: the member's choice, off by default."""
    _require_access(db, user)
    _read_row(db, user.id).notify_all = data.enabled
    db.commit()
    return unread(db, user)


@router.post("/messages", response_model=ChatMessageOut, status_code=201)
@limiter.limit(MESSAGE_RATE, key_func=account_key)
def post_message(
    request: Request,
    data: ChatMessageCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_access(db, user)
    event = _writable_event(db)
    reply_to_id = _reply_target(db, data.reply_to_id)
    content = data.content.strip()
    msg = ChatMessage(event_id=event.id, user_id=user.id, content=content, reply_to_id=reply_to_id)
    if data.poll_options:
        msg.poll_options = [ChatPollOption(position=i, label=label) for i, label in enumerate(data.poll_options)]
        if data.poll_duration_minutes is not None:
            msg.poll_expires_at = datetime.utcnow() + timedelta(minutes=data.poll_duration_minutes)
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return _after_post(db, msg, user, background_tasks)


@router.post("/messages/image", response_model=ChatMessageOut, status_code=201)
@limiter.limit(IMAGE_RATE, key_func=account_key)
async def post_image(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    content: str = Form(""),
    reply_to_id: Optional[int] = Form(None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Lot 3: a photo or a GIF, with an optional caption. A photo is
    re-encoded to WebP without its metadata (where it was taken never leaves),
    a GIF is kept as sent (uploads.store_image_or_gif). An empty caption earns
    no XP (xp.counted_chat_messages counts text)."""
    _require_access(db, user)
    event = _writable_event(db)
    caption = content.strip()
    if len(caption) > CAPTION_MAX:
        raise HTTPException(400, f"A caption has at most {CAPTION_MAX} characters")
    reply = _reply_target(db, reply_to_id)
    data = await read_capped(file, MAX_IMAGE_BYTES)
    # Decoding and encoding are CPU work: off the event loop, one image at a time.
    url = await run_in_threadpool(
        store_image_or_gif, data, subdir=UPLOAD_SUBDIR, prefix="chat", box=IMAGE_BOX, quality=IMAGE_QUALITY,
    )
    del data
    msg = ChatMessage(event_id=event.id, user_id=user.id, content=caption, reply_to_id=reply, image_url=url)
    try:
        db.add(msg)
        db.commit()
    except BaseException:
        db.rollback()
        remove_upload(url, UPLOAD_SUBDIR)
        raise
    db.refresh(msg)
    return _after_post(db, msg, user, background_tasks)


def _writable_event(db: Session) -> LanEvent:
    """The LAN a new message goes to; none yet, the thread is read-only."""
    event = thread_event(db)
    if event is None:
        raise HTTPException(409, "The chat opens with the crew's first LAN")
    return event


def _reply_target(db: Session, reply_to_id: Optional[int]) -> Optional[int]:
    if reply_to_id is None:
        return None
    target = db.query(ChatMessage.id).filter(ChatMessage.id == reply_to_id).first()
    if not target:
        raise HTTPException(400, "Message being replied to was not found")
    return target.id


def _after_post(db: Session, msg: ChatMessage, user: User, background_tasks: BackgroundTasks) -> ChatMessageOut:
    """What every new message sets off, once it is stored: mentions and their
    notifications, the every-message subscribers, the author's read mark, the
    link preview."""
    content = msg.content
    mentioned = _resolve_mentions(db, content, user.id)
    mention_cutoff = datetime.utcnow() - MENTION_NOTIFY_COOLDOWN
    recently_notified: set[int] = set()
    if mentioned:
        recently_notified = {
            rid
            for (rid,) in db.query(ActivityLog.recipient_user_id)
            .filter(
                ActivityLog.user_id == user.id,
                ActivityLog.action == "chat_mention",
                ActivityLog.recipient_user_id.in_([m.id for m in mentioned]),
                ActivityLog.created_at >= mention_cutoff,
            )
            .all()
            if rid is not None
        }
    for member in mentioned:
        db.add(ChatMessageMention(message_id=msg.id, user_id=member.id))
        # 2026-12/P3-2: throttle repeat mention notifications per (sender, recipient)
        # pair to at most once every 10 min so mention spam can't flood Web Push.
        if member.id in recently_notified:
            continue
        # recipient_user_id-scoped: only this member's feed and desktop app
        # ever see this row (router_activity.py's _visible_to).
        add_activity(
            db, user_id=user.id, action="chat_mention",
            description="mentioned you in the Craving Chat",
            entity_type="chat_message", entity_id=msg.id, recipient_user_id=member.id,
        )
    _notify_subscribers(db, msg, user, {m.id for m in mentioned})
    # The author has read their own message.
    row = _read_row(db, user.id)
    row.last_read_message_id = max(row.last_read_message_id or 0, msg.id)
    db.commit()
    _notify_ws_change()

    background_tasks.add_task(
        _sync_chat_achievements_bg, user.id, [m.id for m in mentioned], check_clock=True
    )

    url = link_preview.first_url(content)
    if url:
        background_tasks.add_task(_fetch_and_store_link_preview, msg.id, url)

    return _serialize(_message_or_404(db, msg.id), user.id)  # re-loaded with its relations


@router.patch("/messages/{message_id}", response_model=ChatMessageOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def edit_message(
    request: Request,
    message_id: int,
    data: ChatMessageUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_access(db, user)
    msg = _message_or_404(db, message_id)
    if msg.user_id != user.id:
        raise HTTPException(403, "You can only edit your own messages")
    if datetime.utcnow() - msg.created_at > EDIT_WINDOW:
        raise HTTPException(403, "This message is too old to edit (10-minute window)")
    if msg.poll_options and msg.poll_votes:
        raise HTTPException(400, "Cannot edit a poll question once members have voted")

    old_url = link_preview.first_url(msg.content)
    content = data.content.strip()
    new_url = link_preview.first_url(content)

    now = datetime.utcnow()
    msg.content = content
    msg.edited_at = now
    msg.updated_at = now

    # Recomputed so the highlighting stays right after an edit — but no new
    # notification either way: an added mention doesn't toast, a removed one
    # doesn't retract a delivered toast, and a typo fix never re-notifies.
    db.query(ChatMessageMention).filter(ChatMessageMention.message_id == msg.id).delete()
    for member in _resolve_mentions(db, content, user.id):
        db.add(ChatMessageMention(message_id=msg.id, user_id=member.id))

    if new_url != old_url:
        # The link changed or went: drop the stale preview now; a new link's
        # is fetched below.
        msg.link_preview_url = None
        msg.link_preview_title = None
        msg.link_preview_description = None
        msg.link_preview_image_url = None
        msg.link_preview_site_name = None
    db.commit()
    _notify_ws_change()
    db.refresh(msg)

    if new_url and new_url != old_url:
        background_tasks.add_task(_fetch_and_store_link_preview, msg.id, new_url)

    return _serialize(msg, user.id)


@router.post("/messages/{message_id}/react", response_model=ChatMessageOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def react_to_message(
    request: Request,
    message_id: int,
    data: ChatReactionIn,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """WhatsApp-style: at most one reaction per person per message. Sending
    the same emoji again clears it; sending a different one replaces it."""
    _require_access(db, user)
    msg = _message_or_404(db, message_id)

    existing = (
        db.query(ChatMessageReaction)
        .filter(ChatMessageReaction.message_id == message_id, ChatMessageReaction.user_id == user.id)
        .first()
    )
    if existing and existing.emoji == data.emoji:
        db.delete(existing)
    elif existing:
        existing.emoji = data.emoji
    else:
        db.add(ChatMessageReaction(message_id=message_id, user_id=user.id, emoji=data.emoji))

    # Not a content edit (edited_at stays), but updated_at must move: it's the
    # only sign the WebSocket poll has that this row changed.
    msg.updated_at = datetime.utcnow()
    author_id = msg.user_id
    try:
        db.commit()
    except IntegrityError:
        # Concurrent double-click on the same message (2026-12/P3-4): another
        # request just inserted this member's reaction row — update it cleanly
        # instead of returning 500.
        db.rollback()
        existing = (
            db.query(ChatMessageReaction)
            .filter(ChatMessageReaction.message_id == message_id, ChatMessageReaction.user_id == user.id)
            .first()
        )
        if existing is None:
            raise HTTPException(409, "Your reaction wasn't recorded, try again")
        if existing.emoji == data.emoji:
            db.delete(existing)
        else:
            existing.emoji = data.emoji
        db.query(ChatMessage).filter(ChatMessage.id == message_id).update(
            {ChatMessage.updated_at: datetime.utcnow()}, synchronize_session=False
        )
        db.commit()
    _notify_ws_change()
    other_ids = [author_id] if author_id and author_id != user.id else []
    background_tasks.add_task(_sync_chat_achievements_bg, user.id, other_ids)
    return _serialize(_message_or_404(db, message_id), user.id)


@router.post("/messages/{message_id}/vote", response_model=ChatMessageOut)
@limiter.limit(ACTION_RATE, key_func=account_key)
def vote(
    request: Request,
    message_id: int,
    data: ChatVoteIn,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Lot 3: vote on a poll — one vote per member: another choice moves it,
    the same choice again takes it back. Like a reaction, it moves
    updated_at: every open chat gets the new counts."""
    _require_access(db, user)
    msg = _message_or_404(db, message_id)
    if not msg.poll_options:
        raise HTTPException(400, "This message is not a poll")
    if msg.poll_expires_at is not None and datetime.utcnow() >= msg.poll_expires_at:
        raise HTTPException(400, "This poll has ended")
    if data.option_id not in {o.id for o in msg.poll_options}:
        raise HTTPException(400, "Not a choice of this poll")
    mine = db.query(ChatPollVote).filter(ChatPollVote.message_id == msg.id, ChatPollVote.user_id == user.id).first()
    if mine and mine.option_id == data.option_id:
        db.delete(mine)
    elif mine:
        mine.option_id = data.option_id
    else:
        db.add(ChatPollVote(message_id=msg.id, option_id=data.option_id, user_id=user.id))
    msg.updated_at = datetime.utcnow()
    try:
        db.commit()
    except IntegrityError:
        # Two clicks at once: the other one just recorded this member's vote
        # (uq_chat_poll_votes_message_user). Set that vote rather than answer 500.
        db.rollback()
        mine = db.query(ChatPollVote).filter(ChatPollVote.message_id == message_id, ChatPollVote.user_id == user.id).first()
        if mine is None:
            raise HTTPException(409, "Your vote wasn't recorded, try again")
        mine.option_id = data.option_id
        db.query(ChatMessage).filter(ChatMessage.id == message_id).update(
            {ChatMessage.updated_at: datetime.utcnow()}, synchronize_session=False
        )
        db.commit()
    _notify_ws_change()
    background_tasks.add_task(_sync_chat_achievements_bg, user.id, [])
    return _serialize(_message_or_404(db, message_id), user.id)


@router.delete("/messages/{message_id}")
@limiter.limit(ACTION_RATE, key_func=account_key)
def delete_message(
    request: Request,
    message_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_access(db, user)
    msg = db.query(ChatMessage).filter(ChatMessage.id == message_id).first()
    if not msg:
        raise HTTPException(404, "Message not found")
    if msg.user_id != user.id and user.role != "admin":
        raise HTTPException(403, "You can only delete your own messages")
    is_admin_moderation = msg.user_id != user.id and user.role == "admin"
    author_id = msg.user_id
    snippet = msg.content or "[image]"
    # Links the ORM doesn't follow, cleared before the delete (foreign keys
    # are enforced): replies keep their text without the quote, the thread's
    # pin goes, and so does a LAN pin from before 1.6.0 (lan_events still
    # points at messages).
    db.query(ChatMessage).filter(ChatMessage.reply_to_id == msg.id).update(
        {ChatMessage.reply_to_id: None}, synchronize_session=False
    )
    db.query(LanEvent).filter(LanEvent.pinned_message_id == msg.id).update(
        {LanEvent.pinned_message_id: None}, synchronize_session=False
    )
    db.query(WarmUpSession).filter(WarmUpSession.chat_message_id == msg.id).update(
        {WarmUpSession.chat_message_id: None}, synchronize_session=False
    )
    if _pin_id(db) == msg.id:
        _set_pin(db, None)
    # A poll's votes, then its choices (the votes point at them).
    db.query(ChatPollVote).filter(ChatPollVote.message_id == msg.id).delete(synchronize_session=False)
    db.query(ChatPollOption).filter(ChatPollOption.message_id == msg.id).delete(synchronize_session=False)
    image = msg.image_url
    db.delete(msg)
    if is_admin_moderation:
        add_audit(
            db,
            user.id,
            "chat_message_deleted",
            clip(f"Message #{message_id} (user #{author_id}): {snippet}"),
        )
    db.commit()
    remove_upload(image, UPLOAD_SUBDIR)  # after the commit: a failed delete keeps its file
    _deleted.append((datetime.utcnow(), message_id))
    _notify_ws_change()
    return {"ok": True}


@router.get("/pinned", response_model=Optional[PinnedMessageOut])
def get_pinned(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_access(db, user)
    pin = _pin_id(db)
    if pin is None:
        return None
    msg = db.query(ChatMessage).options(selectinload(ChatMessage.user)).filter(ChatMessage.id == pin).first()
    return _pinned_out(msg) if msg else None


@router.post("/pin/{message_id}", response_model=PinnedMessageOut)
def pin_message(message_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Admin-only, like an announcement: pinning replaces what was pinned (one
    pin for the thread). Every connected client gets it from chat_ws's poll."""
    _require_access(db, user)
    if user.role != "admin":
        raise HTTPException(403, "Only admins can pin a message")
    msg = _message_or_404(db, message_id)
    _set_pin(db, msg.id)
    db.commit()
    _notify_ws_change()
    return _pinned_out(msg)


@router.delete("/pin")
def unpin_message(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_access(db, user)
    if user.role != "admin":
        raise HTTPException(403, "Only admins can unpin a message")
    _set_pin(db, None)
    db.commit()
    _notify_ws_change()
    return {"ok": True}


# ── Auto-welcome messages (opt-in `craving_chat_welcome_enabled`) ─────────────

_WELCOME_POOL = (
    "🔌 @{username} just plugged in their RJ-45 — welcome to the crew!",
    "🎮 New player joined the lobby: welcome @{username}!",
    "⚡ @{username} connected to LAN HQ — grab a seat and say hi!",
    "🏆 @{username} just joined the crew — ready for the next LAN!",
)
_WELCOME_BURST_WINDOW = timedelta(minutes=5)
_WELCOME_BURST_THRESHOLD = 3
# Tracks recent welcomes in-process: (timestamp, user_id, username) + active burst msg id.
_recent_welcomes: list[tuple[datetime, int, str]] = []
_welcome_burst_msg_id: Optional[int] = None


def reset_welcome_burst_state() -> None:
    """Test helper to clear the in-process welcome anti-flood window."""
    global _welcome_burst_msg_id
    _recent_welcomes.clear()
    _welcome_burst_msg_id = None


def post_welcome_message(db: Session, new_user: User, event: Optional[LanEvent] = None) -> Optional[ChatMessage]:
    """Post an opt-in Discord-style welcome message in Craving Chat when a new
    member creates their account. Groups bursts (> 3 joins within 5 min) into a
    single updated message so big LAN sign-up waves never flood the room."""
    global _welcome_burst_msg_id
    if not is_feature_enabled(db, "craving_chat_welcome"):
        return None
    target_event = event or thread_event(db)
    if target_event is None:
        return None
    poster = (
        db.query(User)
        .filter(User.role == "admin", User.is_active == True, User.deleted_at.is_(None))  # noqa: E712
        .order_by(User.id.asc())
        .first()
    )
    if poster is None:
        return None

    now = datetime.utcnow()
    cutoff = now - _WELCOME_BURST_WINDOW
    _recent_welcomes[:] = [entry for entry in _recent_welcomes if entry[0] >= cutoff]
    if not _recent_welcomes:
        _welcome_burst_msg_id = None
    _recent_welcomes.append((now, new_user.id, new_user.username))

    # Anti-flood: 4+ joins in 5 minutes collapse into one grouped message.
    if len(_recent_welcomes) > _WELCOME_BURST_THRESHOLD:
        burst_users = _recent_welcomes[_WELCOME_BURST_THRESHOLD:]
        names = ", ".join(f"@{uname}" for _, _, uname in burst_users)
        content = (
            f"🎉 New wave joining the crew — welcome {names}!"
            if len(burst_users) == 1
            else f"🎉 {len(burst_users)} new players just joined the crew: {names}!"
        )
        if _welcome_burst_msg_id is not None:
            existing = db.query(ChatMessage).filter(ChatMessage.id == _welcome_burst_msg_id).first()
            if existing is not None:
                existing.content = content
                existing.updated_at = now
                if not db.query(ChatMessageMention).filter(
                    ChatMessageMention.message_id == existing.id,
                    ChatMessageMention.user_id == new_user.id,
                ).first():
                    db.add(ChatMessageMention(message_id=existing.id, user_id=new_user.id))
                db.commit()
                _notify_ws_change()
                return existing
        msg = ChatMessage(event_id=target_event.id, user_id=poster.id, content=content)
        db.add(msg)
        db.flush()
        for _, uid, _ in burst_users:
            db.add(ChatMessageMention(message_id=msg.id, user_id=uid))
        db.commit()
        _welcome_burst_msg_id = msg.id
        _notify_ws_change()
        return msg

    template = _WELCOME_POOL[new_user.id % len(_WELCOME_POOL)]
    content = template.format(username=new_user.username)
    msg = ChatMessage(event_id=target_event.id, user_id=poster.id, content=content)
    db.add(msg)
    db.flush()
    db.add(ChatMessageMention(message_id=msg.id, user_id=new_user.id))
    db.commit()
    _notify_ws_change()
    return msg


# ── WebSocket (live push) ────────────────────────────────────────────────────

# Every socket open on the thread. In-process (one worker per crew, as the
# SQLite store already assumes). Used only to relay "typing…": ephemeral, never
# in the database, and it must reach every OTHER connection at once — messages
# and the pin come from each connection's own poll.
_connections: set[WebSocket] = set()
# Active _push_loop waiters: waking them immediately on any chat mutation cuts
# live delivery latency from up to 2 s down to a few milliseconds while keeping
# the 2 s fallback tick intact.
_ws_waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()


def _notify_ws_change() -> None:
    """Signal every open chat WebSocket loop to run its next poll immediately."""
    for loop, event in list(_ws_waiters):
        try:
            if not loop.is_closed():
                loop.call_soon_threadsafe(event.set)
        except RuntimeError:
            pass
# Open sockets per member: a few tabs or devices are normal, hundreds are not.
_user_connections: dict[int, int] = defaultdict(int)
MAX_SOCKETS_PER_USER = 5
# At most one "typing" relay per connection per this many seconds.
TYPING_MIN_INTERVAL = 1.0
# Messages deleted lately, (when, id): a deleted row leaves nothing for the
# updated_at poll to find, so each connection's next tick pushes the ids
# deleted since its last one (lot 1 of the chat, point 7). In-process, like
# the connections; bounded — a tick looks 2 s back, 500 is plenty.
_deleted: deque = deque(maxlen=500)


async def _broadcast(payload: dict, *, exclude: WebSocket) -> None:
    dead = []
    for ws in list(_connections):
        if ws is exclude:
            continue
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _connections.discard(ws)


def _may_stay_connected(db: Session, user_id: int, token_version: int) -> bool:
    """What chat_ws checks at connect, re-checked on an open socket: the
    session is still valid, and the chat is on (or the member is an admin)."""
    if not session_still_valid(db, user_id, token_version):
        return False
    user = db.query(User).filter(User.id == user_id).first()
    return user is not None and (user.role == "admin" or is_feature_enabled(db, "craving_chat"))


def _current_pin() -> Optional[int]:
    db = SessionLocal()
    try:
        return _pin_id(db)
    finally:
        db.close()


def _changed_since(db: Session, since: datetime):
    """The messages written, edited, reacted to or voted on since `since`."""
    return (
        db.query(ChatMessage)
        .options(*_MESSAGE_LOAD_OPTIONS)
        .filter(ChatMessage.updated_at > since)
    )


def _poll_chat(user_id: int, token_version: int, last_seen_time, last_pinned_id, tick: int):
    """One tick of _push_loop, synchronous and in a worker thread (Q-8 of the
    2026-10-20 review): (session still valid, this tick's watermark, changed
    messages to push or None, (pin id, payload) when the pin changed else None)."""
    db = SessionLocal()
    try:
        if tick % WS_RECHECK_EVERY == 0 and not _may_stay_connected(db, user_id, token_version):
            return False, None, None, None, None
        tick_time = datetime.utcnow()
        # No ORDER BY: SQLite would then walk the whole table by id instead of
        # using the index on updated_at (0056), on every socket, every 2 s.
        # The few rows that changed are put in order here.
        changed = _changed_since(db, last_seen_time).all()
        changed.sort(key=lambda m: m.id)
        items = [_serialize(m, user_id).model_dump(mode="json") for m in changed] if changed else None
        pinned = None
        pin = _pin_id(db)
        if pin != last_pinned_id:
            payload = None
            if pin is not None:
                msg = db.query(ChatMessage).options(selectinload(ChatMessage.user)).filter(ChatMessage.id == pin).first()
                payload = _pinned_out(msg).model_dump(mode="json") if msg else None
            pinned = (pin, payload)
        gone = [message_id for at, message_id in list(_deleted) if at > last_seen_time]
        return True, tick_time, items, pinned, gone or None
    finally:
        db.close()


async def _push_loop(websocket: WebSocket, user_id: int, token_version: int) -> None:
    """Pushes what changed since the last tick: messages (a watermark, not an
    id — an edit or a reaction changes a row without adding one) and, on the
    same tick, the pin. Wakes immediately when any chat write commits via
    `_notify_ws_change()`, falling back to a 2 s safety tick."""
    last_seen_time = datetime.utcnow()
    last_pinned_id = await run_in_threadpool(_current_pin)
    loop = asyncio.get_running_loop()
    wake = asyncio.Event()
    waiter = (loop, wake)
    _ws_waiters.add(waiter)

    tick = 0
    try:
        while True:
            wake.clear()
            tick += 1
            ok, tick_time, items, pinned, gone = await run_in_threadpool(
                _poll_chat, user_id, token_version, last_seen_time, last_pinned_id, tick,
            )
            if not ok:
                await close_unauthorized(websocket)
                return
            if items:
                await websocket.send_json({"type": "messages", "items": items})
            if gone:
                await websocket.send_json({"type": "deleted", "ids": gone})
            last_seen_time = tick_time
            if pinned is not None:
                last_pinned_id, payload = pinned
                await websocket.send_json({"type": "pinned", "message": payload})
            try:
                await asyncio.wait_for(wake.wait(), timeout=2.0)
            except asyncio.TimeoutError:
                pass
    finally:
        _ws_waiters.discard(waiter)


async def _receive_loop(websocket: WebSocket, user_id: int, username: str) -> None:
    """The only thing a client sends is an ephemeral "I'm typing" ping,
    relayed to every other open connection. Anything malformed is ignored; a
    disconnect (or any other receive error) ends the loop. Throttled per
    connection."""
    last_typing = 0.0
    while True:
        try:
            data = await websocket.receive_json()
        except (ValueError, KeyError):  # not JSON, or a binary frame
            continue
        if isinstance(data, dict) and data.get("type") == "typing":
            now = time.monotonic()
            if now - last_typing < TYPING_MIN_INTERVAL:
                continue
            last_typing = now
            await _broadcast({"type": "typing", "user_id": user_id, "username": username}, exclude=websocket)


@router.websocket("/ws")
async def chat_ws(websocket: WebSocket):
    # The client authenticates with its first frame — see auth.authenticate_websocket.
    session = await authenticate_websocket(websocket)
    if session is None:
        return
    user_id, token_version = session

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.id == user_id, User.is_active == True).first()  # noqa: E712
        if user is None:
            await websocket.close(code=4404)
            return
        if user.role != "admin" and not is_feature_enabled(db, "craving_chat"):
            await websocket.close(code=4404)
            return
        username = user.username
    finally:
        db.close()

    if _user_connections[user_id] >= MAX_SOCKETS_PER_USER:
        await websocket.close(code=4429)
        return
    _user_connections[user_id] += 1
    _connections.add(websocket)
    try:
        push_task = asyncio.create_task(_push_loop(websocket, user_id, token_version))
        receive_task = asyncio.create_task(_receive_loop(websocket, user_id, username))
        done, pending = await asyncio.wait({push_task, receive_task}, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        for task in done:
            try:
                task.result()
            except (WebSocketDisconnect, asyncio.CancelledError):
                pass
    finally:
        _user_connections[user_id] -= 1
        if _user_connections[user_id] <= 0:
            del _user_connections[user_id]
        _connections.discard(websocket)
