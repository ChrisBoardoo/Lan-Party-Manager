from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Optional, List
from datetime import date, datetime
from .auth import UserPublic


# ── Expenses ──────────────────────────────────────────────────────────────────

class ExpenseCreate(BaseModel):
    description: str = Field(..., min_length=1, max_length=300)
    # Finite, at least one cent, at most 100 000 €. `inf` or `1e308` used to be
    # stored as is and break every treasury view (JSON can't carry them back).
    amount: float = Field(..., ge=0.01, le=100_000, allow_inf_nan=False)
    category: str = Field("general", max_length=40)
    date: date
    event_id: Optional[int] = None
    paid_by: Optional[int] = None

    @field_validator("amount", mode="before")
    @classmethod
    def _amount_is_a_number(cls, v):
        if isinstance(v, bool):  # JSON `true` would otherwise become 1.0
            raise ValueError("amount must be a number")
        return v

    @field_validator("amount")
    @classmethod
    def _amount_to_cents(cls, v: float) -> float:
        return round(v, 2)


class ExpenseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    description: str
    amount: float
    category: str
    date: date
    created_by: int
    paid_by: Optional[int] = None
    event_id: Optional[int] = None
    created_at: datetime
    creator: UserPublic
    payer: Optional[UserPublic] = None

# ── Pro-rata ──────────────────────────────────────────────────────────────────

class ProRataShare(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str]
    nights: int
    percentage: float
    amount: float


class SettlementLine(BaseModel):
    from_user_id: int
    from_username: str
    to_user_id: int
    to_username: str
    to_phone: Optional[str] = None  # only populated for the debtor (viewer) of this line
    amount: float
    paid: bool = False


class ProRataResult(BaseModel):
    total_expenses: float
    event_id: Optional[int] = None
    event_title: Optional[str] = None
    event_start: Optional[str]
    event_end: Optional[str]
    total_nights: int
    total_person_nights: int
    shares: List[ProRataShare]
    settlements: List[SettlementLine] = []

# ── Gear / BYO ("who's bringing what") ─────────────────────────────────────────

class GearItemCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: Optional[str] = Field(None, max_length=40)
    quantity: int = Field(1, ge=1, le=999)
    note: Optional[str] = Field(None, max_length=300)


class GearItemUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    category: Optional[str] = Field(None, max_length=40)
    quantity: Optional[int] = Field(None, ge=1, le=999)
    note: Optional[str] = Field(None, max_length=300)


class GearItemOut(BaseModel):
    id: int
    event_id: int
    name: str
    category: Optional[str] = None
    quantity: int
    note: Optional[str] = None
    is_request: bool
    pledged_by: Optional[int] = None
    pledged_username: Optional[str] = None       # populated from the pledger relationship
    pledged_avatar_url: Optional[str] = None
    created_by: int
    created_at: datetime


class GearSuggestion(BaseModel):
    """One entry in a user's personal "gear locker" — an item they've brought
    before, offered pre-ticked for carryover into a new event."""
    name: str
    category: Optional[str] = None
    quantity: int
    times_brought: int
    last_event_title: Optional[str] = None


class GearCarryoverItem(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: Optional[str] = Field(None, max_length=40)
    quantity: int = Field(1, ge=1, le=999)


class GearCarryover(BaseModel):
    items: List[GearCarryoverItem] = []


class GearEventOut(BaseModel):
    """Everything the gear section needs for one event in a single call."""
    event_id: int
    items: List[GearItemOut] = []
    pledged_count: int            # items someone is actually bringing
    open_request_count: int       # admin requests nobody has claimed yet


# ── Groceries ("courses") ───────────────────────────────────────────────────────

class GroceryItemCreate(BaseModel):
    category: Optional[str] = Field(None, max_length=60)
    name: str = Field(..., min_length=1, max_length=120)
    quantity: Optional[str] = Field(None, max_length=40)
    assigned_to: Optional[int] = None


class GroceryItemUpdate(BaseModel):
    category: Optional[str] = Field(None, max_length=60)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    quantity: Optional[str] = Field(None, max_length=40)
    assigned_to: Optional[int] = None
    is_bought: Optional[bool] = None


class GroceryItemOut(BaseModel):
    id: int
    event_id: int
    category: Optional[str] = None
    name: str
    quantity: Optional[str] = None
    assigned_to: Optional[int] = None
    assigned_username: Optional[str] = None      # populated from the assignee relationship
    assigned_avatar_url: Optional[str] = None
    is_bought: bool
    created_by: int
    created_at: datetime


class GroceryEventOut(BaseModel):
    """Everything the groceries section needs for one event in a single call."""
    event_id: int
    items: List[GroceryItemOut] = []
    bought_count: int
    total_count: int


class GroceryImportRow(BaseModel):
    category: Optional[str] = Field(None, max_length=60)
    name: str = Field(..., min_length=1, max_length=120)
    quantity: Optional[str] = Field(None, max_length=40)
    assigned_username: Optional[str] = Field(None, max_length=120)
    is_bought: bool = False


class GroceryImport(BaseModel):
    items: List[GroceryImportRow] = Field(..., max_length=500)


class GroceryImportResult(BaseModel):
    imported: int
    unmatched_usernames: List[str] = []

# ── Event checklist (private packing list) ─────────────────────────────────────

# The fixed item vocabulary — same rule as SETUP_FIELDS: these names are BOTH the
# EventChecklist column names and the i18n keys (`checklist.field.<name>`).
# Mirrored in frontend/src/types/index.ts as CHECKLIST_FIXED_FIELDS.
CHECKLIST_FIXED_FIELDS = (
    "computer", "screen", "screen_psu", "keyboard_mouse", "cables",
    "mousepad", "headset", "vanity", "backpack",
)

MAX_CHECKLIST_CUSTOM_FIELDS = 10


class ChecklistItems(BaseModel):
    """The 9 fixed pack-list items. All default unchecked."""
    model_config = ConfigDict(from_attributes=True)

    computer: bool = False
    screen: bool = False
    screen_psu: bool = False
    keyboard_mouse: bool = False
    cables: bool = False
    mousepad: bool = False
    headset: bool = False
    vanity: bool = False
    backpack: bool = False


class ChecklistFieldIn(BaseModel):
    label: str = Field(..., min_length=1, max_length=80)
    checked: bool = False


class ChecklistFieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: str
    checked: bool = False


class ChecklistUpdate(BaseModel):
    """The 9 fixed items and the whole custom-field list in one body — same
    whole-state-replace shape as SetupUpdate."""
    items: ChecklistItems = ChecklistItems()
    custom_fields: List[ChecklistFieldIn] = []


class ChecklistOut(BaseModel):
    """The caller's own checklist for one event. Never another user's — there is
    no endpoint that can return anyone else's row."""
    event_id: int
    items: ChecklistItems
    custom_fields: List[ChecklistFieldOut] = []
    started: bool = False
    progress_checked: int = 0
    progress_total: int = 0


class ChecklistSuggestion(BaseModel):
    """The caller's most recent checklist from a *different* event, offered as a
    one-click "copy my usual list" carryover suggestion."""
    source_event_id: int
    source_event_title: str
    items: ChecklistItems
    custom_fields: List[ChecklistFieldOut] = []
