"""Souvenir decks — a LAN's own cards, composed by an admin (lot S1, decided by
CrossWax on 2026-10-28: md/2.features/cards/cards_souvenirs.md §6, plan in
cards_souvenirs_implementation.md). The HTTP side is router_cards.py. Drawing,
showing and trading the cards stays in cards.py and card_trades.py: a Souvenir
card is a CardFace of kind "souvenir", so a card type is still (face, rarity).

The life of a deck:
- draft, for admins only (a member who saw it would lose the booster's
  surprise): cards made from the LAN's photos — the crew's reactions sort the
  suggestions, the admin decides — and from its revealed trophies. Caption,
  emote, framing and order are free; nothing refers to a draft card yet;
- locked, for good: SOUVENIR_DECK_MIN to SOUVENIR_DECK_MAX cards, numbered 1 to
  N, each image copied into uploads/cards/ so the deck no longer depends on the
  gallery — then, in the background, each copy replaced by a lighter WebP
  (lighten_card_images). Every attendee gets a Souvenirs booster
  (cards.ensure_grants). Only the caption, emote and framing still change
  (typos);
- a locked card can only be withdrawn: by an admin, on a member's request, or
  when its photo is deleted from the gallery. Its image goes — from every copy
  already drawn too —, its number stays, it never comes out of a booster again.

Every write runs under the router's write lock (card_trades.lock): a double
click on "Lock" or "Ask for withdrawal" is a race, not an edge case.
"""
import json
import logging
import os
import threading
import uuid
from datetime import datetime
from typing import Dict, Iterable, List, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

import card_trades
from activity import add_audit
from cards import CARDS_SUBDIR, CardView, souvenir_cards
from cards_rules import SOUVENIR_CAPTION_MAX_CHARS, SOUVENIR_DECK_MAX, SOUVENIR_DECK_MIN
from database import SessionLocal
from media_photos import make_card_image
from models import (
    CardFace, EventTrophy, LanEvent, MediaItem, MediaReaction, SouvenirDeck, SouvenirWithdrawalRequest, User,
)
from uploads import UPLOAD_DIR, copy_upload, remove_upload

logger = logging.getLogger(__name__)


# ── Lookups ───────────────────────────────────────────────────────────────────

def deck_for(db: Session, event_id: int) -> Optional[SouvenirDeck]:
    return db.query(SouvenirDeck).filter(SouvenirDeck.event_id == event_id).first()


def get_deck(db: Session, event_id: int) -> SouvenirDeck:
    deck = deck_for(db, event_id)
    if deck is None:
        raise HTTPException(404, "No Souvenir deck for this LAN")
    return deck


def get_card(db: Session, face_id: int, *, locked_only: bool = False) -> Tuple[CardFace, SouvenirDeck]:
    """A Souvenir card and its deck. `locked_only`: a member asking about a
    draft's card gets the same 404 as for a card that doesn't exist."""
    face = db.get(CardFace, face_id)
    deck = deck_for(db, face.event_id) if face is not None and face.kind == "souvenir" else None
    if deck is None or (locked_only and deck.status != "locked"):
        raise HTTPException(404, "Card not found")
    return face, deck


def _require_draft(deck: SouvenirDeck) -> None:
    if deck.status != "draft":
        raise HTTPException(409, "This deck is locked")


def _renumber(faces: List[CardFace]) -> None:
    for n, face in enumerate(faces, start=1):
        face.position = n


def _caption(text: Optional[str]) -> Optional[str]:
    text = (text or "").strip()
    return text[:SOUVENIR_CAPTION_MAX_CHARS] or None


def _design(design: Optional[dict]) -> Optional[str]:
    """Stored as JSON. Already validated by schemas.SouvenirDesign (named
    values, capped texts); empty texts are dropped."""
    if not design:
        return None
    kept = {k: (v.strip() if isinstance(v, str) else v) for k, v in design.items()}
    return json.dumps({k: v for k, v in kept.items() if v not in (None, "")}, ensure_ascii=False)


# ── Sources: the LAN's photos and revealed trophies ───────────────────────────

def _photo(db: Session, deck: SouvenirDeck, media_id: int) -> MediaItem:
    media = db.get(MediaItem, media_id)
    if media is None or media.event_id != deck.event_id or media.file_type != "image":
        raise HTTPException(400, "Choose a photo of this LAN")
    return media


def _trophy(db: Session, deck: SouvenirDeck, edition_id: int) -> EventTrophy:
    edition = db.get(EventTrophy, edition_id)
    if edition is None or edition.event_id != deck.event_id or edition.status != "revealed":
        raise HTTPException(400, "Choose a revealed trophy of this LAN")
    return edition


def _winners(edition: EventTrophy) -> List[User]:
    return sorted((w.user for w in edition.winners if w.user), key=lambda u: u.username.lower())


def _reactions(db: Session, media_ids: List[int]) -> Dict[int, int]:
    if not media_ids:
        return {}
    return dict(
        db.query(MediaReaction.media_id, func.count(MediaReaction.id))
        .filter(MediaReaction.media_id.in_(media_ids))
        .group_by(MediaReaction.media_id)
        .all()
    )


def _member(user: User) -> dict:
    return {"id": user.id, "username": user.username, "avatar_url": user.avatar_url}


def suggestions(db: Session, event_id: int) -> dict:
    """What a card can be made from: the LAN's photos, most reacted first, and
    its revealed trophies — each flagged when the deck already has it."""
    faces = souvenir_cards(db, event_id, withdrawn=True)
    used_photos = {f.media_id for f in faces if f.media_id is not None}
    used_trophies = {f.event_trophy_id for f in faces if f.event_trophy_id is not None}
    photos = (
        db.query(MediaItem)
        .filter(MediaItem.event_id == event_id, MediaItem.file_type == "image")
        .all()
    )
    counts = _reactions(db, [p.id for p in photos])
    # Most reacted first, then the newest.
    photos.sort(key=lambda p: (counts.get(p.id, 0), p.created_at or datetime.min, p.id), reverse=True)
    editions = (
        db.query(EventTrophy)
        .filter(EventTrophy.event_id == event_id, EventTrophy.status == "revealed")
        .order_by(EventTrophy.sort_order, EventTrophy.id)
        .all()
    )
    return {
        "photos": [
            {
                "media_id": p.id,
                "url": p.url,
                "thumbnail_url": p.thumbnail_url,
                "caption": p.caption,
                "uploader": p.uploader.username if p.uploader else None,
                "reactions": counts.get(p.id, 0),
                "in_deck": p.id in used_photos,
            }
            for p in photos
        ],
        "trophies": [
            {
                "event_trophy_id": e.id,
                "name": e.trophy.name,
                "emoji": e.trophy.emoji,
                "winners": [_member(u) for u in _winners(e)],
                "in_deck": e.id in used_trophies,
            }
            for e in editions
        ],
    }


# ── The editor's view ─────────────────────────────────────────────────────────

def _preview(db: Session, face: CardFace) -> Optional[str]:
    """What the card will show. Locked: its own copy. Draft: the photo, else
    a trophy's sole winner's avatar — what lock_deck will copy."""
    if face.image_url or face.withdrawn_at is not None:
        return face.image_url
    if face.media_id is not None:
        media = db.get(MediaItem, face.media_id)
        return media.url if media else None
    if face.event_trophy_id is not None:
        edition = db.get(EventTrophy, face.event_trophy_id)
        winners = _winners(edition) if edition else []
        return winners[0].avatar_url if len(winners) == 1 else None
    return None


def _thumbnail(db: Session, face: CardFace) -> Optional[str]:
    """A light image for the deck's grid: a draft photo card's gallery
    thumbnail (1.5.1). A grid of 24 to 64 originals is tens of MB on the
    admin's phone; the studio's big card keeps the original, to judge the
    framing at zoom 3. None otherwise: the grid shows the preview."""
    if face.image_url or face.withdrawn_at is not None or face.media_id is None:
        return None
    media = db.get(MediaItem, face.media_id)
    return media.thumbnail_url if media else None


def _request_out(req: SouvenirWithdrawalRequest) -> dict:
    return {
        "id": req.id,
        "face_id": req.face_id,
        "event_id": req.face.event_id,
        "number": req.face.position,
        "caption": req.face.caption,
        "requester": _member(req.user),
        "reason": req.reason,
        "created_at": req.created_at,
    }


def pending_requests(db: Session, event_id: Optional[int] = None) -> List[SouvenirWithdrawalRequest]:
    q = (
        db.query(SouvenirWithdrawalRequest)
        .join(CardFace, CardFace.id == SouvenirWithdrawalRequest.face_id)
        .filter(SouvenirWithdrawalRequest.resolved_at.is_(None))
    )
    if event_id is not None:
        q = q.filter(CardFace.event_id == event_id)
    return q.order_by(SouvenirWithdrawalRequest.created_at, SouvenirWithdrawalRequest.id).all()


def requests_out(db: Session) -> List[dict]:
    return [_request_out(r) for r in pending_requests(db)]


def deck_out(db: Session, deck: SouvenirDeck) -> dict:
    view = CardView(db)
    event = deck.event
    return {
        "id": deck.id,
        "event_id": deck.event_id,
        "event_title": event.title if event else "",
        "status": deck.status,
        "locked_at": deck.locked_at,
        "min_cards": SOUVENIR_DECK_MIN,
        "max_cards": SOUVENIR_DECK_MAX,
        "cards": [
            {
                **view.souvenir_face(face),
                "face_id": face.id,
                "media_id": face.media_id,
                "event_trophy_id": face.event_trophy_id,
                "preview_url": _preview(db, face),
                "thumbnail_url": _thumbnail(db, face),
            }
            for face in souvenir_cards(db, deck.event_id, withdrawn=True)
        ],
        "requests": [_request_out(r) for r in pending_requests(db, deck.event_id)],
    }


# ── Draft ─────────────────────────────────────────────────────────────────────

def create_deck(db: Session, event_id: int, admin: User) -> SouvenirDeck:
    """The LAN's draft, or its deck if it already has one."""
    if db.get(LanEvent, event_id) is None:
        raise HTTPException(404, "Event not found")
    deck = deck_for(db, event_id)
    if deck is None:
        deck = SouvenirDeck(event_id=event_id, status="draft", created_by=admin.id)
        db.add(deck)
        db.flush()
    return deck


def _new_card(
    db: Session, deck: SouvenirDeck, faces: List[CardFace], *, media: Optional[MediaItem] = None,
    edition: Optional[EventTrophy] = None, caption: Optional[str] = None, emoji: Optional[str] = None,
    focus_x: Optional[float] = None, focus_y: Optional[float] = None, design: Optional[dict] = None,
) -> CardFace:
    if media is not None and any(f.media_id == media.id for f in faces):
        raise HTTPException(409, "This photo is already in the deck")
    if edition is not None and any(f.event_trophy_id == edition.id for f in faces):
        raise HTTPException(409, "This trophy already has its card")
    if caption is None:
        # Prefilled: a trophy's name, else the photo's own caption. Not its
        # winners: the card shows them from the edition, and hides them if it's
        # un-revealed — a caption would keep them.
        if edition is not None:
            caption = edition.trophy.name
        elif media is not None:
            caption = media.caption
    if emoji is None and edition is not None:
        emoji = edition.trophy.emoji
    face = CardFace(
        event_id=deck.event_id, kind="souvenir", caption=_caption(caption), emoji=(emoji or "").strip() or None,
        position=len(faces) + 1, media_id=media.id if media else None,
        event_trophy_id=edition.id if edition else None, focus_x=focus_x, focus_y=focus_y,
        design=_design(design),
    )
    db.add(face)
    faces.append(face)
    return face


def add_card(db: Session, deck: SouvenirDeck, data: dict) -> CardFace:
    """A card from a photo, a trophy, or both (a trophy shows its sole winner's
    avatar unless given a photo of the LAN)."""
    _require_draft(deck)
    if data.get("media_id") is None and data.get("event_trophy_id") is None:
        raise HTTPException(400, "Choose a photo or a trophy")
    faces = souvenir_cards(db, deck.event_id, withdrawn=True)
    if len(faces) >= SOUVENIR_DECK_MAX:
        raise HTTPException(400, f"A deck holds at most {SOUVENIR_DECK_MAX} cards")
    face = _new_card(
        db, deck, faces,
        media=_photo(db, deck, data["media_id"]) if data.get("media_id") is not None else None,
        edition=_trophy(db, deck, data["event_trophy_id"]) if data.get("event_trophy_id") is not None else None,
        caption=data.get("caption"), emoji=data.get("emoji"),
        focus_x=data.get("focus_x"), focus_y=data.get("focus_y"), design=data.get("design"),
    )
    db.flush()
    return face


def add_photos(db: Session, deck: SouvenirDeck, media_ids: Iterable[int]) -> int:
    """Several photos at once ("add the N most reacted"): those already in the
    deck are skipped. All or nothing against the cap. Returns how many went in."""
    _require_draft(deck)
    faces = souvenir_cards(db, deck.event_id, withdrawn=True)
    have = {f.media_id for f in faces}
    wanted = [m for m in dict.fromkeys(media_ids) if m not in have]
    if len(faces) + len(wanted) > SOUVENIR_DECK_MAX:
        raise HTTPException(400, f"A deck holds at most {SOUVENIR_DECK_MAX} cards")
    for media_id in wanted:
        _new_card(db, deck, faces, media=_photo(db, deck, media_id))
    db.flush()
    return len(wanted)


def update_card(db: Session, face: CardFace, deck: SouvenirDeck, data: dict) -> None:
    """Caption, emote, framing and design, always: the look, never the list.
    Order and photo, in draft only: a locked deck's numbers never move."""
    if "position" in data or "media_id" in data:
        _require_draft(deck)
    if "caption" in data:
        face.caption = _caption(data["caption"])
    if "design" in data:
        face.design = _design(data["design"])
    if "emoji" in data:
        face.emoji = (data["emoji"] or "").strip() or None
    for key in ("focus_x", "focus_y"):
        if key in data:
            setattr(face, key, data[key])
    if "media_id" in data:
        media_id = data["media_id"]
        if media_id is None:
            if face.event_trophy_id is None:
                raise HTTPException(400, "A photo card needs its photo")
            face.media_id = None  # back to the winner's avatar
        elif media_id != face.media_id:
            media = _photo(db, deck, media_id)
            others = [f for f in souvenir_cards(db, deck.event_id, withdrawn=True) if f.id != face.id]
            if any(f.media_id == media.id for f in others):
                raise HTTPException(409, "This photo is already in the deck")
            face.media_id = media.id
    if data.get("position") is not None:
        faces = [f for f in souvenir_cards(db, deck.event_id, withdrawn=True) if f.id != face.id]
        index = max(0, min(data["position"] - 1, len(faces)))
        faces.insert(index, face)
        _renumber(faces)
    db.flush()


def delete_card(db: Session, face: CardFace, deck: SouvenirDeck) -> None:
    _require_draft(deck)
    db.delete(face)
    db.flush()
    _renumber(souvenir_cards(db, deck.event_id, withdrawn=True))
    db.flush()


# ── Lock ──────────────────────────────────────────────────────────────────────

def _image_source(db: Session, face: CardFace, number: int) -> Tuple[Optional[str], Optional[str]]:
    """(url, uploads subdir) of what this card's image will be copied from."""
    if face.media_id is not None:
        media = db.get(MediaItem, face.media_id)
        if media is None or not os.path.exists(os.path.join(UPLOAD_DIR, "media", os.path.basename(media.url))):
            raise HTTPException(400, f"Card {number}: its photo is gone")
        return media.url, "media"
    edition = db.get(EventTrophy, face.event_trophy_id) if face.event_trophy_id is not None else None
    if edition is None or edition.status != "revealed":
        raise HTTPException(400, f"Card {number}: its trophy is no longer revealed")
    winners = _winners(edition)
    if len(winners) != 1:
        raise HTTPException(400, f"Card {number}: a trophy with several winners needs a photo")
    return winners[0].avatar_url, None  # no avatar: a card without an image, like a member's


def lock_deck(db: Session, deck: SouvenirDeck, admin: User) -> None:
    """Final. Numbers the cards 1 to N, copies their images, and opens the
    Souvenirs boosters (granted lazily to each attendee, cards.ensure_grants).
    Everything is checked before any file is copied: a refused lock leaves
    nothing behind."""
    _require_draft(deck)
    faces = souvenir_cards(db, deck.event_id, withdrawn=True)
    if not SOUVENIR_DECK_MIN <= len(faces) <= SOUVENIR_DECK_MAX:
        raise HTTPException(400, f"A deck holds {SOUVENIR_DECK_MIN} to {SOUVENIR_DECK_MAX} cards ({len(faces)} now)")
    sources = [_image_source(db, face, n) for n, face in enumerate(faces, start=1)]
    now = datetime.utcnow()
    # Claimed in one statement: of two locks at once (a double click), only one
    # changes the row; the other stops here.
    claimed = (
        db.query(SouvenirDeck)
        .filter(SouvenirDeck.id == deck.id, SouvenirDeck.status == "draft")
        .update({"status": "locked", "locked_at": now, "locked_by": admin.id}, synchronize_session=False)
    )
    if not claimed:
        raise HTTPException(409, "This deck is locked")
    for n, (face, (url, subdir)) in enumerate(zip(faces, sources), start=1):
        face.position = n
        face.image_url = copy_upload(url, src_subdir=subdir, dst_subdir=CARDS_SUBDIR,
                                     prefix=f"souvenir_{deck.event_id}_{n}") if url else None
    title = deck.event.title if deck.event else f"event {deck.event_id}"
    add_audit(db, admin.id, "souvenir_deck_locked", f"{title}: {len(faces)} cards")
    db.flush()
    db.refresh(deck)


# ── Lighter images, after the lock ────────────────────────────────────────────
# The lock copies each photo as the gallery holds it: a phone's original, for
# every card of every booster, album and collection. A card needs far less
# (media_photos.CARD_LONG_SIDE). Encoding one takes seconds on a Pi — minutes
# for a deck, measured 2026-11-10 — so it can't happen inside the lock's
# request: the lock copies, then this replaces each copy with a WebP, one card
# at a time, right after the response (router_cards.lock_deck) and at startup
# (a restart in the middle, a restored backup). A card already light is skipped
# after reading its header, so a pass with nothing to do costs a few ms a card.

_running = threading.Lock()
_again = threading.Event()


def lighten_card_images() -> None:
    """Runs in the background, so it never raises. One pass at a time — one
    photo decoded in memory at a time —; a call during a pass makes that pass
    go round once more instead of starting a second one."""
    _again.set()
    while _again.is_set():
        if not _running.acquire(blocking=False):
            return  # the pass running now sees _again
        try:
            while _again.is_set():
                _again.clear()
                _lighten_all()
        finally:
            _running.release()


def _lighten_all() -> None:
    try:
        db = SessionLocal()
        try:
            # A Souvenir card has an image of its own only once its deck is
            # locked (lock_deck is the only writer); a withdrawn one has none.
            ids = [face_id for (face_id,) in db.query(CardFace.id).filter(
                CardFace.kind == "souvenir", CardFace.image_url.isnot(None),
            ).order_by(CardFace.id).all()]
        finally:
            db.close()
        done = sum(1 for face_id in ids if _lighten_one(face_id))
        if done:
            logger.info("Souvenir cards: %d of %d images made lighter", done, len(ids))
    except Exception:
        logger.exception("Souvenir cards: the lighter-image pass failed")


def _lighten_one(face_id: int) -> bool:
    db = SessionLocal()
    new_url = None
    try:
        face = db.get(CardFace, face_id)
        if face is None or not face.image_url:
            return False
        old_url = face.image_url
        try:
            with open(os.path.join(UPLOAD_DIR, CARDS_SUBDIR, os.path.basename(old_url)), "rb") as f:
                data = f.read()
        except OSError:
            return False
        light = make_card_image(data)  # the slow part, without the write lock
        if light is None:
            return False
        name = f"souvenir_{face.event_id}_{face.position}_{uuid.uuid4().hex}.webp"
        with open(os.path.join(UPLOAD_DIR, CARDS_SUBDIR, name), "wb") as f:
            f.write(light)
        new_url = f"/uploads/{CARDS_SUBDIR}/{name}"
        # Swapped under the write lock, against a fresh read: a card withdrawn
        # while its image was encoded (by an admin, its photo deleted, its
        # winner's account deleted) has lost its image_url, and keeps none.
        db.rollback()
        card_trades.lock(db)
        face = db.get(CardFace, face_id)
        if face is None or face.image_url != old_url:
            db.rollback()
            return False
        face.image_url = new_url
        db.commit()
        new_url = None  # published: it stays
        remove_upload(old_url, CARDS_SUBDIR)
        return True
    except Exception:
        db.rollback()
        logger.exception("Souvenir card %s: could not make its image lighter", face_id)
        return False
    finally:
        remove_upload(new_url, CARDS_SUBDIR)  # a file nobody points to
        db.close()


# ── Withdrawal ────────────────────────────────────────────────────────────────

def withdraw(db: Session, face: CardFace, deck: SouvenirDeck, actor: User, why: str) -> None:
    """Take a locked card's image off — every copy drawn shows the gap, its
    number stays, no booster draws it again. Closes the pending requests about
    it. A second withdrawal (a double click) changes nothing."""
    if deck.status != "locked":
        raise HTTPException(409, "Only a locked deck's card can be withdrawn")
    if face.withdrawn_at is not None:
        return
    now = datetime.utcnow()
    face.withdrawn_at = now
    remove_upload(face.image_url, CARDS_SUBDIR)
    face.image_url = None
    for req in db.query(SouvenirWithdrawalRequest).filter(
        SouvenirWithdrawalRequest.face_id == face.id, SouvenirWithdrawalRequest.resolved_at.is_(None),
    ).all():
        req.resolved_at, req.resolved_by, req.outcome = now, actor.id, "withdrawn"
    title = deck.event.title if deck.event else f"event {deck.event_id}"
    add_audit(db, actor.id, "souvenir_card_withdrawn", f"{title} #{face.position}: {why}")
    db.flush()


def on_media_deleted(db: Session, media_ids: Iterable[int], actor: User) -> None:
    """Called before photos leave the gallery (both delete routes of
    router_media), by their author or an admin. A draft's card made from one
    leaves the deck (a trophy's card goes back to its winner's avatar); a
    locked deck's card is withdrawn."""
    media_ids = list(media_ids)
    if not media_ids:
        return
    drafts = set()
    for face in db.query(CardFace).filter(CardFace.kind == "souvenir", CardFace.media_id.in_(media_ids)).all():
        deck = deck_for(db, face.event_id)
        if deck is not None and deck.status == "locked":
            withdraw(db, face, deck, actor, "photo deleted from the gallery")
        elif face.event_trophy_id is not None:
            face.media_id = None
        else:
            db.delete(face)
            drafts.add(face.event_id)
    db.flush()
    for event_id in drafts:
        _renumber(souvenir_cards(db, event_id, withdrawn=True))
    db.flush()


def request_withdrawal(db: Session, face: CardFace, user: User, reason: Optional[str]) -> SouvenirWithdrawalRequest:
    """A member asks; the admins decide (the request shows in the deck's
    editor, never in the activity feed). One pending request per member and
    card."""
    if face.withdrawn_at is not None:
        raise HTTPException(409, "This card is already withdrawn")
    if db.query(SouvenirWithdrawalRequest.id).filter(
        SouvenirWithdrawalRequest.face_id == face.id, SouvenirWithdrawalRequest.user_id == user.id,
        SouvenirWithdrawalRequest.resolved_at.is_(None),
    ).first():
        raise HTTPException(409, "You already asked for this card's withdrawal")
    req = SouvenirWithdrawalRequest(face_id=face.id, user_id=user.id, reason=(reason or "").strip() or None)
    db.add(req)
    db.flush()
    return req


def dismiss_request(db: Session, request_id: int, admin: User) -> None:
    """The card stays."""
    req = db.get(SouvenirWithdrawalRequest, request_id)
    if req is None:
        raise HTTPException(404, "Request not found")
    if req.resolved_at is not None:
        raise HTTPException(409, "This request is already closed")
    req.resolved_at, req.resolved_by, req.outcome = datetime.utcnow(), admin.id, "kept"
    add_audit(db, admin.id, "souvenir_request_dismissed", f"card {req.face_id}, asked by {req.user.username}")
    db.flush()
