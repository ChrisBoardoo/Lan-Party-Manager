"""Cards & boosters — the one place to tune the rules (see cards.py).

Decided by CrossWax on 2026-10-17 (md/2.features/card_features_2026-brainstorming.md).
"""

# Cards per booster, by the size of the pool it's drawn from: the attendees of
# the booster's LAN, the owner excluded. (largest pool, cards) — the first band
# the pool fits in wins. A booster never holds the same member twice, so its
# size is also capped at the pool.
BOOSTER_SIZE_BANDS = (
    (1, 1),
    (10, 2),
    (19, 3),
    (29, 4),
    (49, 5),
    (99, 8),
)
BOOSTER_SIZE_MAX = 10  # pool of 100 and more

# Chance that a booster's last card is Epic, by where the booster came from.
# At most one Epic per booster, always the last slot. Raised on 2026-10-19: a
# small crew with two LANs a year saw almost none at 1–3 %; the aim is about
# one Epic per LAN, opened together on site — hence attendance above purchase,
# which drives the volume between LANs. A booster keeps the rate it was drawn
# with.
EPIC_RATES = {
    "attendance": 0.08,  # one booster per attendee, from the LAN's first day
    "xp_level": 0.06,    # one per XP level reached
    "trophy": 0.10,      # one per trophy won, from its reveal
    "purchase": 0.05,    # bought with spendable XP (Players or Souvenirs)
    "souvenir": 0.08,    # one per attendee when a Souvenir deck is locked
    "daily": 0.03,       # one a day for doing something with the crew: an Epic stays an event
}

# A booster bought with XP. Spending never lowers the member's level: the level
# follows the XP earned, purchases come out of a separate balance
# (earned - spent).
BOOSTER_PRICE_XP = 100

# At most this many boosters bought per rolling week: a member who'd farm XP
# anyway gets two boosters a week out of it, not a stack.
PURCHASES_PER_WEEK = 2
PURCHASE_WINDOW_DAYS = 7

# Recycling a duplicate (cards.recycle, `cards_recycling_enabled`), decided by
# CrossWax on 2026-11-25 (md/2.features/retention_quotidienne.md §14.3): a
# common copy beyond the first one goes, for this much *spendable* XP — the
# level never moves, it follows the XP earned. Half a trade (xp.TRADE_XP): a
# duplicate is worth more traded than recycled. The first RECYCLE_PAID_PER_MONTH
# of each calendar month pay; after that a member can still tidy up, for no XP
# (the daily booster alone hands out several hundred duplicates a year). Epics
# never: a duplicate Epic is what a trade is for.
RECYCLE_XP = 25
RECYCLE_PAID_PER_MONTH = 10


# Trades (card_trades.py), decided by CrossWax on 2026-10-19
# (md/2.features/cards/cards_v2_quetes_presence_echanges.md, lot C).
# Cards on each side of an offer: at least one (no gifts), at most this many —
# enough for "two commons for one Epic".
TRADE_MAX_CARDS_PER_SIDE = 3
# An offer nobody answered lapses after this many days (computed on read).
TRADE_EXPIRY_DAYS = 7
# Pending offers one member may have sent at once, and open listings they may
# have in the market.
TRADE_PENDING_MAX = 10
LISTINGS_OPEN_MAX = 20
# Free text on an offer or a listing.
TRADE_NOTE_MAX_CHARS = 200


# Souvenir decks (souvenirs.py), decided by CrossWax on 2026-10-28
# (md/2.features/cards/cards_souvenirs.md §6). A deck is composed by an admin
# from a LAN's photos and revealed trophies, then locked for good. Raising the
# cap later doesn't touch the decks already locked.
SOUVENIR_DECK_MIN = 24
SOUVENIR_DECK_MAX = 64
# Fixed, whatever the deck's size: BOOSTER_SIZE_BANDS were made for a pool of
# members, and applied to a deck they gave 8 cards from 49 on — a bigger deck
# would then complete faster than a smaller one (§6.6).
SOUVENIR_BOOSTER_SIZE = 5
# The daily booster (cards.ensure_grants), decided by CrossWax on 2026-11-16
# (md/2.features/retention_quotidienne.md §9): the first thing a member does
# with the crew on a local day — a chat message xp.py would count, a reaction
# on a photo or a message, a planning vote, an accepted card trade — earns a
# booster of this many cards. The same list for every crew: a feature that's
# off simply has no rows. Since 2026-11-25 (§15) it's drawn, per member, from a
# locked Souvenir deck or the latest LAN's Players, weighted by the cards
# missing (commons first, then Epics): Players only when no deck is locked;
# nothing left in either, no booster. The Epic rate stays EPIC_RATES["daily"].
DAILY_BOOSTER_SIZE = 2
# How far back a visit looks for days not paid yet: an action older than this,
# with no visit to the Hub or the collection since, earns nothing. It also
# bounds what each visit reads.
DAILY_CATCH_UP_DAYS = 7

# A card's caption: room for a trophy's name and its co-winners.
SOUVENIR_CAPTION_MAX_CHARS = 120
# The free-text reason a member gives when asking for a card's withdrawal.
SOUVENIR_REASON_MAX_CHARS = 300


def booster_size(pool: int) -> int:
    """Cards in a booster drawn from `pool` members (0 = no booster)."""
    if pool <= 0:
        return 0
    for largest, size in BOOSTER_SIZE_BANDS:
        if pool <= largest:
            return min(size, pool)
    return min(BOOSTER_SIZE_MAX, pool)
