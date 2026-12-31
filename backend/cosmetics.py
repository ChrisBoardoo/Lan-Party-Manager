"""Cosmetics bought with spendable XP — avatar frames (since 1.6.0).

Decided by CrossWax on 2026-11-25 (md/2.features/xp_usages.md §5). XP buys
expression, never an advantage, a right or money (§2 of that file):
- three frames, the foils of the Souvenir cards: holo, gold, rainbow
  (FRAMES, the price of each);
- owning a frame also unlocks a colour for the member's name, picked from
  NAME_COLORS; the two are worn or not, each on its own (`users.avatar_frame`,
  `users.name_effect`). Until 1.6.0-rc3 a frame unlocked its own gradient on
  the name; CrossWax found it read badly on thin letters and chose a plain
  colour from a palette on 2026-11-27 — a free pick would let a name all but
  vanish on the dark background. The column keeps its name (no migration):
  it now holds a colour key, and the three old effects read as the nearest
  colour (LEGACY_NAME_EFFECTS) until the member picks one;
- bought once, kept for good; paid from the spendable balance
  (cards.xp_balance counts these in xp_spent), so the level never moves;
- `avatar_frames_enabled`, off by default, needs XP. Switched off, nothing
  shows and nothing is lost: what was bought comes back with it.

A purchase spends XP: like a booster, it's checked and written under the write
lock (card_trades.lock), and the unique (user_id, item) makes a double click
buy once.
"""
from typing import Dict, Optional, Set

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from models import User, UserCosmetic
from router_settings import is_feature_enabled

# The price of each frame, in spendable XP (Row 1: Holo collection 200-220 XP;
# Row 2: Prestige & Signature editions 250-500 XP — 2x5 grid on desktop).
FRAMES = {
    "holo": 200,
    "orange_holo": 220,
    "cyan_holo": 220,
    "green_holo": 220,
    "red_holo": 220,
    "gold": 250,
    "nova_2027": 270,
    "rainbow": 300,
    "damascus": 400,
    "chroma_tron": 500,
}
_PREFIX = "frame_"
# The name colours a frame owner picks from. Only the keys live here; the
# shades are the front's (frontend/src/lib/nameColors.ts, each checked readable
# on the app's darkest surfaces). Both lists must say the same keys.
NAME_COLORS = ("gold", "coral", "rose", "lilac", "sky", "cyan", "mint", "lime")
# What the gradient effects of rc1–rc3 read as (CrossWax, 2026-11-27: nobody
# loses what they wore).
LEGACY_NAME_EFFECTS = {"holo": "lilac", "gold": "gold", "rainbow": "coral"}


def name_color(stored: Optional[str]) -> Optional[str]:
    """The colour a stored `users.name_effect` stands for, or None."""
    value = LEGACY_NAME_EFFECTS.get(stored, stored)
    return value if value in NAME_COLORS else None


def owned_frames(db: Session, user_id: int) -> Set[str]:
    return {
        item[len(_PREFIX):] for (item,) in db.query(UserCosmetic.item).filter(UserCosmetic.user_id == user_id).all()
        if item.startswith(_PREFIX) and item[len(_PREFIX):] in FRAMES
    }


def xp_spent(db: Session, user_id: int) -> int:
    """What the member's cosmetics took from the balance (cards.xp_spent)."""
    return db.query(func.coalesce(func.sum(UserCosmetic.cost_xp), 0)).filter(UserCosmetic.user_id == user_id).scalar()


def _require_on(db: Session) -> None:
    if not is_feature_enabled(db, "avatar_frames"):
        raise HTTPException(400, "Avatar frames are not enabled")


def shop(db: Session, user: User, ledger=None) -> dict:
    """The member's side: balance, the three frames (owned or not), and what
    they wear. What they wear only counts if they own it: a frame, or any
    frame for the name colour."""
    import cards  # cards imports this module (xp_spent)

    owned = owned_frames(db, user.id)
    return {
        "balance": cards.xp_balance(db, user, ledger),
        "frames": [{"key": key, "price": price, "owned": key in owned} for key, price in FRAMES.items()],
        "frame": user.avatar_frame if user.avatar_frame in owned else None,
        "name_color": name_color(user.name_effect) if owned else None,
    }


def buy(db: Session, user: User, frame: str, ledger=None) -> None:
    """Buy a frame and wear it straight away (the name effect stays as it was:
    the member turns it on). The caller has taken the write lock and commits.
    400 for an unknown frame or a balance too low, 409 when it's already theirs."""
    import cards

    _require_on(db)
    if frame not in FRAMES:
        raise HTTPException(400, "Unknown frame")
    if frame in owned_frames(db, user.id):
        raise HTTPException(409, "This frame is already yours")
    balance = cards.xp_balance(db, user, ledger)
    if balance is None or balance < FRAMES[frame]:
        raise HTTPException(400, "Not enough XP")
    # Under the write lock, a second click reads the first one's row above and
    # gets the 409; the unique constraint is the backstop.
    db.add(UserCosmetic(user_id=user.id, item=_PREFIX + frame, cost_xp=FRAMES[frame]))
    db.flush()
    user.avatar_frame = frame


def wear(db: Session, user: User, frame: Optional[str], color: Optional[str]) -> None:
    """Wear a frame among those owned and a name colour, or none (null). A
    colour needs a frame owned, any of them. The caller commits."""
    _require_on(db)
    owned = owned_frames(db, user.id)
    if frame is not None and frame not in owned:
        raise HTTPException(400, "You don't own this frame")
    if color is not None:
        if color not in NAME_COLORS:
            raise HTTPException(400, "Unknown name colour")
        if not owned:
            raise HTTPException(400, "A name colour comes with a frame")
    user.avatar_frame = frame
    user.name_effect = color


def crew_styles(db: Session) -> Dict[int, dict]:
    """What every active member wears, for the screens that draw avatars and
    names (frontend CosmeticsContext, the kiosk): only members wearing
    something, only what they own. Empty while the feature is off."""
    if not is_feature_enabled(db, "avatar_frames"):
        return {}
    wearing = (
        db.query(User.id, User.avatar_frame, User.name_effect)
        .filter(
            User.is_active == True,  # noqa: E712
            User.deleted_at.is_(None),
            (User.avatar_frame.isnot(None)) | (User.name_effect.isnot(None)),
        )
        .all()
    )
    if not wearing:
        return {}
    owned: Dict[int, Set[str]] = {}
    for user_id, item in (
        db.query(UserCosmetic.user_id, UserCosmetic.item)
        .filter(UserCosmetic.user_id.in_([w[0] for w in wearing]))
        .all()
    ):
        owned.setdefault(user_id, set()).add(item[len(_PREFIX):])
    out: Dict[int, dict] = {}
    for user_id, frame, effect in wearing:
        mine = owned.get(user_id, set()) & FRAMES.keys()
        style = {
            "frame": frame if frame in mine else None,
            "name_color": name_color(effect) if mine else None,
        }
        if style["frame"] or style["name_color"]:
            out[user_id] = style
    return out
