"""Crew merch — /api/merch

A permanent showcase of the crew's merch (1.6.0, roadmap piste B; ticket
md/2.features/merch/merch_feature.md): an admin lists the items, each with
photos, a short text, an indicative price and a link to the crew's own shop
(print on demand). Members browse it and order on the shop. LPM takes no order
and no payment and never learns what anyone bought; the only member data is a
self-declared "I own one" (with a size or colour if they like).

Gated by `merch_enabled` (default OFF): members get 404 while it's off, admins
always pass so they can fill the catalogue first. Writes are admin-only and
audited. Photos are uploaded and re-encoded (no metadata survives), never
hot-linked from the shop nor fetched server-side from a typed URL. Links are
https only. Everything is capped: 50 items, 4 photos each.
"""
from typing import Optional
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field, field_validator
from pydantic_core import PydanticCustomError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import achievements
from activity import add_audit, clip
from auth import require_admin
from database import get_db
from limiter import account_key, limiter
from models import MerchItem, MerchItemPhoto, MerchOwned, User
from router_settings import require_feature
from uploads import remove_upload, save_image_upload

router = APIRouter()

# The whole catalogue is read at once (memory rule: no unbounded list).
MAX_ITEMS = 50
MAX_PHOTOS = 4
PHOTO_BOX = (1600, 1600)
UPLOAD_SUBDIR = "merch"
# "From 25 €": an indicative price, so a sane ceiling is enough.
MAX_PRICE_CENTS = 100_000_00
OWNED_RATE = "30/minute"
# The kiosk's "crew colours" scene (router_kiosk.py), behind its own switch.
KIOSK_SETTING = "merch_kiosk_enabled"
KIOSK_ITEMS = 4
KIOSK_OWNERS = 12
# The recap's "crew colours" line (router_recap.py).
RECAP_OWNERS = 50


def _invalid(message: str) -> PydanticCustomError:
    """A 422 whose message is the sentence itself, for the admin's toast."""
    return PydanticCustomError("invalid", message)


def _no_control(value: str, *, newlines: bool = False) -> str:
    allowed = {"\n"} if newlines else set()
    if any(ord(c) < 32 and c not in allowed for c in value):
        raise _invalid("No control characters" if newlines else "No line breaks or control characters")
    return value


def _optional(value: Optional[str], *, newlines: bool = False) -> Optional[str]:
    if value is None:
        return None
    value = value.replace("\r\n", "\n").strip()
    return _no_control(value, newlines=newlines) if value else None


def shop_link(value: str) -> str:
    """An https link to a shop page, as typed. Refuses another scheme, a
    missing host, credentials in the URL and spaces: it's opened as is in a
    new tab, LPM adds nothing to it."""
    value = value.strip()
    if any(c.isspace() or ord(c) < 32 for c in value):
        raise _invalid("A link has no spaces")
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError:
        raise _invalid("Enter the full https:// link of the product page")
    if parts.scheme.lower() != "https" or not host:
        raise _invalid("Enter the full https:// link of the product page")
    if parts.username is not None or parts.password is not None:
        raise _invalid("A link can't carry a user name or a password")
    return value


class MerchItemIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: Optional[str] = Field(None, max_length=500)
    price_cents: Optional[int] = Field(None, ge=0, le=MAX_PRICE_CENTS)
    link_url: str = Field(..., min_length=1, max_length=500)
    sort_order: int = Field(0, ge=0, le=1000)
    featured: bool = False

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise _invalid("Give the item a name")
        return _no_control(v)

    @field_validator("description")
    @classmethod
    def _description(cls, v: Optional[str]) -> Optional[str]:
        return _optional(v, newlines=True)

    @field_validator("link_url")
    @classmethod
    def _link(cls, v: str) -> str:
        return shop_link(v)


class OwnedIn(BaseModel):
    size: Optional[str] = Field(None, max_length=10)
    color: Optional[str] = Field(None, max_length=30)

    @field_validator("size", "color")
    @classmethod
    def _clean(cls, v: Optional[str]) -> Optional[str]:
        return _optional(v)


class MerchPhotoOut(BaseModel):
    id: int
    url: str


class MerchOwnerOut(BaseModel):
    id: int
    username: str
    avatar_url: Optional[str]


class MerchItemOut(BaseModel):
    id: int
    name: str
    description: Optional[str]
    price_cents: Optional[int]
    link_url: str
    link_host: str  # "Order on shop.example.com"
    sort_order: int
    featured: bool
    photos: list[MerchPhotoOut]
    owners: list[MerchOwnerOut]  # active members who declared one
    owned: bool  # by the member asking
    owned_size: Optional[str]
    owned_color: Optional[str]


def _owners_by_item(db: Session, item_ids: list[int]) -> dict[int, list[tuple[MerchOwned, User]]]:
    """Every "I own one" of these items, active members only (a deactivated
    member comes back with theirs), oldest first. One query for the lot."""
    out: dict[int, list[tuple[MerchOwned, User]]] = {i: [] for i in item_ids}
    if not item_ids:
        return out
    rows = (
        db.query(MerchOwned, User)
        .join(User, User.id == MerchOwned.user_id)
        .filter(MerchOwned.item_id.in_(item_ids), User.is_active.is_(True))
        .order_by(MerchOwned.id)
        .all()
    )
    for owned, user in rows:
        out[owned.item_id].append((owned, user))
    return out


def _photos_by_item(db: Session, item_ids: list[int]) -> dict[int, list[MerchItemPhoto]]:
    out: dict[int, list[MerchItemPhoto]] = {i: [] for i in item_ids}
    if not item_ids:
        return out
    for p in (
        db.query(MerchItemPhoto)
        .filter(MerchItemPhoto.item_id.in_(item_ids))
        .order_by(MerchItemPhoto.sort_order, MerchItemPhoto.id)
    ):
        out[p.item_id].append(p)
    return out


def _out_many(db: Session, items: list[MerchItem], viewer: User) -> list[MerchItemOut]:
    ids = [i.id for i in items]
    photos, owners = _photos_by_item(db, ids), _owners_by_item(db, ids)
    result = []
    for item in items:
        mine = next((o for o, u in owners[item.id] if u.id == viewer.id), None)
        result.append(MerchItemOut(
            id=item.id,
            name=item.name,
            description=item.description,
            price_cents=item.price_cents,
            link_url=item.link_url,
            link_host=(urlsplit(item.link_url).hostname or "").removeprefix("www."),
            sort_order=item.sort_order,
            featured=bool(item.featured),
            photos=[MerchPhotoOut(id=p.id, url=p.url) for p in photos[item.id]],
            owners=[MerchOwnerOut(id=u.id, username=u.username, avatar_url=u.avatar_url) for _, u in owners[item.id]],
            owned=mine is not None,
            owned_size=mine.size if mine else None,
            owned_color=mine.color if mine else None,
        ))
    return result


def kiosk_items(db: Session) -> list[tuple[MerchItem, str, list[User]]]:
    """The kiosk scene: up to KIOSK_ITEMS items that have a photo (the big
    screen shows pictures), featured first, each with its photo and the active
    members who have one."""
    items = (
        db.query(MerchItem)
        .filter(MerchItem.id.in_(select(MerchItemPhoto.item_id)))
        .order_by(MerchItem.featured.desc(), MerchItem.sort_order, MerchItem.id)
        .limit(KIOSK_ITEMS)
        .all()
    )
    ids = [i.id for i in items]
    photos, owners = _photos_by_item(db, ids), _owners_by_item(db, ids)
    return [(i, photos[i.id][0].url, [u for _, u in owners[i.id]]) for i in items]


def owners_among(db: Session, user_ids) -> list[User]:
    """The active members among `user_ids` (a query of ids) who said they have
    at least one item — the recap's line. Who, never what nor what it cost."""
    return (
        db.query(User)
        .filter(User.id.in_(user_ids), User.id.in_(select(MerchOwned.user_id)), User.is_active.is_(True))
        .order_by(func.lower(User.username))
        .limit(RECAP_OWNERS)
        .all()
    )


def _out(db: Session, item: MerchItem, viewer: User) -> MerchItemOut:
    return _out_many(db, [item], viewer)[0]


def _describe(item: MerchItem) -> str:
    """One audit line: the item and where it links to."""
    price = f", from {item.price_cents / 100:.2f}" if item.price_cents is not None else ""
    star = ", featured" if item.featured else ""
    return clip(f"{item.name} — {item.link_url}{price}{star}")


def _item_or_404(db: Session, item_id: int) -> MerchItem:
    item = db.query(MerchItem).filter(MerchItem.id == item_id).first()
    if not item:
        raise HTTPException(404, "Item not found")
    return item


def _apply(item: MerchItem, data: MerchItemIn) -> None:
    item.name = data.name
    item.description = data.description
    item.price_cents = data.price_cents
    item.link_url = data.link_url
    item.sort_order = data.sort_order
    item.featured = data.featured


@router.get("/", response_model=list[MerchItemOut])
def list_items(db: Session = Depends(get_db), user: User = Depends(require_feature("merch"))):
    """The showcase: featured items first, then the admin's order."""
    items = (
        db.query(MerchItem)
        .order_by(MerchItem.featured.desc(), MerchItem.sort_order, MerchItem.id)
        .limit(MAX_ITEMS)
        .all()
    )
    return _out_many(db, items, user)


@router.post("/", response_model=MerchItemOut, status_code=201)
def create_item(data: MerchItemIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if db.query(MerchItem).count() >= MAX_ITEMS:
        raise HTTPException(409, f"At most {MAX_ITEMS} items: remove one first")
    item = MerchItem()
    _apply(item, data)
    db.add(item)
    db.flush()
    add_audit(db, admin.id, "merch_added", _describe(item))
    db.commit()
    db.refresh(item)
    return _out(db, item, admin)


@router.put("/{item_id}", response_model=MerchItemOut)
def update_item(item_id: int, data: MerchItemIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    item = _item_or_404(db, item_id)
    before = _describe(item)
    _apply(item, data)
    after = _describe(item)
    add_audit(db, admin.id, "merch_updated", clip(before if before == after else f"{before} → {after}"))
    db.commit()
    db.refresh(item)
    return _out(db, item, admin)


@router.delete("/{item_id}")
def delete_item(item_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """The item, its photos (files too) and every "I own one" of it —
    children first: foreign keys are enforced and there's no ON DELETE."""
    item = _item_or_404(db, item_id)
    photos = [p.url for p in db.query(MerchItemPhoto).filter(MerchItemPhoto.item_id == item.id)]
    add_audit(db, admin.id, "merch_deleted", _describe(item))
    db.query(MerchOwned).filter(MerchOwned.item_id == item.id).delete(synchronize_session=False)
    db.query(MerchItemPhoto).filter(MerchItemPhoto.item_id == item.id).delete(synchronize_session=False)
    db.delete(item)
    db.commit()
    for url in photos:  # after the commit: a failed delete keeps its files
        remove_upload(url, UPLOAD_SUBDIR)
    return {"ok": True}


@router.post("/{item_id}/photos", response_model=MerchItemOut, status_code=201)
async def add_photo(
    item_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """One more photo, after the others (the first two are the front and the
    back). Re-encoded to WebP by save_image_upload: no metadata survives."""
    item = _item_or_404(db, item_id)
    count = db.query(MerchItemPhoto).filter(MerchItemPhoto.item_id == item.id).count()
    if count >= MAX_PHOTOS:
        raise HTTPException(409, f"At most {MAX_PHOTOS} photos per item: remove one first")
    url = await save_image_upload(file, subdir=UPLOAD_SUBDIR, prefix=f"merch_{item.id}", box=PHOTO_BOX, quality=82)
    last = db.query(func.max(MerchItemPhoto.sort_order)).filter(MerchItemPhoto.item_id == item.id).scalar()
    db.add(MerchItemPhoto(item_id=item.id, url=url, sort_order=(last if last is not None else -1) + 1))
    add_audit(db, admin.id, "merch_photo_added", clip(f"{item.name} — photo {count + 1}"))
    db.commit()
    return _out(db, item, admin)


@router.delete("/{item_id}/photos/{photo_id}", response_model=MerchItemOut)
def delete_photo(item_id: int, photo_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    item = _item_or_404(db, item_id)
    photo = (
        db.query(MerchItemPhoto)
        .filter(MerchItemPhoto.id == photo_id, MerchItemPhoto.item_id == item.id)
        .first()
    )
    if not photo:
        raise HTTPException(404, "Photo not found")
    url = photo.url
    db.delete(photo)
    add_audit(db, admin.id, "merch_photo_deleted", clip(f"{item.name} — a photo"))
    db.commit()
    remove_upload(url, UPLOAD_SUBDIR)
    return _out(db, item, admin)


@router.put("/{item_id}/owned", response_model=MerchItemOut)
@limiter.limit(OWNED_RATE, key_func=account_key)
def declare_owned(
    request: Request,
    item_id: int,
    data: OwnedIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("merch")),
):
    """"I own one" — idempotent: one row per member and item, so a double click
    updates the same row (the unique constraint settles a true race)."""
    item = _item_or_404(db, item_id)
    row = db.query(MerchOwned).filter(MerchOwned.item_id == item.id, MerchOwned.user_id == user.id).first()
    if row is None:
        try:
            db.add(MerchOwned(item_id=item.id, user_id=user.id, size=data.size, color=data.color))
            db.flush()
            achievements.sync_user_achievements(db, user, notify=True)
            db.commit()
        except IntegrityError:  # the other click won: update its row below
            db.rollback()
            row = db.query(MerchOwned).filter(MerchOwned.item_id == item.id, MerchOwned.user_id == user.id).one()
    if row is not None:
        row.size, row.color = data.size, data.color
        db.flush()
        achievements.sync_user_achievements(db, user, notify=True)
        db.commit()
    return _out(db, item, user)


@router.delete("/{item_id}/owned", response_model=MerchItemOut)
@limiter.limit(OWNED_RATE, key_func=account_key)
def undeclare_owned(
    request: Request,
    item_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("merch")),
):
    item = _item_or_404(db, item_id)
    db.query(MerchOwned).filter(MerchOwned.item_id == item.id, MerchOwned.user_id == user.id).delete(
        synchronize_session=False
    )
    db.commit()
    return _out(db, item, user)
