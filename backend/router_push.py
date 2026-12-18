"""Web Push — /api/push (1.6.0, roadmap piste M; push.py sends).

A member turns notifications on per device: the browser subscribes with the
instance's VAPID public key, and its subscription (the push service's URL and
two keys) is stored here. Every route but public-key answers 404 while the
admin switch `push_enabled` is off, admins included: there is nothing to
configure here, and nothing is sent then anyway.

A subscription is named by its endpoint. The endpoint is a capability (whoever
has it and the keys can push to that device), so it's only ever taken in a
request body and never sent back except to the device's owner.
"""
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, text
from sqlalchemy.orm import Session

import achievements
import push
from auth import get_current_user
from database import get_db
from limiter import account_key, limiter
from models import PushSubscription, User
from router_settings import is_feature_enabled

logger = logging.getLogger(__name__)

router = APIRouter()

# The test button: enough to try twice after fixing a phone's settings.
TEST_RATE = "3/minute"


class PushKeysIn(BaseModel):
    # base64url of 65 and 16 bytes: 87 and 22 characters unpadded.
    p256dh: str = Field(..., max_length=128)
    auth: str = Field(..., max_length=64)

    @model_validator(mode="after")
    def _usable(self):
        problem = push.keys_error(self.p256dh, self.auth)
        if problem:
            raise ValueError(problem)
        return self


class PushEndpointIn(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=push.ENDPOINT_MAX_CHARS)


class PushSubscriptionIn(PushEndpointIn):
    """The browser's PushSubscription.toJSON() (its other fields, such as
    expirationTime, are ignored), plus the device's announcements choice.
    `announcements` left out keeps what the device had (false for a new one)."""
    keys: PushKeysIn
    announcements: Optional[bool] = None

    @field_validator("endpoint")
    @classmethod
    def _known_push_service(cls, value: str) -> str:
        problem = push.endpoint_error(value)
        if problem:
            raise ValueError(problem)
        return value


class PushAnnouncementsIn(PushEndpointIn):
    announcements: bool


class PushSubscriptionOut(BaseModel):
    endpoint: str
    announcements: bool


class PushPublicKeyOut(BaseModel):
    public_key: Optional[str]
    enabled: bool


class PushTestOut(BaseModel):
    devices: int  # the member's subscribed devices
    queued: bool  # False with no device, or when the queue is full


def require_push(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> User:
    if not is_feature_enabled(db, "push"):
        raise HTTPException(404, "This feature is not enabled")
    return user


@router.get("/public-key", response_model=PushPublicKeyOut)
def public_key(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """The key a browser subscribes with (applicationServerKey), and whether
    the admin has push on. `public_key` is null while it's off."""
    if not is_feature_enabled(db, "push"):
        return PushPublicKeyOut(public_key=None, enabled=False)
    try:
        key = push.vapid_keys().public_key
    except Exception:
        logger.exception("Web Push: the VAPID key pair in %s can't be used", push.VAPID_KEY_FILE)
        raise HTTPException(503, "Push notifications are unavailable on this server: see its log")
    return PushPublicKeyOut(public_key=key, enabled=True)


def _lock(db: Session) -> None:
    """SQLite's write lock before reading what is checked: two devices
    subscribing at once can't both pass the cap, nor insert one endpoint twice."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


@router.post("/subscriptions", response_model=PushSubscriptionOut, status_code=201)
def subscribe(
    data: PushSubscriptionIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require_push),
):
    """Store this device's subscription, or refresh it. An endpoint the server
    already knows is attached to the current account: a browser has one
    subscription per site, so a device someone else used before now notifies
    whoever signed in on it."""
    agent = (request.headers.get("user-agent") or "").strip()[: push.USER_AGENT_MAX_CHARS] or None
    now = datetime.utcnow()
    _lock(db)
    sub = db.query(PushSubscription).filter(PushSubscription.endpoint == data.endpoint).first()
    if sub is None:
        sub = PushSubscription(
            user_id=user.id, kind="webpush", endpoint=data.endpoint, created_at=now,
            announcements=bool(data.announcements),
        )
        db.add(sub)
    elif sub.user_id != user.id:
        # Another account's device until now: it starts over for this one,
        # with this member's choice rather than the previous owner's.
        sub.user_id = user.id
        sub.created_at = now
        sub.last_used_at = None
        sub.announcements = bool(data.announcements)
    elif data.announcements is not None:
        sub.announcements = data.announcements
    sub.p256dh = data.keys.p256dh
    sub.auth = data.keys.auth
    sub.user_agent = agent
    db.flush()
    # At most MAX_PER_USER devices per member: the oldest ones leave.
    extra = [
        row.id for row in db.query(PushSubscription.id)
        .filter(PushSubscription.user_id == user.id)
        .order_by(PushSubscription.created_at.desc(), PushSubscription.id.desc())
        .offset(push.MAX_PER_USER)
        .all()
    ]
    if extra:
        db.query(PushSubscription).filter(PushSubscription.id.in_(extra)).delete(synchronize_session=False)
    achievements.unlock(db, user, "pwa_push_enabled")
    db.commit()
    return PushSubscriptionOut(endpoint=sub.endpoint, announcements=sub.announcements)


@router.patch("/subscriptions", response_model=PushSubscriptionOut)
def set_announcements(
    data: PushAnnouncementsIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_push),
):
    """Whether this device also gets the crew's announcements."""
    sub = (
        db.query(PushSubscription)
        .filter(PushSubscription.endpoint == data.endpoint, PushSubscription.user_id == user.id)
        .first()
    )
    if sub is None:
        raise HTTPException(404, "This device is not subscribed")
    sub.announcements = data.announcements
    db.commit()
    return PushSubscriptionOut(endpoint=sub.endpoint, announcements=sub.announcements)


@router.delete("/subscriptions", status_code=204)
def unsubscribe(
    data: PushEndpointIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_push),
):
    """Forget this device. Only the member's own: someone else's endpoint is
    left alone. 204 also when there was nothing to remove (the server may have
    dropped it already, after a 410 from its push service)."""
    db.query(PushSubscription).filter(
        PushSubscription.endpoint == data.endpoint, PushSubscription.user_id == user.id
    ).delete(synchronize_session=False)
    db.commit()
    return Response(status_code=204)


@router.post("/test", response_model=PushTestOut)
@limiter.limit(TEST_RATE, key_func=account_key)
def send_test(
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require_push),
):
    """A test notification to the member's own devices. Limited per account,
    not per IP: a whole LAN shares one."""
    devices = (
        db.query(func.count(PushSubscription.id)).filter(PushSubscription.user_id == user.id).scalar() or 0
    )
    queued = devices > 0 and push.enqueue(push.make_test_job(user.id))
    return PushTestOut(devices=devices, queued=queued)
