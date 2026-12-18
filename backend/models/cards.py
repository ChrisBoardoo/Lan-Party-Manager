from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, ForeignKey, Index, Text, UniqueConstraint, text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


# ── Cards & boosters (see cards.py) ───────────────────────────────────────────
# Unlike XP and badges, a booster is not derivable from other data: its content
# is drawn once, server-side, when it's granted, and must never be redrawn.

class CardFace(Base):
    """What a card shows, for one edition (one LAN). Two kinds:

    - "member": a member's face, the photo copied into uploads/cards/ when
      their first card of that edition is drawn, so changing avatar later never
      changes (or deletes) the cards already out there;
    - "souvenir": one card of the LAN's Souvenir deck (souvenirs.py), composed
      by an admin from the LAN's photos and revealed trophies. No member
      (`user_id` NULL, so it never meets uq_card_face: SQLite holds NULLs
      distinct). Its image is copied into uploads/cards/ when the deck is
      locked; until then the editor previews the photo or the winner's avatar.

    With the rarity, a face is a card's *type*: trades work the same for both."""
    __tablename__ = "card_faces"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="member", server_default="member")  # member | souvenir
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)  # NULL: a souvenir
    username = Column(String, nullable=True)  # NULL: a souvenir
    image_url = Column(String, nullable=True)  # NULL: no avatar at the time, deleted since, or withdrawn
    xp_level = Column(Integer, nullable=True)  # NULL when XP was off
    created_at = Column(DateTime, server_default=func.now())
    # Souvenirs only.
    caption = Column(String, nullable=True)
    emoji = Column(String, nullable=True)
    position = Column(Integer, nullable=True)  # the card's number in its deck, 1 to N once locked
    # The gallery photo it was made from. No foreign key: deleting the photo
    # withdraws the card, in code (souvenirs.on_media_deleted).
    media_id = Column(Integer, nullable=True, index=True)
    # A trophy's card: the edition, whose winners show on read.
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=True)
    # Where the portrait card centres the (often landscape) photo, 0 to 1.
    focus_x = Column(Float, nullable=True)
    focus_y = Column(Float, nullable=True)
    # Withdrawn from a locked deck: its image is gone, its number stays.
    withdrawn_at = Column(DateTime, nullable=True)
    # JSON: the card's look as the deck's editor composed it — frame, foil,
    # filter, zoom, type line, flavor text, corner stat (schemas.SouvenirDesign:
    # named values only, never free CSS).
    design = Column(Text, nullable=True)

    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_card_face"),)

    event = relationship("LanEvent")
    user = relationship("User", foreign_keys=[user_id])
    trophy_edition = relationship("EventTrophy")


class CardBooster(Base):
    """A booster a member received. Its cards are drawn at grant time and
    stored; opening it only reveals them. `source_type` + `source_id` make a
    grant idempotent (an event id, a trophy edition id, an XP level); a
    purchase has no source_id and may repeat."""
    __tablename__ = "card_boosters"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    source_type = Column(String, nullable=False)  # attendance | trophy | xp_level | purchase | souvenir | daily
    source_id = Column(Integer, nullable=True)  # souvenir: the deck's id; daily: the local day's ordinal
    # members: drawn from the LAN's attendees; souvenirs: from its locked deck.
    kind = Column(String, nullable=False, default="members", server_default="members")
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)  # the edition
    size = Column(Integer, nullable=False)
    epic_rate = Column(Float, nullable=False)
    cost_xp = Column(Integer, nullable=False, default=0, server_default="0")
    granted_at = Column(DateTime, server_default=func.now())
    opened_at = Column(DateTime, nullable=True)

    __table_args__ = (UniqueConstraint("owner_id", "source_type", "source_id", name="uq_card_booster_source"),)

    event = relationship("LanEvent")
    cards = relationship("Card", back_populates="booster", cascade="all, delete-orphan", order_by="Card.slot")


class Card(Base):
    """One card a member owns. `kind` = "pulled" (from a booster, in `slot`
    order; an Epic is always the last slot) or "signature" (their own card,
    given once, never in a booster)."""
    __tablename__ = "cards"

    id = Column(Integer, primary_key=True, index=True)
    booster_id = Column(Integer, ForeignKey("card_boosters.id"), nullable=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False)
    slot = Column(Integer, nullable=False, default=1)
    rarity = Column(String, nullable=False, default="common")  # common | epic
    kind = Column(String, nullable=False, default="pulled")  # pulled | signature
    created_at = Column(DateTime, server_default=func.now())
    # When the current owner got it by a trade; NULL = still the one who drew it.
    acquired_at = Column(DateTime, nullable=True)
    # When its owner recycled this duplicate into spendable XP (cards.recycle,
    # since 1.6.0): it's out of the collection and of every trade, but the row
    # stays — card_trade_items may point at it, and foreign keys are enforced.
    recycled_at = Column(DateTime, nullable=True)

    booster = relationship("CardBooster", back_populates="cards")
    face = relationship("CardFace")


class CardListing(Base):
    """A duplicate put up for trade in the crew's market. It's about a card
    *type* (face, rarity), not one card: duplicates are identical. Closed by its
    author, or on read once they no longer have a duplicate of that type."""
    __tablename__ = "card_listings"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False)
    rarity = Column(String, nullable=False)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    closed_at = Column(DateTime, nullable=True)

    face = relationship("CardFace")
    owner = relationship("User", foreign_keys=[owner_id])


class CardTrade(Base):
    """An offer between two members: cards from each side (card_trade_items).
    Nothing is reserved while it's pending — everything is checked again when
    it's accepted. Expiry is computed on read.

    status: pending | accepted | declined | cancelled | expired
    closed_reason (cancelled only): "proposer" (withdrawn by its author) |
    "unavailable" (a card left, a duplicate ran out, a member left)."""
    __tablename__ = "card_trades"

    id = Column(Integer, primary_key=True, index=True)
    proposer_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    recipient_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    listing_id = Column(Integer, ForeignKey("card_listings.id"), nullable=True)
    status = Column(String, nullable=False, default="pending", index=True)
    closed_reason = Column(String, nullable=True)
    note = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    decided_at = Column(DateTime, nullable=True)
    expires_at = Column(DateTime, nullable=False)
    # Set when it's accepted (card_trades.accept, since 1.6.0): it brought a
    # card type new to at least one of the two, so it pays both of them XP
    # (xp.TRADE_XP, capped per month). False: nothing new for anyone — a round
    # trip. NULL: accepted before the rule; no XP, still counted for the
    # monthly contract as it was.
    pays_xp = Column(Boolean, nullable=True)

    proposer = relationship("User", foreign_keys=[proposer_id])
    recipient = relationship("User", foreign_keys=[recipient_id])
    items = relationship("CardTradeItem", back_populates="trade", cascade="all, delete-orphan")


class CardTradeItem(Base):
    """One card in a trade, and whose side it's on. Once the trade is accepted,
    also the card's provenance ("got it from Powet")."""
    __tablename__ = "card_trade_items"

    id = Column(Integer, primary_key=True, index=True)
    trade_id = Column(Integer, ForeignKey("card_trades.id"), nullable=False, index=True)
    card_id = Column(Integer, ForeignKey("cards.id"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)

    trade = relationship("CardTrade", back_populates="items")
    card = relationship("Card")


class SouvenirDeck(Base):
    """A LAN's Souvenir deck (souvenirs.py): its cards are the `card_faces` of
    kind "souvenir" of that LAN. A draft is for admins only; locking it is
    final (the list, the order and the numbers no longer move) and gives every
    attendee a Souvenir booster. One deck per LAN."""
    __tablename__ = "souvenir_decks"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    status = Column(String, nullable=False, default="draft")  # draft | locked
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    locked_at = Column(DateTime, nullable=True)
    locked_by = Column(Integer, ForeignKey("users.id"), nullable=True)

    event = relationship("LanEvent")


class SouvenirWithdrawalRequest(Base):
    """A member asking the admins to withdraw a locked Souvenir card (a photo
    they'd rather not see collected). Never in the activity feed, which the
    whole crew reads: the admins see it in the deck's editor. One pending
    request per member and card — a partial unique index, so a double click
    can't file two."""
    __tablename__ = "souvenir_withdrawal_requests"

    id = Column(Integer, primary_key=True, index=True)
    face_id = Column(Integer, ForeignKey("card_faces.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    reason = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    resolved_at = Column(DateTime, nullable=True)
    resolved_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    outcome = Column(String, nullable=True)  # withdrawn | kept

    __table_args__ = (
        Index("uq_souvenir_request_pending", "face_id", "user_id", unique=True,
              sqlite_where=text("resolved_at IS NULL")),
    )

    face = relationship("CardFace")
    user = relationship("User", foreign_keys=[user_id])


class MonthlyContract(Base):
    """A month's contract (quests.py): the objectives drawn for it, the first
    time anyone looked at it that month, and kept as drawn — so what's asked
    never changes mid-month. While the month runs, progress is computed from
    the facts, like the rest of the XP; once it's over, its outcome is frozen
    here (quests.freeze_closed_months) and never computed again."""
    __tablename__ = "monthly_contracts"

    month = Column(String, primary_key=True)  # "YYYY-MM", instance timezone
    # JSON: [{"code", "target", "event_id"?, "min_score"?}] — an objective's
    # rules are drawn with it (minigame: the score a run needs, per game)
    objectives = Column(Text, nullable=False)
    required = Column(Integer, nullable=False)  # objectives to meet: 2, fewer if fewer were drawn
    created_at = Column(DateTime, server_default=func.now())
    # Frozen once the month is over: {"met": [user ids], "progress": {"<user id>":
    # {"<code>": n}}}. NULL while it runs. A rule changed later, an account
    # linked after the fact (a Riot ID) or a fact deleted can't move it, nor
    # the XP members may have spent since (1.6.0, roadmap item 1.6 C).
    results = Column(Text, nullable=True)
    closed_at = Column(DateTime, nullable=True)


class WeeklyChallengeClaim(Base):
    """Persisted completion record for the rotating weekly crew challenge (1.9.0-rc3)."""
    __tablename__ = "weekly_challenge_claims"

    id = Column(Integer, primary_key=True, index=True)
    week_key = Column(String(16), unique=True, nullable=False, index=True)  # e.g. "2026-W51"
    challenge_key = Column(String(40), nullable=False)
    completed_at = Column(DateTime, server_default=func.now(), nullable=False)
