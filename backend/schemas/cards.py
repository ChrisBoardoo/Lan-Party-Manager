from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Any, Dict, Literal, Optional, List
from datetime import datetime


# ── Cards & boosters (see cards.py) ───────────────────────────────────────────

class SouvenirDesign(BaseModel):
    """A Souvenir card's look, as the deck's editor composes it: a trading-card
    frame in the spirit of Magic: The Gathering (idea of CrossWax, 2026-10-30).
    Named values, #rrggbb text colours and short texts (emoji welcome) —
    nothing free-form ever reaches a style attribute. Unknown keys are
    refused, so a typo in the editor fails loudly instead of being dropped.
    Mirrored in the frontend's card types."""
    model_config = ConfigDict(extra="forbid")

    frame: Literal["white", "blue", "black", "red", "green", "gold", "artifact"] = "gold"
    foil: Literal["none", "holo", "gold", "rainbow"] = "none"
    filter: Literal["none", "vintage", "noir", "vivid", "warm", "cold"] = "none"
    zoom: float = Field(1.0, ge=1.0, le=3.0)  # the photo in its art box, with focus_x/focus_y
    type_line: Optional[str] = Field(None, max_length=60)  # default: "Souvenir — <LAN>"
    flavor: Optional[str] = Field(None, max_length=200)  # the italic text box
    stat: Optional[str] = Field(None, max_length=10)  # the corner box, "4/2" or "⚔️3/🛡️2"
    # Each text's colour (CrossWax, 2026-10-31); null = the frame's own ink.
    title_color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    type_color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    flavor_color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    stat_color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")

    @field_validator("title_color", "type_color", "flavor_color", "stat_color")
    @classmethod
    def _lowercase(cls, v: Optional[str]) -> Optional[str]:
        return v.lower() if v else v


class SouvenirTrophyOut(BaseModel):
    """The trophy a Souvenir card was made from, while its edition is revealed."""
    name: str
    emoji: Optional[str] = None
    winners: List[str] = []


class CardFaceOut(BaseModel):
    """What a card shows. `kind` "member": a member of one edition —
    `image_url` is null when they had no photo, or their account was deleted
    (`departed`). `kind` "souvenir": a card of the LAN's Souvenir deck — no
    member; `number` / `edition_size` are its place in the deck, `image_url`
    is null once it's withdrawn."""
    kind: str = "member"  # member | souvenir
    user_id: Optional[int] = None
    username: Optional[str] = None
    image_url: Optional[str] = None
    xp_level: Optional[int] = None
    event_id: int
    event_title: str
    year: Optional[int] = None
    number: Optional[int] = None  # rank in the edition, "07 / 09"
    edition_size: int = 0
    trophies: List[str] = []  # trophies this member won at this LAN
    departed: bool = False
    # Souvenirs only.
    caption: Optional[str] = None
    emoji: Optional[str] = None
    focus_x: Optional[float] = None  # where the portrait card centres the photo, 0 to 1
    focus_y: Optional[float] = None
    withdrawn: bool = False
    trophy: Optional[SouvenirTrophyOut] = None
    design: Optional[Dict[str, Any]] = None  # a SouvenirDesign as stored; null = the default look


class CardOut(BaseModel):
    id: int
    face_id: int  # with rarity, the card's type: identical duplicates share it
    rarity: str  # common | epic
    kind: str  # pulled | signature
    slot: int
    source_type: str  # attendance | trophy | xp_level | purchase | souvenir | daily | signature
    obtained_at: Optional[datetime] = None  # opened, or received by a trade
    acquired_at: Optional[datetime] = None  # set when it came by a trade
    acquired_from: Optional[str] = None  # who it was traded from (collection only)
    face: CardFaceOut


class BoosterOut(BaseModel):
    """A booster as shown before opening: never its content."""
    id: int
    source_type: str
    kind: str = "members"  # members | souvenirs
    event_id: int
    event_title: str
    size: int
    epic_rate: float
    granted_at: Optional[datetime] = None
    opened_at: Optional[datetime] = None


class DailyBoosterOut(BaseModel):
    """Today's daily booster (cards.daily_status): granted today, still to earn
    by doing something with the crew, or nothing left to collect."""
    status: Literal["earned", "waiting", "complete"]
    size: int


class RecycleStatusOut(BaseModel):
    """Recycling duplicates (cards.recycle_status): spendable XP per common
    duplicate, how many pay per calendar month, how many still pay this one."""
    xp_per_card: int
    per_month: int
    paid_left: int


class CardsMeOut(BaseModel):
    """The viewer's unopened boosters and what they can buy. `xp_balance` is
    null when XP is off (no purchase then); `daily` is null when the daily
    booster has nothing to draw from (no locked Souvenir deck, and no LAN with
    someone else in it)."""
    boosters: List[BoosterOut]
    xp_balance: Optional[int] = None
    booster_price: int
    purchases_per_week: int
    purchases_left: Optional[int] = None  # this rolling week; null when XP is off
    next_purchase_at: Optional[datetime] = None  # when the weekly limit is reached
    trades_pending: Optional[int] = None  # offers waiting for my answer; null when trading is off
    daily: Optional[DailyBoosterOut] = None
    recycle: Optional[RecycleStatusOut] = None  # null when recycling is off


class BoosterOpenOut(BaseModel):
    booster: BoosterOut
    cards: List[CardOut]  # slot order: an Epic is always last
    new_member_ids: List[int]  # members the owner had no card of before this booster
    new_face_ids: List[int] = []  # Souvenir cards the owner had no copy of before it


class CollectionMemberOut(BaseModel):
    user_id: int
    username: str
    image_url: Optional[str] = None
    departed: bool = False
    count: int
    epic_count: int
    cards: List[CardOut]


class CardTypeOut(BaseModel):
    """One card type (face, rarity) in a collection, for trading: the copies
    held, how many can be given (all but one, never the signature), whether
    one is listed in the market, and the ids an offer can use."""
    face_id: int
    rarity: str
    count: int
    tradable: int
    listed: bool
    card_ids: List[int] = []


class AlbumSlotOut(BaseModel):
    """One number of a Souvenir deck. Not held: the number alone (and whether
    it was withdrawn) — an album never gives the deck away."""
    number: Optional[int] = None
    withdrawn: bool = False
    count: int = 0
    epic_count: int = 0
    cards: List[CardOut] = []


class AlbumOut(BaseModel):
    """A member's album of one locked Souvenir deck."""
    deck_id: int
    event_id: int
    event_title: str
    year: Optional[int] = None
    size: int
    collected: int  # numbers held
    slots: List[AlbumSlotOut]


class CollectionOut(BaseModel):
    owner_id: int
    members: List[CollectionMemberOut]
    collected: int  # crew members (active, owner excluded) with at least one card
    crew_size: int
    total_cards: int  # Players and Souvenirs
    epic_cards: int
    types: List[CardTypeOut] = []
    decks: List[AlbumOut] = []


# ── Card trades (see card_trades.py) ─────────────────────────────────────────

class TradeMemberOut(BaseModel):
    id: int
    username: str
    avatar_url: Optional[str] = None


class TradeOut(BaseModel):
    """An offer. `give` is the proposer's side, `take` the recipient's."""
    id: int
    status: str  # pending | accepted | declined | cancelled | expired
    closed_reason: Optional[str] = None  # cancelled: proposer | unavailable
    note: Optional[str] = None
    created_at: Optional[datetime] = None
    decided_at: Optional[datetime] = None
    expires_at: datetime
    listing_id: Optional[int] = None
    proposer: TradeMemberOut
    recipient: TradeMemberOut
    give: List[CardOut]
    take: List[CardOut]


class TradesOut(BaseModel):
    received: List[TradeOut]  # pending, waiting for my answer
    sent: List[TradeOut]  # pending, waiting for theirs
    history: List[TradeOut]  # closed, newest first


class TradeCreate(BaseModel):
    recipient_id: int
    give: List[int] = Field(..., min_length=1, max_length=3)  # my card ids
    take: List[int] = Field(..., min_length=1, max_length=3)  # theirs
    listing_id: Optional[int] = None
    note: Optional[str] = Field(None, max_length=200)


class ListingCreate(BaseModel):
    face_id: int
    rarity: Literal["common", "epic"]
    note: Optional[str] = Field(None, max_length=200)


class ListingOut(BaseModel):
    """A duplicate up for trade. `card` is one of the author's copies, the one
    an offer asks for; `viewer_count` is how many of this type the viewer
    holds (0 = "I'm missing it")."""
    id: int
    owner: TradeMemberOut
    card: CardOut
    note: Optional[str] = None
    created_at: Optional[datetime] = None
    mine: bool
    viewer_count: int


class TradeSuggestionOut(BaseModel):
    """A trade that suits both sides: their duplicates I have no copy of, and
    mine they have no copy of (one card per type)."""
    member: TradeMemberOut
    they_give: List[CardOut]
    i_give: List[CardOut]


# ── Souvenir decks (see souvenirs.py) ─────────────────────────────────────────
# Caption and reason caps mirror cards_rules.SOUVENIR_CAPTION_MAX_CHARS and
# SOUVENIR_REASON_MAX_CHARS; an emote is capped like a trophy's.

class BoosterBuy(BaseModel):
    """Optional body of POST /cards/boosters/buy: no deck = a Players booster
    of the latest LAN."""
    deck_id: Optional[int] = None


FrameKey = Literal[
    "holo", "orange_holo", "cyan_holo", "green_holo", "red_holo",
    "gold", "nova_2027", "rainbow", "damascus", "chroma_tron",
]
# cosmetics.NAME_COLORS (and frontend/src/lib/nameColors.ts).
NameColorKey = Literal["gold", "coral", "rose", "lilac", "sky", "cyan", "mint", "lime"]


class CosmeticFrameOut(BaseModel):
    key: FrameKey
    price: int
    owned: bool


class CosmeticsShopOut(BaseModel):
    """GET /cosmetics/me (cosmetics.shop): spendable balance (null when XP is
    off), the frames, and what the member wears (null: nothing)."""
    balance: Optional[int] = None
    frames: List[CosmeticFrameOut]
    frame: Optional[FrameKey] = None
    name_color: Optional[NameColorKey] = None


class CosmeticsWearIn(BaseModel):
    """PUT /cosmetics/wear: a frame among those owned and a name colour (with
    any frame owned), or null for none."""
    frame: Optional[FrameKey] = None
    name_color: Optional[NameColorKey] = None


class CosmeticStyleOut(BaseModel):
    frame: Optional[FrameKey] = None
    name_color: Optional[NameColorKey] = None


class RecycleIn(BaseModel):
    """POST /cards/recycle: `count` copies of one common type (`face_id`), or
    every common duplicate when `face_id` is null. One copy of each type always
    stays."""
    face_id: Optional[int] = None
    count: int = Field(1, ge=1, le=50)


class RecycleOut(BaseModel):
    recycled: int
    xp: int  # spendable XP it brought (0 once this month's paid ones are used)
    me: CardsMeOut


class SouvenirDeckSummaryOut(BaseModel):
    """A locked deck, for the purchase picker."""
    id: int
    event_id: int
    event_title: str
    year: Optional[int] = None
    size: int
    locked_at: Optional[datetime] = None


class SouvenirCardIn(BaseModel):
    """A card from a photo of the LAN, a revealed trophy, or both. Caption and
    emote are prefilled from the trophy (or the photo's caption) when left out."""
    media_id: Optional[int] = None
    event_trophy_id: Optional[int] = None
    caption: Optional[str] = Field(None, max_length=120)
    emoji: Optional[str] = Field(None, max_length=16)
    focus_x: Optional[float] = Field(None, ge=0, le=1)
    focus_y: Optional[float] = Field(None, ge=0, le=1)
    design: Optional[SouvenirDesign] = None


class SouvenirPhotosIn(BaseModel):
    media_ids: List[int] = Field(..., min_length=1, max_length=64)


class SouvenirCardUpdate(BaseModel):
    """Caption, emote, framing and design: always (the look, never the list).
    Position and photo: draft only. `media_id: null` takes a trophy's card back
    to its winner's avatar; `design` replaces the whole design, null resets it."""
    caption: Optional[str] = Field(None, max_length=120)
    emoji: Optional[str] = Field(None, max_length=16)
    focus_x: Optional[float] = Field(None, ge=0, le=1)
    focus_y: Optional[float] = Field(None, ge=0, le=1)
    position: Optional[int] = Field(None, ge=1)
    media_id: Optional[int] = None
    design: Optional[SouvenirDesign] = None


class SouvenirEditorCardOut(CardFaceOut):
    """A card as the deck's editor shows it: what a member will see, plus its
    sources and a preview (the photo or the winner's avatar, before the lock
    copies it)."""
    face_id: int
    media_id: Optional[int] = None
    event_trophy_id: Optional[int] = None
    preview_url: Optional[str] = None
    thumbnail_url: Optional[str] = None  # the grid's light image (a draft photo's gallery thumbnail)


class SouvenirRequestOut(BaseModel):
    """A member's pending request to withdraw a card."""
    id: int
    face_id: int
    event_id: int
    number: Optional[int] = None
    caption: Optional[str] = None
    requester: TradeMemberOut
    reason: Optional[str] = None
    created_at: Optional[datetime] = None


class SouvenirDeckOut(BaseModel):
    """A deck in its editor (admins only, draft or locked)."""
    id: int
    event_id: int
    event_title: str
    status: str  # draft | locked
    locked_at: Optional[datetime] = None
    min_cards: int
    max_cards: int
    cards: List[SouvenirEditorCardOut]
    requests: List[SouvenirRequestOut] = []


class SouvenirPhotoOut(BaseModel):
    media_id: int
    url: str
    thumbnail_url: Optional[str] = None
    caption: Optional[str] = None
    uploader: Optional[str] = None
    reactions: int
    in_deck: bool


class SouvenirTrophySuggestionOut(BaseModel):
    event_trophy_id: int
    name: str
    emoji: Optional[str] = None
    winners: List[TradeMemberOut] = []
    in_deck: bool


class SouvenirSuggestionsOut(BaseModel):
    """What a card can be made from: the LAN's photos (most reacted first) and
    its revealed trophies."""
    photos: List[SouvenirPhotoOut]
    trophies: List[SouvenirTrophySuggestionOut]


class WithdrawalRequestIn(BaseModel):
    reason: Optional[str] = Field(None, max_length=300)
