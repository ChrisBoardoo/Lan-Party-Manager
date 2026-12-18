from sqlalchemy import Column, Integer, String, Float, Boolean, Date, DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    description = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    category = Column(String, default="general")
    date = Column(Date, nullable=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    # Who actually fronted the money. Nullable for legacy rows (fall back to
    # created_by). Drives the pro-rata who-owes-whom settlement.
    paid_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by], back_populates="expenses")
    payer = relationship("User", foreign_keys=[paid_by])
    event = relationship("LanEvent", foreign_keys=[event_id])


class SettlementPayment(Base):
    """What a debtor declared sending to a creditor for one event ("payment
    sent"). `amount` is the money sent, accumulated over successive marks for
    the same pair (one row per pair, see the unique constraint); it counts in
    the balances, so whatever changes afterwards (a late receipt, new dates)
    shows up as what's still owed. Deleting the row reverses it.

    Rows from before 1.3.4 have no amount: they stay plain "paid" flags on the
    matching line, the way they always worked (see prorata._normalize_payments)."""
    __tablename__ = "settlement_payments"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)  # debtor
    to_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)    # creditor
    amount = Column(Float, nullable=True)
    marked_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "from_user_id", "to_user_id"),)


class Transfer(Base):
    """Money that went from one member to another for an event's split (1.4.2,
    Trésorerie 2.0) — one row per transfer, not one per pair: date, note and who
    entered it are kept, and several transfers on the same pair add up. Written
    by "payment sent" (the debtor, amount = their line) and by the treasurer or
    an admin (any amount, any two members, the real date). Counts in the
    balances like a SettlementPayment with an amount used to; those rows were
    copied here by migration 0040, and only the amount-less legacy flags are
    still read from settlement_payments."""
    __tablename__ = "transfers"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    to_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    amount_cents = Column(Integer, nullable=False)
    # When the money moved (the bank date), not when it was entered.
    transferred_on = Column(Date, nullable=False)
    note = Column(String, nullable=True)
    recorded_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    from_user = relationship("User", foreign_keys=[from_user_id])
    to_user = relationship("User", foreign_keys=[to_user_id])
    recorder = relationship("User", foreign_keys=[recorded_by])


class SettlementPlan(Base):
    """An event's "who owes whom" plan as it was shown, frozen so that a payment
    only changes the lines of the people it concerns (treso2.0.md § 2.3 bis).
    `lines` is JSON [[from_user_id, to_user_id, cents], …]; `baked_transfer_ids`
    the transfers already counted in it; `fingerprint` the split it was
    computed on (a changed expense or stay makes it stale); `frozen_on` the
    local day it started being shown — a transfer dated before that was made
    against an older plan and triggers a recompute instead."""
    __tablename__ = "settlement_plans"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True)
    lines = Column(Text, nullable=False)
    baked_transfer_ids = Column(Text, nullable=False)
    fingerprint = Column(String, nullable=False)
    frozen_on = Column(Date, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

class GearItem(Base):
    """A piece of BYO kit for an event — either a member's **pledge** ("I'm
    bringing a switch") or an admin **request** ("we need a 4th monitor") that a
    member can claim. Per-event + per-user, mirroring the EventRSVP pattern;
    surfaces on the event card and the kiosk. Gated by the `gear` feature flag.

    `pledged_by` NULL = an open request nobody has committed to yet; claiming a
    request just sets `pledged_by`. `is_request` distinguishes an admin-posted
    need from a member's spontaneous bring. The personal "gear locker" (carryover
    suggestions) is derived by grouping a user's past pledges by name."""
    __tablename__ = "gear_items"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    category = Column(String, nullable=True)  # loose: network|power|display|peripheral|consumable|misc
    quantity = Column(Integer, default=1)
    note = Column(String, nullable=True)
    pledged_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    is_request = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    pledger = relationship("User", foreign_keys=[pledged_by])
    creator = relationship("User", foreign_keys=[created_by])


class GroceryItem(Base):
    """A food/drink shopping item for an event — a shared, collaborative list any
    attendee can add to (mirrors GearItem's per-event shape, but simpler: no
    claim/request workflow, just a direct "who's buying this" assignment plus a
    bought/not-bought checkbox). Gated by the `groceries` feature flag. No price
    field on purpose — actual cost splitting stays in Treasury, entered by hand
    by the treasurer once the shopping is done.

    `assigned_to` NULL = nobody's picked it up yet. `quantity` is a free-text
    string (not an int) so it can hold units groceries actually need ("2kg",
    "1 pack", "6") rather than just a bare count."""
    __tablename__ = "grocery_items"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    category = Column(String, nullable=True)  # free text, e.g. "Snacks", "Boissons"
    name = Column(String, nullable=False)
    quantity = Column(String, nullable=True)
    assigned_to = Column(Integer, ForeignKey("users.id"), nullable=True)
    is_bought = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    assignee = relationship("User", foreign_keys=[assigned_to])
    creator = relationship("User", foreign_keys=[created_by])


class EventChecklist(Base):
    """A member's **private** packing checklist for one event — nobody else, not
    even an admin, can read another user's row. One per (event, user).

    The 9 fixed items are columns rather than data, mirroring `UserSetup`: the
    vocabulary is fixed and translated (`checklist.field.computer` etc.), so
    column names ARE the i18n keys. Member-invented extras live in
    `EventChecklistField`, capped at 10 in the router — same split as
    UserSetup/UserSetupField."""
    __tablename__ = "event_checklists"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    computer = Column(Boolean, default=False)
    screen = Column(Boolean, default=False)
    screen_psu = Column(Boolean, default=False)
    keyboard_mouse = Column(Boolean, default=False)
    cables = Column(Boolean, default=False)
    mousepad = Column(Boolean, default=False)
    headset = Column(Boolean, default=False)
    vanity = Column(Boolean, default=False)
    backpack = Column(Boolean, default=False)

    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_checklist_event_user"),)

    event = relationship("LanEvent")
    user = relationship("User")
    fields = relationship(
        "EventChecklistField", back_populates="checklist",
        cascade="all, delete-orphan", order_by="EventChecklistField.sort_order",
    )


class EventChecklistField(Base):
    """A member-invented checklist row ("Passport", "Chair") — custom ONLY, same
    split as UserSetupField. Capped in the router, not the schema."""
    __tablename__ = "event_checklist_fields"

    id = Column(Integer, primary_key=True, index=True)
    checklist_id = Column(Integer, ForeignKey("event_checklists.id"), nullable=False, index=True)
    label = Column(String, nullable=False)
    checked = Column(Boolean, default=False)
    sort_order = Column(Integer, default=0)

    checklist = relationship("EventChecklist", back_populates="fields")

class EventMeal(Base):
    """One planned meal on a LAN weekend — tied to RSVP dates for automatic
    headcount, optional chef assignment, dish photo for culinary memory, and
    crew "Thanks chef!" likes."""
    __tablename__ = "event_meals"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    meal_date = Column(Date, nullable=False)
    slot = Column(String, nullable=False, default="dinner", server_default="dinner")
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    chef_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    photo_url = Column(String, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="meals")
    chef = relationship("User", foreign_keys=[chef_user_id])
    creator = relationship("User", foreign_keys=[created_by])
    likes = relationship("EventMealLike", back_populates="meal", cascade="all, delete-orphan")


class EventMealLike(Base):
    """One crew member's "Thanks chef!" acknowledgement on a meal."""
    __tablename__ = "event_meal_likes"

    id = Column(Integer, primary_key=True, index=True)
    meal_id = Column(Integer, ForeignKey("event_meals.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    meal = relationship("EventMeal", back_populates="likes")
    user = relationship("User")

    __table_args__ = (UniqueConstraint("meal_id", "user_id", name="uq_event_meal_like_user"),)


class EventFloorplan(Base):
    """Per-LAN room geometry & table/marker layout in real meters (1.7.0 Lot 3)."""
    __tablename__ = "event_floorplans"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, unique=True, index=True)
    room_width_m = Column(Float, nullable=False, default=8.0, server_default="8.0")
    room_depth_m = Column(Float, nullable=False, default=6.0, server_default="6.0")
    room_height_m = Column(Float, nullable=False, default=2.8, server_default="2.8")
    seat_width_m = Column(Float, nullable=False, default=0.85, server_default="0.85")
    layout_json = Column(Text, nullable=False, default='{"tables":[],"markers":[]}', server_default='{"tables":[],"markers":[]}')
    updated_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    event = relationship("LanEvent")
    updater = relationship("User", foreign_keys=[updated_by])


class EventFloorplanSeat(Base):
    """One member's booked physical seat at a LAN event."""
    __tablename__ = "event_floorplan_seats"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    seat_key = Column(String, nullable=False)
    seat_number = Column(Integer, nullable=False, default=1, server_default="1")
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    booked_at = Column(DateTime, server_default=func.now())
    # Custom monitor setup JSON: {"monitors":[{"size_in":27,"orientation":"horizontal"}]} (1.9.0-rc2)
    monitor_config = Column(Text, nullable=True)
    # Day-D physical arrival check-in timestamp (1.9.0-rc2 Jalon 2.3)
    checked_in_at = Column(DateTime, nullable=True)

    event = relationship("LanEvent")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint("event_id", "seat_key", name="uq_floorplan_seat_key"),
        UniqueConstraint("event_id", "user_id", name="uq_floorplan_seat_user"),
    )


class FloorplanTemplate(Base):
    """Reusable room floorplan template saved by an Architect or Admin (1.9.0-rc2)."""
    __tablename__ = "floorplan_templates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(80), nullable=False)
    room_width_m = Column(Float, nullable=False, default=8.0, server_default="8.0")
    room_depth_m = Column(Float, nullable=False, default=6.0, server_default="6.0")
    room_height_m = Column(Float, nullable=False, default=2.8, server_default="2.8")
    seat_width_m = Column(Float, nullable=False, default=0.85, server_default="0.85")
    layout_json = Column(Text, nullable=False, default='{"tables":[],"markers":[]}', server_default='{"tables":[],"markers":[]}')
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by])


class EventCarpool(Base):
    """Driver-offered ride to a LAN event with passenger & PC trunk capacity (1.9.0-rc2)."""
    __tablename__ = "event_carpools"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    driver_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    origin = Column(String(100), nullable=False)
    departure_time = Column(String(60), nullable=False)
    passenger_seats = Column(Integer, nullable=False, default=3, server_default="3")
    trunk_slots = Column(Integer, nullable=False, default=2, server_default="2")
    note = Column(String(200), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent")
    driver = relationship("User", foreign_keys=[driver_id])
    passengers = relationship("EventCarpoolPassenger", back_populates="carpool", cascade="all, delete-orphan")


class EventCarpoolPassenger(Base):
    """One crew member riding in a carpool, with optional PC/monitor trunk slot."""
    __tablename__ = "event_carpool_passengers"

    id = Column(Integer, primary_key=True, index=True)
    carpool_id = Column(Integer, ForeignKey("event_carpools.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    needs_trunk = Column(Boolean, nullable=False, default=True, server_default="1")
    joined_at = Column(DateTime, server_default=func.now())

    carpool = relationship("EventCarpool", back_populates="passengers")
    user = relationship("User", foreign_keys=[user_id])

    __table_args__ = (UniqueConstraint("carpool_id", "user_id", name="uq_carpool_passenger"),)
