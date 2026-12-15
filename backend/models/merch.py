from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


# ── Crew merch (1.6.0, roadmap piste B) ──────────────────────────────────────
# A permanent showcase, switched on by an admin (`merch_enabled`, default OFF):
# each item links out to the crew's own shop (print on demand). LPM never takes
# an order or a payment and knows nothing of what anyone bought; the only member
# data is a self-declared "I own one". No event_id: merch belongs to no LAN.

class MerchItem(Base):
    __tablename__ = "merch_items"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)  # ≤ 80, rendered as text
    description = Column(Text, nullable=True)  # ≤ 500
    # Indicative "from" price in integer cents, in the instance's currency: the
    # real price is the shop's.
    price_cents = Column(Integer, nullable=True)
    link_url = Column(String, nullable=False)  # https only, opened with noopener
    sort_order = Column(Integer, nullable=False, default=0)
    featured = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, server_default=func.now())

    photos = relationship("MerchItemPhoto", order_by="MerchItemPhoto.sort_order", viewonly=True)


class MerchItemPhoto(Base):
    """Uploaded into LPM, never hot-linked from the shop (members' IPs, CSP)
    nor fetched server-side from a typed URL (SSRF). Re-encoded on upload, so
    no metadata survives. The first two are the front and the back."""
    __tablename__ = "merch_item_photos"

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("merch_items.id"), nullable=False, index=True)
    url = Column(String, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, server_default=func.now())


class MerchOwned(Base):
    """"I own one": declared by the member, with a size or colour if they like.
    One row per member and item, so a double click can't make two."""
    __tablename__ = "merch_owned"
    __table_args__ = (UniqueConstraint("user_id", "item_id", name="uq_merch_owned_user_item"),)

    id = Column(Integer, primary_key=True, index=True)
    item_id = Column(Integer, ForeignKey("merch_items.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    size = Column(String, nullable=True)
    color = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
