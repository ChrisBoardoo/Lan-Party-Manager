"""Cards & boosters — the crew collects each other.

Unlike XP and badges (computed on read), a booster can't be derived from other
data: its content is drawn **once, server-side, when it's granted**, and stored.
Opening it only reveals what was drawn — closing the tab mid-animation redraws
nothing, and the API never shows a booster's content before it's opened.

Grants are lazy and idempotent. `ensure_grants` runs when a member looks at
their cards and adds what they've earned since; the unique
(owner, source_type, source_id) makes a second run a no-op. No scheduler, and
no hook in the features that earn boosters — except the trophy endpoints,
which take back an unopened booster when a reveal is undone
(`revoke_trophy_boosters`).

What earns a booster (rules and rates in cards_rules.py), counted from the day
the feature was switched on (`cards_since`) — nothing before it, by decision
(no backfill):
- attendance: one per LAN attended ("in" RSVP), from its first day, to open
  together on site. Attendance is locked from that day (only a treasurer or an
  admin can change it), so the pool is settled. A member taken out of the LAN
  can neither see nor open its booster until put back in; it's never deleted
  nor redrawn, so going out and back in neither stacks boosters nor rerolls
  one (`unopened_boosters`). Once opened, it stays;
- trophy: one per trophy won, from its reveal;
- xp_level: one per XP level reached above the level the member had when
  cards first looked at them (`users.cards_level_base`); XP feature on only;
- purchase: bought with spendable XP (earned + recycled − spent; the level is untouched),
  a Players booster of the latest LAN or a Souvenirs booster of a locked deck;
- souvenir: one per attendee of a LAN whose Souvenir deck is locked;
- daily: one per local day the member did something with the crew (any
  interaction, see `active_days`: a chat message, a reaction, a photo sent, an
  invitation answered, a planning proposal or answer, an accepted trade, a
  chess challenge or move…), a small booster drawn where the member misses
  the most: a locked Souvenir deck or the latest LAN's Players, weighted by
  the cards missing, commons first (`_DailyPool.pick`); nothing once both are
  complete, Epics included. Counted from the day this reached the instance
  (`daily_since`), at most DAILY_CATCH_UP_DAYS back.

A booster belongs to an edition — a LAN. A Players booster (`kind` "members")
is drawn from that LAN's attendees, the owner excluded, never the same member
twice; an Epic may be the owner's own face. A Souvenirs booster is drawn from
the LAN's locked deck (souvenirs.py), nobody excluded. The last card is Epic
with the source's rate. Each member also gets their own card once, the
signature card, which never comes out of a booster.

Faces: a member's photo is copied into uploads/cards/ the first time one of
their cards is drawn for an edition (CardFace), so an avatar change — which
deletes the old file — never changes or breaks the cards already drawn. A
Souvenir card's image is copied when its deck is locked.
"""
import json
import secrets
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Dict, Iterable, List, Optional, Set, Tuple

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

import card_trades
from activity import add_activity
from cards_rules import (
    BOOSTER_PRICE_XP, DAILY_BOOSTER_SIZE, DAILY_CATCH_UP_DAYS, EPIC_RATES, PURCHASE_WINDOW_DAYS, PURCHASES_PER_WEEK,
    RECYCLE_PAID_PER_MONTH, RECYCLE_XP, SOUVENIR_BOOSTER_SIZE, booster_size,
)
from event_utils import _instance_tz, local_day_start_utc, local_today
from models import (
    AppSetting, BlockVote, Card, CardBooster, CardFace, CardTrade, CardTradeItem, ChatMessage, ChatMessageReaction,
    ChatPollVote, Duel, DuelMessage, DuelMove, EventRSVP, EventTrophy, EventTrophyWinner, LanEvent, MediaItem, MediaReaction,
    MerchOwned, ScheduleBlock, SouvenirDeck, User,
)
from router_settings import get_setting, is_feature_enabled
from uploads import copy_upload, remove_upload
from xp import CHAT_MIN_CHARS, build_ledger, user_xp

# Not random.random(): nobody gets to predict or replay the draws.
_rng = secrets.SystemRandom()

CARDS_SUBDIR = "cards"


# ── Settings ──────────────────────────────────────────────────────────────────

def cards_since(db: Session) -> date:
    """The day the feature was first switched on: grants count from it. Set by
    router_settings when an admin enables cards; written here as today if it
    is missing (an instance enabled before the setting existed)."""
    raw = get_setting(db, "cards_since")
    try:
        if raw:
            return date.fromisoformat(raw)
    except ValueError:
        pass
    today = local_today(db)
    row = db.query(AppSetting).filter(AppSetting.key == "cards_since").first()
    if row:
        row.value = today.isoformat()
    else:
        db.add(AppSetting(key="cards_since", value=today.isoformat()))
    return today


# ── Editions & pools ──────────────────────────────────────────────────────────

def active_members(db: Session) -> List[User]:
    """Every active non-deleted crew member — the pool for Players boosters
    (1.9.0-rc3: having an active account is enough to be collectable, no LAN
    RSVP required; deactivating an account removes it from decks and draws)."""
    return (
        db.query(User)
        .filter(
            User.is_active == True,  # noqa: E712
            User.deleted_at.is_(None),
        )
        .order_by(User.id)
        .all()
    )


def attendees(db: Session, event_id: int) -> List[User]:
    """Who can be drawn in a booster of this LAN: its active "in" attendees."""
    return (
        db.query(User)
        .join(EventRSVP, EventRSVP.user_id == User.id)
        .filter(
            EventRSVP.event_id == event_id,
            EventRSVP.status == "in",
            User.is_active == True,  # noqa: E712
            User.deleted_at.is_(None),
        )
        .order_by(User.id)
        .all()
    )


def latest_edition(db: Session, today: Optional[date] = None) -> Optional[LanEvent]:
    """The edition of boosters that don't come from a LAN (XP level, purchase,
    signature card): the latest LAN that has started, else the next one."""
    today = today or local_today(db)
    started = (
        db.query(LanEvent)
        .filter(LanEvent.start_date <= today)
        .order_by(LanEvent.start_date.desc(), LanEvent.id.desc())
        .first()
    )
    return started or db.query(LanEvent).order_by(LanEvent.start_date, LanEvent.id).first()


class _Levels:
    """Members' XP levels, computed once per request and only if a face needs
    one (the XP ledger walks every tournament, photo and chat message)."""

    def __init__(self, db: Session, ledger=None):
        self.db = db
        self.ledger = ledger  # shared with the caller when it already built one
        self._levels: Optional[Dict[int, int]] = None

    def get(self, user_id: int) -> Optional[int]:
        if not is_feature_enabled(self.db, "xp"):
            return None
        if self._levels is None:
            ledger = self.ledger if self.ledger is not None else build_ledger(self.db)
            users = self.db.query(User.id).filter(User.deleted_at.is_(None)).all()
            self._levels = {uid: ledger.summary(uid).level for (uid,) in users}
        return self._levels.get(user_id)


def _face(db: Session, event: LanEvent, member: User, levels: _Levels) -> CardFace:
    face = db.query(CardFace).filter(CardFace.event_id == event.id, CardFace.user_id == member.id).first()
    if face:
        return face
    image = copy_upload(member.avatar_url, src_subdir=None, dst_subdir=CARDS_SUBDIR,
                        prefix=f"face_{event.id}_{member.id}")
    face = CardFace(event_id=event.id, user_id=member.id, username=member.username,
                    image_url=image, xp_level=levels.get(member.id))
    db.add(face)
    db.flush()  # the session doesn't autoflush: the next draw must see it
    return face


# ── Grants ────────────────────────────────────────────────────────────────────

def souvenir_cards(db: Session, event_id: int, *, withdrawn: bool = False) -> List[CardFace]:
    """A LAN's Souvenir cards in deck order — without the withdrawn ones
    unless asked."""
    q = db.query(CardFace).filter(CardFace.event_id == event_id, CardFace.kind == "souvenir")
    if not withdrawn:
        q = q.filter(CardFace.withdrawn_at.is_(None))
    return q.order_by(CardFace.position, CardFace.id).all()


def _draw_members(
    db: Session, owner: User, event: LanEvent, levels: _Levels, rate: float, size: Optional[int] = None,
) -> Tuple[List[CardFace], bool]:
    """A Players booster: the others at that LAN, never the same member twice.
    Its size follows the LAN's band (cards_rules.booster_size), capped at
    `size` when given (the daily booster's DAILY_BOOSTER_SIZE).

    The Epic may be the owner's own face (decided 2026-10-28,
    md/2.features/cards/cards_souvenirs.md §6.7): it's drawn last, among the
    attendees not drawn yet plus the owner — if the owner was at that LAN. A
    common of oneself never comes out: the signature card is that."""
    everyone = active_members(db)
    pool = [u for u in everyone if u.id != owner.id]
    size = booster_size(len(pool)) if size is None else min(size, booster_size(len(pool)))
    if size == 0:
        return [], False
    drawn = _rng.sample(pool, size)
    epic = _rng.random() < rate
    if epic:
        rest = [u for u in pool if u not in drawn[:-1]]
        if len(pool) < len(everyone):
            rest.append(owner)
        # sample(…, 1), not choice(): the tests' stand-in for _rng has sample.
        drawn[-1] = _rng.sample(rest, 1)[0]
    return [_face(db, event, member, levels) for member in drawn], epic


def _draw_souvenirs(
    db: Session, deck: SouvenirDeck, rate: float, size: int = SOUVENIR_BOOSTER_SIZE,
) -> Tuple[List[CardFace], bool]:
    """A Souvenirs booster: `size` cards of the deck (SOUVENIR_BOOSTER_SIZE, or
    DAILY_BOOSTER_SIZE for the daily one), never the same twice, nobody
    excluded (a trophy's winner may draw its card)."""
    pool = souvenir_cards(db, deck.event_id)
    size = min(size, len(pool))
    if size == 0:
        return [], False
    drawn = _rng.sample(pool, size)
    return drawn, _rng.random() < rate


def _grant(
    db: Session, owner: User, source_type: str, source_id: Optional[int], event: LanEvent,
    levels: _Levels, cost_xp: int = 0, deck: Optional[SouvenirDeck] = None,
    size: Optional[int] = None,
) -> Optional[CardBooster]:
    """Draw and store a booster — a Players one, or a Souvenirs one when `deck`
    is given — or None if it already exists (same source) or there's nothing to
    draw. `size` caps it (the daily booster); otherwise a Players booster
    follows its LAN's band and a Souvenirs one holds SOUVENIR_BOOSTER_SIZE."""
    if source_id is not None and db.query(CardBooster.id).filter(
        CardBooster.owner_id == owner.id,
        CardBooster.source_type == source_type,
        CardBooster.source_id == source_id,
    ).first():
        return None
    rate = EPIC_RATES[source_type]
    if deck is None:
        faces, epic = _draw_members(db, owner, event, levels, rate, size)
    else:
        faces, epic = _draw_souvenirs(db, deck, rate, size or SOUVENIR_BOOSTER_SIZE)
    if not faces:
        return None
    size = len(faces)
    booster = CardBooster(
        owner_id=owner.id, source_type=source_type, source_id=source_id, event_id=event.id,
        kind="members" if deck is None else "souvenirs", size=size, epic_rate=rate, cost_xp=cost_xp,
    )
    for slot, face in enumerate(faces, start=1):
        booster.cards.append(Card(
            owner_id=owner.id, face=face, slot=slot, kind="pulled",
            # At most one Epic, always the last card.
            rarity="epic" if epic and slot == size else "common",
        ))
    db.add(booster)
    db.flush()
    return booster


def _ensure_signature(db: Session, owner: User, today: date, levels: _Levels) -> None:
    if db.query(Card.id).filter(Card.owner_id == owner.id, Card.kind == "signature").first():
        return
    event = latest_edition(db, today)
    if event is None:
        return
    db.add(Card(owner_id=owner.id, face=_face(db, event, owner, levels), slot=1, rarity="common", kind="signature"))
    db.flush()


def xp_ledger(db: Session):
    """The XP ledger when XP is on, else None — built once per request and
    handed to ensure_grants / xp_balance / buy_booster (Q-1 of the 2026-10-20
    review: GET /cards/me used to build it two to three times)."""
    return build_ledger(db) if is_feature_enabled(db, "xp") else None


# ── Daily booster ─────────────────────────────────────────────────────────────

def daily_since(db: Session) -> date:
    """The first day the daily booster counts here: the day it reached this
    instance (the first visit with cards on). Written then, like `cards_since`
    for an instance enabled before that setting: nobody gets a booster per day
    of chat before the feature existed."""
    raw = get_setting(db, "cards_daily_since")
    try:
        if raw:
            return date.fromisoformat(raw)
    except ValueError:
        pass
    today = local_today(db)
    row = db.query(AppSetting).filter(AppSetting.key == "cards_daily_since").first()
    if row:
        row.value = today.isoformat()
    else:
        db.add(AppSetting(key="cards_daily_since", value=today.isoformat()))
    return today


def active_days(db: Session, user_id: int, first: date, last: date) -> Set[date]:
    """The local days in [first, last] on which the member did something with
    the crew — any interaction, one booster a day whatever the number (decided
    by CrossWax on 2026-11-24, retention_quotidienne.md §11 (a)):
    - a message xp.py would count (three characters or more, not their
      previous message again), in the Craving Chat or in a chess game's chat;
    - a reaction on a photo or a message;
    - a photo or a GIF sent in the Craving Chat, a vote on one of its polls;
    - a photo or a video sent to the gallery;
    - an answer to an event's invitation (the first one; changing it later
      doesn't count again);
    - a game proposed in the planning, or an answer to a proposal;
    - an accepted card trade (either side);
    - while duels are on: a challenge sent, a challenge accepted, a move;
    - while merch is on: an "I own one".
    Opening a page or being logged in never counts (§9 point 2)."""
    tz = _instance_tz(db)
    start, end = local_day_start_utc(db, first), local_day_start_utc(db, last + timedelta(days=1))

    def local(at: datetime) -> date:
        return at.replace(tzinfo=timezone.utc).astimezone(tz).date()

    days: Set[date] = set()

    def chat_days(rows) -> None:
        previous = None
        for at, content in rows:
            text = " ".join((content or "").split()).casefold()
            repeated = previous == text
            previous = text
            if len(text) >= CHAT_MIN_CHARS and not repeated:
                days.add(local(at))

    def stamped(column, owner, *extra) -> None:
        for (at,) in db.query(column).filter(owner == user_id, column >= start, column < end, *extra).all():
            days.add(local(at))

    chat_days(
        db.query(ChatMessage.created_at, ChatMessage.content)
        .filter(ChatMessage.user_id == user_id, ChatMessage.created_at >= start, ChatMessage.created_at < end)
        .order_by(ChatMessage.created_at, ChatMessage.id)
        .all()
    )
    for model in (MediaReaction, ChatMessageReaction, BlockVote, ChatPollVote):
        stamped(model.created_at, model.user_id)
    stamped(ChatMessage.created_at, ChatMessage.user_id, ChatMessage.image_url.isnot(None))
    stamped(MediaItem.created_at, MediaItem.uploaded_by)
    stamped(EventRSVP.created_at, EventRSVP.user_id)
    stamped(ScheduleBlock.created_at, ScheduleBlock.created_by)
    for (at,) in db.query(CardTrade.decided_at).filter(
        CardTrade.status == "accepted",
        or_(CardTrade.proposer_id == user_id, CardTrade.recipient_id == user_id),
        CardTrade.decided_at >= start, CardTrade.decided_at < end,
    ).all():
        days.add(local(at))
    if is_feature_enabled(db, "duels"):
        stamped(DuelMove.created_at, DuelMove.user_id)
        stamped(Duel.created_at, Duel.challenger_id)
        stamped(Duel.started_at, Duel.opponent_id)
        chat_days(
            db.query(DuelMessage.created_at, DuelMessage.content)
            .filter(DuelMessage.user_id == user_id, DuelMessage.created_at >= start, DuelMessage.created_at < end)
            .order_by(DuelMessage.created_at, DuelMessage.id)
            .all()
        )
    if is_feature_enabled(db, "merch"):
        stamped(MerchOwned.created_at, MerchOwned.user_id)
    return days


_RARITIES = ("common", "epic")


class _DailyPool:
    """What the daily booster can still bring a member, and from where: the
    locked Souvenir decks (newest lock first) and the Players cards of the
    latest LAN (decided by CrossWax on 2026-11-25, retention_quotidienne.md
    §15). What the member holds counts their unopened boosters: those cards
    are drawn."""

    def __init__(self, db: Session, owner: User):
        self.db = db
        self.owner = owner
        self.decks = (
            db.query(SouvenirDeck)
            .filter(SouvenirDeck.status == "locked", SouvenirDeck.locked_at.isnot(None))
            .order_by(SouvenirDeck.locked_at.desc(), SouvenirDeck.id.desc())
            .all()
        )
        self.faces = {d.event_id: [f.id for f in souvenir_cards(db, d.event_id)] for d in self.decks}
        # Souvenirs held, by LAN: {(face_id, rarity)}.
        self.held: Dict[int, Set[Tuple[int, str]]] = defaultdict(set)
        if self.decks:
            for event_id, face_id, rarity in (
                db.query(CardFace.event_id, Card.face_id, Card.rarity)
                .join(CardFace, CardFace.id == Card.face_id)
                .filter(Card.owner_id == owner.id, Card.recycled_at.is_(None), CardFace.kind == "souvenir",
                        CardFace.event_id.in_(list(self.faces)))
                .all()
            ):
                self.held[event_id].add((face_id, rarity))
        # Players, read the first time an edition is asked for: who can be drawn
        # (the attendees but the owner), whether the owner was there (their own
        # Epic can come out), and what the owner holds: {(user_id, rarity)}.
        self._players: Dict[int, Tuple[List[int], bool]] = {}
        self.players_held: Dict[int, Set[Tuple[int, str]]] = {}

    def _edition(self, edition: LanEvent) -> Tuple[List[int], bool]:
        if edition.id not in self._players:
            ids = [u.id for u in active_members(self.db)]
            self._players[edition.id] = ([i for i in ids if i != self.owner.id], self.owner.id in ids)
            self.players_held[edition.id] = set(
                self.db.query(CardFace.user_id, Card.rarity)
                .join(CardFace, CardFace.id == Card.face_id)
                .filter(Card.owner_id == self.owner.id, Card.recycled_at.is_(None), CardFace.kind == "member",
                        CardFace.event_id == edition.id)
                .all()
            )
        return self._players[edition.id]

    def offers_anything(self, edition: Optional[LanEvent]) -> bool:
        """A daily booster exists here at all: a locked deck, or a LAN with
        someone else in it to draw."""
        return bool(self.decks) or (edition is not None and bool(self._edition(edition)[0]))

    def _missing_players(self, edition: Optional[LanEvent], rarity: str) -> int:
        if edition is None:
            return 0
        others, there = self._edition(edition)
        if not others:  # nobody to draw: no Players booster at all
            return 0
        held = self.players_held[edition.id]
        wanted = others + [self.owner.id] if rarity == "epic" and there else others
        return sum(1 for user_id in wanted if (user_id, rarity) not in held)

    def _gaps(self, locked_before: datetime, edition: Optional[LanEvent]):
        """What the member still misses, for the weighted draw: the rarity that
        counts (commons first; Epics only once every common of both is there),
        the decks locked before `locked_before` with their gaps in that rarity,
        and the Players gap. None: nothing left to collect."""
        decks = [d for d in self.decks if d.locked_at < locked_before]
        for rarity in _RARITIES:
            gaps = [
                (deck, sum(1 for face_id in self.faces[deck.event_id] if (face_id, rarity) not in self.held[deck.event_id]))
                for deck in decks
            ]
            players = self._missing_players(edition, rarity)
            if players or any(n for _, n in gaps):
                return gaps, players
        return None

    def complete(self, locked_before: datetime, edition: Optional[LanEvent]) -> bool:
        return self._gaps(locked_before, edition) is None

    def pick(self, locked_before: datetime, edition: Optional[LanEvent]) -> Optional[Tuple[Optional[SouvenirDeck], LanEvent]]:
        """Where a day's booster comes from: (deck, its LAN) for Souvenirs,
        (None, edition) for Players, None when nothing is left.

        A weighted draw, per member: the chance of Souvenirs is their share of
        the cards this member still misses (30 Souvenirs and 10 Players missing:
        3 boosters in 4 are Souvenirs). Without a locked deck, that's Players
        every time. Commons count first: Epics almost never complete (§14.1)
        and would otherwise outweigh real gaps. The deck: the newest lock still
        missing a card of that rarity. Inside the booster nothing changes: the
        Epic's chance stays EPIC_RATES["daily"]."""
        found = self._gaps(locked_before, edition)
        if found is None:
            return None
        gaps, players = found
        souvenirs = sum(n for _, n in gaps)
        if _rng.random() * (souvenirs + players) < souvenirs:
            deck = next(deck for deck, n in gaps if n)
            return deck, deck.event
        return None, edition

    def add(self, booster: CardBooster) -> None:
        if booster.kind == "souvenirs":
            self.held[booster.event_id].update((card.face_id, card.rarity) for card in booster.cards)
        else:
            self.players_held.setdefault(booster.event_id, set()).update(
                (card.face.user_id, card.rarity) for card in booster.cards
            )


def _grant_daily(db: Session, user: User, today: date, since: date, levels: _Levels) -> None:
    """One daily booster per active day not paid yet, within the last
    DAILY_CATCH_UP_DAYS, drawn where the member misses the most (`_DailyPool.
    pick`). A day pays from the decks locked by its end: a deck locked today
    doesn't pay for last week's chat. The Players side is the latest LAN as of
    that day, like a purchase."""
    first = max(since, daily_since(db), today - timedelta(days=DAILY_CATCH_UP_DAYS - 1))
    if first > today:
        return
    paid = {
        source_id for (source_id,) in db.query(CardBooster.source_id).filter(
            CardBooster.owner_id == user.id,
            CardBooster.source_type == "daily",
            CardBooster.source_id >= first.toordinal(),
        ).all()
    }
    days = [first + timedelta(days=n) for n in range((today - first).days + 1)]
    days = [day for day in days if day.toordinal() not in paid]
    if not days:
        return
    pool = _DailyPool(db, user)
    if not pool.offers_anything(latest_edition(db, today)):
        return
    active = active_days(db, user.id, days[0], today)
    for day in days:
        if day not in active:
            continue
        source = pool.pick(local_day_start_utc(db, day + timedelta(days=1)), latest_edition(db, day))
        if source is None:
            continue
        deck, event = source
        booster = _grant(db, user, "daily", day.toordinal(), event, levels, deck=deck, size=DAILY_BOOSTER_SIZE)
        if booster is not None:
            pool.add(booster)


def daily_status(db: Session, user: User) -> Optional[dict]:
    """Today's daily booster, for the collection page: "earned" (granted
    today), "waiting" (nothing done with the crew yet today) or "complete"
    (every locked deck and the latest LAN's Players collected, Epics
    included). None when cards are off, or when there's nothing to draw from
    (no locked deck, and no LAN with someone else in it)."""
    if not is_feature_enabled(db, "cards"):
        return None
    today = local_today(db)
    out = {"size": DAILY_BOOSTER_SIZE}
    if db.query(CardBooster.id).filter(
        CardBooster.owner_id == user.id,
        CardBooster.source_type == "daily",
        CardBooster.source_id == today.toordinal(),
    ).first():
        return {**out, "status": "earned"}
    pool = _DailyPool(db, user)
    edition = latest_edition(db, today)
    if not pool.offers_anything(edition):
        return None
    if pool.complete(local_day_start_utc(db, today + timedelta(days=1)), edition):
        return {**out, "status": "complete"}
    return {**out, "status": "waiting"}


def ensure_grants(db: Session, user: User, ledger=None) -> None:
    """Grant whatever `user` has earned and not received yet. Idempotent; the
    caller commits. Two concurrent runs can race on the unique constraints —
    the routes roll back and run it once more (see router_cards)."""
    if not is_feature_enabled(db, "cards") or user.deleted_at is not None or not user.is_active:
        return
    today = local_today(db)
    since = cards_since(db)
    if ledger is None:
        ledger = xp_ledger(db)
    levels = _Levels(db, ledger)

    _ensure_signature(db, user, today, levels)

    # Attendance: every LAN the member is in, from its first day, unless it was
    # over before the feature started.
    attended = (
        db.query(LanEvent)
        .join(EventRSVP, EventRSVP.event_id == LanEvent.id)
        .filter(
            EventRSVP.user_id == user.id,
            EventRSVP.status == "in",
            LanEvent.end_date >= since,
            LanEvent.start_date <= today,
        )
        .order_by(LanEvent.end_date)
        .all()
    )
    for event in attended:
        _grant(db, user, "attendance", event.id, event, levels)

    # Trophies won, revealed since the feature started. `revealed_at` is UTC and
    # `since` a local day: a ceremony that runs past midnight must still count.
    since_utc = local_day_start_utc(db, since)
    won = (
        db.query(EventTrophy)
        .join(EventTrophyWinner, EventTrophyWinner.event_trophy_id == EventTrophy.id)
        .filter(
            EventTrophyWinner.user_id == user.id,
            EventTrophy.status == "revealed",
            EventTrophy.revealed_at >= since_utc,
        )
        .order_by(EventTrophy.revealed_at)
        .all()
    )
    for edition in won:
        _grant(db, user, "trophy", edition.id, edition.event, levels)

    # Souvenirs: one booster per locked deck of a LAN the member is in. No
    # `since` here: an admin locks a deck on purpose, after its LAN, and the
    # first deck (October 2026) is of a LAN that predates the feature.
    decks = (
        db.query(SouvenirDeck)
        .join(EventRSVP, EventRSVP.event_id == SouvenirDeck.event_id)
        .filter(EventRSVP.user_id == user.id, EventRSVP.status == "in", SouvenirDeck.status == "locked")
        .order_by(SouvenirDeck.locked_at, SouvenirDeck.id)
        .all()
    )
    for deck in decks:
        _grant(db, user, "souvenir", deck.id, deck.event, levels, deck=deck)

    # XP levels reached above the base level.
    if ledger is not None:
        level = ledger.summary(user.id).level
        if user.cards_level_base is None:
            user.cards_level_base = level  # no payout for levels reached before cards
        elif level > user.cards_level_base:
            event = latest_edition(db, today)
            if event is not None:
                for n in range(user.cards_level_base + 1, level + 1):
                    _grant(db, user, "xp_level", n, event, levels)

    # Daily: a small booster, Souvenirs or Players, per day the member did
    # something with the crew.
    _grant_daily(db, user, today, since, levels)


def revoke_trophy_boosters(db: Session, edition_id: int, keep_owner_ids: Iterable[int] = ()) -> int:
    """A reveal undone, or a winner removed after it: take back the trophy's
    unopened boosters from whoever no longer won it. An opened booster stays —
    its cards were seen, taking them back would be worse than the mistake."""
    keep = set(keep_owner_ids)
    boosters = (
        db.query(CardBooster)
        .filter(
            CardBooster.source_type == "trophy",
            CardBooster.source_id == edition_id,
            CardBooster.opened_at.is_(None),
        )
        .all()
    )
    n = 0
    for b in boosters:
        if b.owner_id not in keep:
            db.delete(b)
            n += 1
    return n


def scrub_faces(db: Session, user: User) -> None:
    """An account deleted: its photo comes off every card face (the copies are
    deleted) and the faces take the account's anonymized name. The cards stay
    in the others' collections, as "departed".

    There is no opt-out of the cards (decided 2026-10-18): a card shows a
    username and a profile picture — any avatar will do — never anything
    nominative, and being collectable is the point of the feature."""
    for face in db.query(CardFace).filter(CardFace.user_id == user.id).all():
        remove_upload(face.image_url, CARDS_SUBDIR)
        face.image_url = None
        face.username = user.username

    # A trophy's Souvenir card shows its winner's avatar when the admin gave
    # it no photo (souvenirs.lock_deck): that goes too, when this account was
    # the edition's only winner.
    editions = [e for (e,) in db.query(EventTrophyWinner.event_trophy_id).filter(
        EventTrophyWinner.user_id == user.id).all()]
    if not editions:
        return
    for face in db.query(CardFace).filter(
        CardFace.kind == "souvenir", CardFace.event_trophy_id.in_(editions),
        CardFace.media_id.is_(None), CardFace.image_url.isnot(None),
    ).all():
        winners = {uid for (uid,) in db.query(EventTrophyWinner.user_id).filter(
            EventTrophyWinner.event_trophy_id == face.event_trophy_id).all()}
        if winners == {user.id}:
            remove_upload(face.image_url, CARDS_SUBDIR)
            face.image_url = None


# ── XP balance & purchase ─────────────────────────────────────────────────────

def xp_spent(db: Session, user_id: int) -> int:
    """Spendable XP spent: boosters bought, and cosmetics (cosmetics.py)."""
    import cosmetics  # cosmetics reads the balance from here

    boosters = db.query(func.coalesce(func.sum(CardBooster.cost_xp), 0)).filter(CardBooster.owner_id == user_id).scalar()
    return boosters + cosmetics.xp_spent(db, user_id)


def xp_balance(db: Session, user: User, ledger=None) -> Optional[int]:
    """Spendable XP: earned + recycled − spent on boosters. None when XP is
    off. Earned XP is recomputed on read and can drop (a corrected score, a
    deleted photo), so the balance can go below zero: that blocks purchases, it
    never takes a booster back. Recycled XP is spendable only: it never counts
    for the level (CrossWax, 2026-11-25)."""
    if not is_feature_enabled(db, "xp"):
        return None
    import predictions

    return (
        user_xp(db, user.id, ledger).total
        + recycled_xp(db, user.id)
        + predictions.user_prediction_net_xp(db, user.id)
        - xp_spent(db, user.id)
    )


# ── Recycling ─────────────────────────────────────────────────────────────────
# Decided by CrossWax on 2026-11-25 (md/2.features/retention_quotidienne.md
# §14.3, cards_rules.RECYCLE_*): a common duplicate goes for spendable XP, the
# first few of each month. Its row stays, `recycled_at` set (card_trade_items
# may point at it); every read of the collection leaves it out.

def _local_month(db: Session, at: datetime) -> Tuple[int, int]:
    local = at.replace(tzinfo=timezone.utc).astimezone(_instance_tz(db))
    return local.year, local.month


def recycled_xp(db: Session, user_id: int) -> int:
    """The spendable XP a member's recycled duplicates brought: the first
    RECYCLE_PAID_PER_MONTH of each local month pay RECYCLE_XP."""
    months: Dict[Tuple[int, int], int] = defaultdict(int)
    for (at,) in db.query(Card.recycled_at).filter(Card.owner_id == user_id, Card.recycled_at.isnot(None)).all():
        months[_local_month(db, at)] += 1
    return sum(min(n, RECYCLE_PAID_PER_MONTH) for n in months.values()) * RECYCLE_XP


def _recycled_this_month(db: Session, user_id: int) -> int:
    today = local_today(db)
    first = today.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    return db.query(func.count(Card.id)).filter(
        Card.owner_id == user_id,
        Card.recycled_at >= local_day_start_utc(db, first),
        Card.recycled_at < local_day_start_utc(db, following),
    ).scalar()


def recycle_status(db: Session, user: User) -> Optional[dict]:
    """For the collection page: what a recycled duplicate brings and how many
    still pay this month. None when recycling is off."""
    if not is_feature_enabled(db, "cards_recycling"):
        return None
    done = _recycled_this_month(db, user.id)
    return {
        "xp_per_card": RECYCLE_XP,
        "per_month": RECYCLE_PAID_PER_MONTH,
        "paid_left": max(RECYCLE_PAID_PER_MONTH - done, 0),
    }


def _offered(db: Session, user_id: int) -> Set[int]:
    """The member's cards in an offer still pending: recycled last."""
    return {
        card_id for (card_id,) in db.query(CardTradeItem.card_id)
        .join(CardTrade, CardTrade.id == CardTradeItem.trade_id)
        .filter(CardTrade.status == "pending", CardTradeItem.from_user_id == user_id)
        .all()
    }


def recycle(db: Session, user: User, face_id: Optional[int] = None, count: int = 1) -> dict:
    """Recycle common duplicates into spendable XP: `count` copies of the type
    (`face_id`, common), or every duplicate when `face_id` is None. One copy of
    each type always stays, never the signature card goes, never an Epic. A
    copy that sits in a pending offer goes last; if it goes, the offer becomes
    impossible and closes on its next read, like any card that moved.

    The caller has taken the write lock (card_trades.lock) and commits: a
    double click on "Recycle" with two copies would otherwise recycle both."""
    if not is_feature_enabled(db, "cards_recycling"):
        raise HTTPException(400, "Recycling is not enabled")
    offered = _offered(db, user.id)
    holding = card_trades.Holdings(db).of(user.id)
    chosen: List[Card] = []
    for (type_face, rarity), copies in holding.items():
        if rarity != "common" or (face_id is not None and type_face != face_id):
            continue
        spare = len(copies) - 1
        candidates = sorted((c for c in copies if c.kind != "signature"), key=lambda c: (c.id in offered, -c.id))
        take = min(spare, len(candidates)) if face_id is None else min(spare, len(candidates), count)
        chosen.extend(candidates[:take])
    if not chosen or (face_id is not None and len(chosen) < count):
        raise HTTPException(409, "No duplicate left to recycle")
    paid_left = max(RECYCLE_PAID_PER_MONTH - _recycled_this_month(db, user.id), 0)
    now = datetime.utcnow()
    for card in chosen:
        card.recycled_at = now
    db.flush()
    # A listing of a type with no duplicate left closes now (a fresh holding:
    # the one above still counts the recycled copies).
    card_trades.close_stale_listings(db, [user.id])
    return {"recycled": len(chosen), "xp": min(len(chosen), paid_left) * RECYCLE_XP}


def _recent_purchases(db: Session, user_id: int) -> List[datetime]:
    """When the member bought a booster in the rolling week, oldest first."""
    window_start = datetime.utcnow() - timedelta(days=PURCHASE_WINDOW_DAYS)
    return sorted(
        at for (at,) in db.query(CardBooster.granted_at).filter(
            CardBooster.owner_id == user_id,
            CardBooster.source_type == "purchase",
            CardBooster.granted_at >= window_start,
        ).all()
        if at is not None
    )


def purchase_allowance(db: Session, user: User) -> tuple[int, Optional[datetime]]:
    """(purchases left this rolling week, when the next one frees up if none)."""
    recent = _recent_purchases(db, user.id)
    left = max(0, PURCHASES_PER_WEEK - len(recent))
    next_at = recent[-PURCHASES_PER_WEEK] + timedelta(days=PURCHASE_WINDOW_DAYS) if left == 0 and recent else None
    return left, next_at


def buy_booster(db: Session, user: User, ledger=None, deck_id: Optional[int] = None) -> CardBooster:
    """A Players booster of the latest LAN, or — with `deck_id` — a Souvenirs
    booster of that locked deck, open to every member, there or not: that's
    how a newcomer completes an older deck. Same price, rate and weekly cap."""
    if not is_feature_enabled(db, "xp"):
        raise HTTPException(400, "XP is not enabled")
    deck = None
    if deck_id is not None:
        deck = db.get(SouvenirDeck, deck_id)
        if deck is None or deck.status != "locked":
            raise HTTPException(404, "Souvenir deck not found")
    # Exact same spendable balance formula as xp_balance(): earned + recycled +
    # prediction net (wagers/payouts) - spent. Keeping predictions out let a player
    # double-spend wagered/lost XP on boosters and blocked winners from spending
    # prediction profits.
    import predictions

    def _spendable_left() -> int:
        return (
            user_xp(db, user.id, ledger).total
            + recycled_xp(db, user.id)
            + predictions.user_prediction_net_xp(db, user.id)
            - xp_spent(db, user.id)
        )

    if len(_recent_purchases(db, user.id)) >= PURCHASES_PER_WEEK:
        raise HTTPException(400, "Weekly purchase limit reached")
    if _spendable_left() < BOOSTER_PRICE_XP:
        raise HTTPException(400, "Not enough XP")
    event = latest_edition(db) if deck is None else deck.event
    if event is None:
        raise HTTPException(400, "No LAN yet")
    booster = _grant(db, user, "purchase", None, event, _Levels(db, ledger), cost_xp=BOOSTER_PRICE_XP, deck=deck)
    if booster is None:
        raise HTTPException(400, "Nobody to collect at this LAN yet" if deck is None else "This deck has no card left")
    # Checked again now that the booster is written (flushed): a purchase or wager that
    # ran at the same moment — a double click, two tabs — wasn't visible to the
    # checks above; it is to these, since our write waited for its commit. The
    # unique constraint can't arbitrate (a purchase has no source_id), so the
    # loser gives its booster back (D-1 of the 2026-10-20 review).
    if _spendable_left() < 0:
        db.rollback()
        raise HTTPException(409, "Not enough XP: another purchase went through first")
    if len(_recent_purchases(db, user.id)) > PURCHASES_PER_WEEK:
        db.rollback()
        raise HTTPException(409, "Weekly purchase limit reached by a purchase that went through first")
    return booster


# ── Unopened boosters ─────────────────────────────────────────────────────────

def _attending(db: Session, user_id: int) -> set:
    """The LANs this member is "in" at, right now."""
    return {
        event_id for (event_id,) in db.query(EventRSVP.event_id).filter(
            EventRSVP.user_id == user_id, EventRSVP.status == "in",
        ).all()
    }


def _withheld(booster: CardBooster, attending: set) -> bool:
    """A booster given for being at a LAN (attendance, a deck's lock) whose
    owner is no longer in it."""
    return booster.source_type in ("attendance", "souvenir") and booster.event_id not in attending


def unopened_boosters(db: Session, user: User) -> List[CardBooster]:
    """The boosters waiting to be opened, oldest first, minus the attendance
    boosters of LANs the member was taken out of (they come back, unchanged,
    if the member is put back in)."""
    attending = _attending(db, user.id)
    boosters = (
        db.query(CardBooster)
        .filter(CardBooster.owner_id == user.id, CardBooster.opened_at.is_(None))
        .order_by(CardBooster.granted_at, CardBooster.id)
        .all()
    )
    return [b for b in boosters if not _withheld(b, attending)]


# ── Opening ───────────────────────────────────────────────────────────────────

def open_booster(db: Session, user: User, booster_id: int) -> CardBooster:
    """Mark the booster opened and return it. Opening again returns the same
    cards: a crash mid-animation neither loses nor redraws anything."""
    booster = db.query(CardBooster).filter(CardBooster.id == booster_id).first()
    if booster is None or booster.owner_id != user.id:
        raise HTTPException(404, "Booster not found")
    if booster.opened_at is None and _withheld(booster, _attending(db, user.id)):
        raise HTTPException(409, "You are no longer attending this LAN")
    if booster.opened_at is None:
        # Claimed in one statement: two opens at the same moment (a double
        # click) both saw opened_at None above; only one changes the row here,
        # and only that one announces the Epic. The other returns the same
        # cards, as a replay does.
        claimed = (
            db.query(CardBooster)
            .filter(CardBooster.id == booster.id, CardBooster.opened_at.is_(None))
            .update({"opened_at": datetime.utcnow()}, synchronize_session=False)
        )
        db.refresh(booster)
        if claimed:
            for card in booster.cards:
                if card.rarity == "epic":
                    # Broadcast: an Epic is an event for the whole crew (Hub feed,
                    # desktop toast). Common cards stay quiet, or the day after a
                    # LAN would drown the feed.
                    add_activity(db, user.id, "card_epic_pulled", _epic_line(card, user), "card", card.id)
    return booster


def _epic_line(card: Card, owner: User) -> str:
    face = card.face
    if face.kind == "souvenir":
        return f"pulled an Epic Souvenir card of {face.event.title if face.event else 'a LAN'}"
    if face.user_id == owner.id:
        return "pulled their own Epic card"
    return f"pulled an Epic card of {face.username}"


# ── Reading ───────────────────────────────────────────────────────────────────

class CardView:
    """Turns stored cards into what the API shows, with the per-edition facts
    computed once per request: card numbers, trophies won, who is gone."""

    def __init__(self, db: Session):
        self.db = db
        self._numbers: Dict[int, List[int]] = {}
        self._trophies: Dict[int, Dict[int, List[str]]] = {}
        self._users: Dict[int, Optional[User]] = {}
        self._from: Dict[int, str] = {}  # card id → who it was traded from
        self._deck_sizes: Dict[int, int] = {}  # event id → cards in its deck, withdrawn included
        self._editions: Dict[int, Optional[dict]] = {}  # trophy edition id → what a card shows of it

    def _edition_ids(self, event_id: int) -> List[int]:
        if event_id not in self._numbers:
            self._numbers[event_id] = [u.id for u in active_members(self.db)]
        return self._numbers[event_id]

    def _edition_trophies(self, event_id: int) -> Dict[int, List[str]]:
        if event_id not in self._trophies:
            by_user: Dict[int, List[str]] = {}
            rows = (
                self.db.query(EventTrophyWinner.user_id, EventTrophy)
                .join(EventTrophy, EventTrophy.id == EventTrophyWinner.event_trophy_id)
                .filter(EventTrophy.event_id == event_id, EventTrophy.status == "revealed")
                .all()
            )
            for uid, edition in rows:
                by_user.setdefault(uid, []).append(f"{edition.trophy.emoji or '🏆'} {edition.trophy.name}")
            self._trophies[event_id] = by_user
        return self._trophies[event_id]

    def _user(self, user_id: int) -> Optional[User]:
        if user_id not in self._users:
            self._users[user_id] = self.db.query(User).filter(User.id == user_id).first()
        return self._users[user_id]

    def deck_size(self, event_id: int) -> int:
        if event_id not in self._deck_sizes:
            self._deck_sizes[event_id] = (
                self.db.query(func.count(CardFace.id))
                .filter(CardFace.event_id == event_id, CardFace.kind == "souvenir")
                .scalar()
            )
        return self._deck_sizes[event_id]

    def _edition(self, edition_id: Optional[int]) -> Optional[dict]:
        """A trophy card's trophy and winners — while its edition is revealed
        (un-revealing hides them again, as everywhere else)."""
        if edition_id is None:
            return None
        if edition_id not in self._editions:
            edition = self.db.get(EventTrophy, edition_id)
            self._editions[edition_id] = None if edition is None or edition.status != "revealed" else {
                "name": edition.trophy.name,
                "emoji": edition.trophy.emoji,
                "winners": sorted((w.user.username for w in edition.winners if w.user), key=str.lower),
            }
        return self._editions[edition_id]

    def souvenir_face(self, face: CardFace) -> dict:
        event = face.event
        return {
            "kind": "souvenir",
            "user_id": None,
            "username": None,
            "image_url": face.image_url,  # NULL once withdrawn
            "xp_level": None,
            "event_id": face.event_id,
            "event_title": event.title if event else "",
            "year": event.start_date.year if event else None,
            "number": face.position,
            "edition_size": self.deck_size(face.event_id),
            "trophies": [],
            "departed": False,
            "caption": face.caption,
            "emoji": face.emoji,
            "focus_x": face.focus_x,
            "focus_y": face.focus_y,
            "withdrawn": face.withdrawn_at is not None,
            "trophy": self._edition(face.event_trophy_id),
            "design": json.loads(face.design) if face.design else None,
        }

    def face(self, face: CardFace) -> dict:
        if face.kind == "souvenir":
            return self.souvenir_face(face)
        member = self._user(face.user_id)
        departed = member is None or member.deleted_at is not None
        hidden = departed
        ids = self._edition_ids(face.event_id)
        event = face.event
        return {
            "kind": "member",
            "user_id": face.user_id,
            "username": member.username if departed and member else face.username,
            "image_url": None if hidden else face.image_url,
            "xp_level": face.xp_level,
            "event_id": face.event_id,
            "event_title": event.title if event else "",
            "year": event.start_date.year if event else None,
            "number": ids.index(face.user_id) + 1 if face.user_id in ids else None,
            "edition_size": len(ids),
            "trophies": [] if departed else self._edition_trophies(face.event_id).get(face.user_id, []),
            "departed": departed,
        }

    def load_provenance(self, cards: Iterable[Card]) -> None:
        """Who each traded card came from (its last accepted trade), for the
        collection's "got it from Powet". One query for the lot."""
        ids = [c.id for c in cards if c.acquired_at is not None]
        if not ids:
            return
        rows = (
            self.db.query(CardTradeItem.card_id, User.username)
            .join(CardTrade, CardTrade.id == CardTradeItem.trade_id)
            .join(User, User.id == CardTradeItem.from_user_id)
            .filter(CardTradeItem.card_id.in_(ids), CardTrade.status == "accepted")
            .order_by(CardTrade.decided_at, CardTrade.id)
            .all()
        )
        for card_id, username in rows:
            self._from[card_id] = username  # the last trade wins

    def card(self, card: Card) -> dict:
        booster = card.booster
        return {
            "id": card.id,
            "face_id": card.face_id,
            "rarity": card.rarity,
            "kind": card.kind,
            "slot": card.slot,
            "source_type": booster.source_type if booster else "signature",
            "obtained_at": card.acquired_at or (booster.opened_at if booster else card.created_at),
            "acquired_at": card.acquired_at,
            "acquired_from": self._from.get(card.id),
            "face": self.face(card.face),
        }


def booster_out(booster: CardBooster) -> dict:
    return {
        "id": booster.id,
        "source_type": booster.source_type,
        "kind": booster.kind or "members",
        "event_id": booster.event_id,
        "event_title": booster.event.title if booster.event else "",
        "size": booster.size,
        "epic_rate": booster.epic_rate,
        "granted_at": booster.granted_at,
        "opened_at": booster.opened_at,
    }


def owned_cards(db: Session, owner_id: int, *, exclude_booster: Optional[int] = None) -> List[Card]:
    """A member's cards that have been seen: the signature card and every card
    of an opened booster. Cards of an unopened booster don't exist yet, as far
    as anyone can tell; a recycled one is gone. Member cards of a deactivated
    account (is_active=False, not deleted) are hidden from decks until
    reactivated."""
    q = (
        db.query(Card)
        .join(CardFace, CardFace.id == Card.face_id)
        .outerjoin(User, User.id == CardFace.user_id)
        .outerjoin(CardBooster, CardBooster.id == Card.booster_id)
        .filter(Card.owner_id == owner_id, Card.recycled_at.is_(None))
        .filter((Card.booster_id.is_(None)) | (CardBooster.opened_at.isnot(None)))
        .filter(
            (CardFace.kind == "souvenir")
            | (CardFace.user_id.is_(None))
            | (User.id.is_(None))
            | (User.deleted_at.isnot(None))
            | (User.is_active == True)  # noqa: E712
        )
    )
    if exclude_booster is not None:
        q = q.filter((Card.booster_id.is_(None)) | (Card.booster_id != exclude_booster))
    return q.all()


def _albums(db: Session, view: CardView, held: Dict[int, List[Card]]) -> List[dict]:
    """One album per locked Souvenir deck, newest LAN first: every number of
    the deck, and for each number the member holds, its cards. A number they
    don't hold shows nothing else, like an empty sticker slot — the album must
    not give the deck away."""
    decks = db.query(SouvenirDeck).filter(SouvenirDeck.status == "locked").all()
    if not decks:
        return []
    faces = (
        db.query(CardFace)
        .filter(CardFace.kind == "souvenir", CardFace.event_id.in_([d.event_id for d in decks]))
        .order_by(CardFace.position, CardFace.id)
        .all()
    )
    by_event: Dict[int, List[CardFace]] = defaultdict(list)
    for face in faces:
        by_event[face.event_id].append(face)
    albums = []
    for deck in sorted(decks, key=lambda d: (d.event.start_date if d.event else date.min, d.id), reverse=True):
        slots = []
        for face in by_event[deck.event_id]:
            mine = sorted((view.card(c) for c in held.get(face.id, [])), key=lambda c: (c["rarity"] != "epic", c["id"]))
            slots.append({
                "number": face.position,
                "withdrawn": face.withdrawn_at is not None,
                "count": len(mine),
                "epic_count": sum(1 for c in mine if c["rarity"] == "epic"),
                "cards": mine,
            })
        event = deck.event
        albums.append({
            "deck_id": deck.id,
            "event_id": deck.event_id,
            "event_title": event.title if event else "",
            "year": event.start_date.year if event else None,
            "size": len(slots),
            "collected": sum(1 for s in slots if s["count"]),
            "slots": slots,
        })
    return albums


def locked_decks(db: Session) -> List[dict]:
    """The decks a member can buy Souvenirs boosters of, newest LAN first."""
    decks = db.query(SouvenirDeck).filter(SouvenirDeck.status == "locked").all()
    view = CardView(db)
    out = [
        {
            "id": d.id,
            "event_id": d.event_id,
            "event_title": d.event.title if d.event else "",
            "year": d.event.start_date.year if d.event else None,
            "size": view.deck_size(d.event_id),
            "locked_at": d.locked_at,
        }
        for d in decks
    ]
    return sorted(out, key=lambda d: (d["locked_at"] or datetime.min, d["id"]), reverse=True)


def collection(db: Session, owner: User) -> dict:
    """A member's collection: one entry per collected member (Epic first, then
    the most collected), and one album per Souvenir deck. `collected` /
    `crew_size` is the members' completion counter (active members other than
    the owner); each album has its own."""
    view = CardView(db)
    owned = owned_cards(db, owner.id)
    view.load_provenance(owned)
    groups: Dict[int, List[dict]] = {}
    souvenirs: Dict[int, List[Card]] = defaultdict(list)  # face id → cards
    by_type: Dict[tuple, List[Card]] = {}
    for card in owned:
        by_type.setdefault(card_trades.card_type(card), []).append(card)
        if card.face.kind == "souvenir":
            souvenirs[card.face_id].append(card)
        else:
            groups.setdefault(card.face.user_id, []).append(view.card(card))

    # Trading (card_trades.py): per type, the copies held, those that can be
    # given (all but one, never the signature), and whether one is listed.
    spare = card_trades.tradable(by_type)
    listed = card_trades.listed_types(db, owner.id) & set(spare)
    types = [
        {
            "face_id": face_id,
            "rarity": rarity,
            "count": len(cards),
            "tradable": len(spare.get((face_id, rarity), [])),
            "listed": (face_id, rarity) in listed,
            "card_ids": [c.id for c in spare.get((face_id, rarity), [])],
        }
        for (face_id, rarity), cards in by_type.items()
    ]

    members = []
    for user_id, cards in groups.items():
        cards.sort(key=lambda c: (c["rarity"] != "epic", -(c["face"]["year"] or 0), c["id"]))
        top = cards[0]["face"]
        members.append({
            "user_id": user_id,
            "username": top["username"],
            "image_url": top["image_url"],
            "departed": top["departed"],
            "count": len(cards),
            "epic_count": sum(1 for c in cards if c["rarity"] == "epic"),
            "cards": cards,
        })
    members.sort(key=lambda m: (m["user_id"] != owner.id, -m["epic_count"], -m["count"], m["username"].lower()))

    crew = {
        u.id for u in db.query(User.id).filter(User.deleted_at.is_(None), User.is_active == True).all()  # noqa: E712
    } - {owner.id}
    return {
        "owner_id": owner.id,
        "members": members,
        "collected": len(crew & set(groups)),
        "crew_size": len(crew),
        "total_cards": len(owned),
        "epic_cards": sum(1 for c in owned if c.rarity == "epic"),
        "types": types,
        "decks": _albums(db, view, souvenirs),
    }


def new_member_ids(db: Session, booster: CardBooster) -> List[int]:
    """The members of this booster the owner had no card of before it — the
    "New!" tag of a Players booster's recap."""
    before = {c.face.user_id for c in owned_cards(db, booster.owner_id, exclude_booster=booster.id)
              if c.face.kind != "souvenir"}
    return sorted({c.face.user_id for c in booster.cards if c.face.kind != "souvenir"} - before)


def new_face_ids(db: Session, booster: CardBooster) -> List[int]:
    """The Souvenir cards of this booster the owner had no copy of before it —
    "New!" for a Souvenirs booster, where each card is its own (no member)."""
    before = {c.face_id for c in owned_cards(db, booster.owner_id, exclude_booster=booster.id)}
    return sorted({c.face_id for c in booster.cards if c.face.kind == "souvenir"} - before)

