"""Trophies — /api/trophies

Crew-defined honours, awarded per event and kept forever on the winners'
profiles. Two levels, managed in two places:

- The **cabinet** (`/`): trophy definitions — name, emoji or image,
  description — owned by the instance and reusable from one LAN to the next.
  Admin-only, managed from Settings.
- **Editions** (`/events/{event_id}`, `/editions/{id}`): a trophy put in play at
  one event, either voted by the attendees or picked directly by an admin.
  Managed from the event page, since that's where the admin is on the day.

Lifecycle of an edition (every transition is enforced here, not in the UI):

    draft ──(vote mode)──> voting ──> closed ──> revealed
      └──────────(direct mode: winner picked)────────^

Trophy night (`/events/{event_id}/open-votes`, `/close-votes`, `/nudge`) runs
the same transitions on every edition of an event at once, and notifies the
attendees; `/ballot` feeds the members' vote modal.

Voting is secret: no response ever pairs a voter with a nominee, not even for an
admin. A member sees their own ballot (`my_vote`) and the turnout; an admin sees
the totals once the vote is closed. Winners stay hidden from members until the
reveal — which is what drives the kiosk's ceremony.

Why this isn't badges.py: badges are facts derivable from other data, so they
are recomputed on read. A vote isn't derivable from anything, so it's stored.
"""
from collections import Counter

import achievements
from datetime import datetime
from typing import Iterable, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from activity import add_activity, add_audit, clip
from cards import revoke_trophy_boosters
from auth import require_admin
from database import get_db
from models import (
    ActivityLog, CardFace, EventRSVP, EventTrophy, EventTrophyWinner, LanEvent, Trophy, TrophyVote, User,
)
from router_settings import get_setting, require_feature
from schemas import (
    TrophyBallotOut, TrophyBrief, TrophyBulkOut, TrophyCreate, TrophyEditionCreate, TrophyEditionOut,
    TrophyEditionUpdate, TrophyLastAward, TrophyNominee, TrophyOpenVotesIn, TrophyOut, TrophyRevealIn,
    TrophyTallyLine, TrophyUpdate, TrophyVoteIn, TrophyWinnerOut, TrophyWinnersIn, UserTrophyOut,
)
from uploads import remove_upload, save_image_upload

router = APIRouter()

# (from, to) → the mode that transition requires (None = either). Revealing
# isn't here: it has its own endpoint, because it has side effects.
_TRANSITIONS = {
    ("draft", "voting"): "vote",
    ("voting", "draft"): None,     # pause the vote; ballots are kept
    ("voting", "closed"): None,    # count the ballots, propose the winners
    ("closed", "voting"): None,    # reopen; proposed winners are dropped
    ("revealed", "closed"): "vote",   # un-reveal, to fix a mistake
    ("revealed", "draft"): "direct",
}


# ── Helpers ───────────────────────────────────────────────────────────────────

def _attendee_ids(db: Session, event_id: int) -> set[int]:
    """Active members with an "in" RSVP — who may vote, and be nominated."""
    rows = (
        db.query(EventRSVP.user_id)
        .join(User, User.id == EventRSVP.user_id)
        .filter(EventRSVP.event_id == event_id, EventRSVP.status == "in", User.is_active == True)  # noqa: E712
        .all()
    )
    return {r[0] for r in rows}


def _brief(t: Trophy) -> TrophyBrief:
    return TrophyBrief(id=t.id, name=t.name, emoji=t.emoji, image_url=t.image_url, description=t.description)


def _trophy_or_404(db: Session, trophy_id: int) -> Trophy:
    t = db.query(Trophy).filter(Trophy.id == trophy_id).first()
    if not t:
        raise HTTPException(404, "Trophy not found")
    return t


def _edition_or_404(db: Session, edition_id: int) -> EventTrophy:
    e = (
        db.query(EventTrophy)
        .options(
            selectinload(EventTrophy.trophy),
            selectinload(EventTrophy.winners).selectinload(EventTrophyWinner.user),
            selectinload(EventTrophy.votes),
        )
        .filter(EventTrophy.id == edition_id)
        .first()
    )
    if not e:
        raise HTTPException(404, "Edition not found")
    return e


def _tally(e: EventTrophy) -> list[tuple[int, int]]:
    """(nominee_id, votes), most voted first."""
    counts = Counter(v.nominee_id for v in e.votes)
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))


def _propose_winners(db: Session, e: EventTrophy) -> None:
    """Closing a vote: most votes wins, a tie makes co-winners (same rule as
    badges.py), no ballot makes nobody."""
    e.winners.clear()
    db.flush()
    counts = _tally(e)
    if counts:
        top = counts[0][1]
        for uid, n in counts:
            if n == top:
                e.winners.append(EventTrophyWinner(user_id=uid, vote_count=n))


def _sorted_winners(e: EventTrophy) -> list[EventTrophyWinner]:
    return sorted(e.winners, key=lambda w: (-(w.vote_count or 0), (w.user.username if w.user else "").lower()))


def _edition_out(db: Session, e: EventTrophy, viewer: User, eligible: set[int]) -> TrophyEditionOut:
    is_admin = viewer.role == "admin"
    winners: list[TrophyWinnerOut] = []
    if is_admin or e.status == "revealed":
        winners = [
            TrophyWinnerOut(
                user_id=w.user_id,
                username=w.user.username if w.user else "?",
                avatar_url=w.user.avatar_url if w.user else None,
                citation=w.citation,
                # Vote totals are for the organizers; the room just gets the winner.
                vote_count=w.vote_count if is_admin else None,
            )
            for w in _sorted_winners(e)
        ]
    tally = None
    if is_admin and e.mode == "vote" and e.status in ("closed", "revealed"):
        counts = _tally(e)
        users = {u.id: u for u in db.query(User).filter(User.id.in_([uid for uid, _ in counts])).all()} if counts else {}
        tally = [
            TrophyTallyLine(user_id=uid, username=users[uid].username, avatar_url=users[uid].avatar_url, votes=n)
            for uid, n in counts if uid in users
        ]
    return TrophyEditionOut(
        id=e.id,
        event_id=e.event_id,
        trophy=_brief(e.trophy),
        mode=e.mode,
        status=e.status,
        revealed_at=e.revealed_at,
        winners=winners,
        voters_count=len(e.votes),
        eligible_count=len(eligible),
        my_vote=next((v.nominee_id for v in e.votes if v.voter_id == viewer.id), None),
        tally=tally,
    )


def revealed_editions(db: Session, event_id: int) -> list[EventTrophy]:
    """An event's revealed editions, in reveal order — for the recap and kiosk."""
    return (
        db.query(EventTrophy)
        .options(
            selectinload(EventTrophy.trophy),
            selectinload(EventTrophy.winners).selectinload(EventTrophyWinner.user),
        )
        .filter(EventTrophy.event_id == event_id, EventTrophy.status == "revealed")
        .order_by(EventTrophy.revealed_at, EventTrophy.id)
        .all()
    )


def vote_turnout(db: Session, event_id: int) -> Optional[tuple[int, int, list[tuple[EventTrophy, int]]]]:
    """An event's open votes as counts only, for the kiosk: (attendees, how
    many have voted on every open trophy, [(edition, ballots)]). None when no
    vote is open. Counts, never names — the room sees how far the vote has
    got, not who is dragging their feet."""
    voting = _event_editions(db, event_id, "voting")
    if not voting:
        return None
    eligible = _attendee_ids(db, event_id)
    voters = [{v.voter_id for v in e.votes} & eligible for e in voting]
    done = sum(1 for uid in eligible if all(uid in vs for vs in voters))
    return len(eligible), done, [(e, len(vs)) for e, vs in zip(voting, voters)]


def _trophy_label(t: Trophy) -> str:
    return f"{t.emoji or '🏆'} {t.name}"


# ── Audit ─────────────────────────────────────────────────────────────────────
# A revealed trophy pays XP and a booster: who won it, and who changed that, is
# an admin lever on the economy (D-5 of the 2026-10-20 review). The reveal, the
# un-reveal, the winners rewritten and a deleted edition each leave a line.

def _audit_label(e: EventTrophy) -> str:
    event = e.event.title if e.event else f"event {e.event_id}"
    return f"{_trophy_label(e.trophy)} @ {event} (edition {e.id})"


def _names(usernames: Iterable[str]) -> str:
    return ", ".join(usernames) or "nobody"


def _winner_names(e: EventTrophy) -> str:
    return _names(w.user.username if w.user else f"user {w.user_id}" for w in _sorted_winners(e))


def _revoked(n: int) -> str:
    return f", {n} unopened booster{'s' if n > 1 else ''} taken back" if n else ""


# ── Cabinet (admin) ───────────────────────────────────────────────────────────

def _cabinet_out(db: Session, trophies: Iterable[Trophy]) -> list[TrophyOut]:
    out = []
    for t in trophies:
        revealed = [e for e in t.editions if e.status == "revealed"]
        awarded = sum(len(e.winners) for e in revealed)
        last = None
        if revealed:
            latest = max(revealed, key=lambda e: (e.revealed_at or datetime.min, e.id))
            if latest.winners:
                names = ", ".join(w.user.username for w in _sorted_winners(latest) if w.user)
                last = TrophyLastAward(username=names, event_title=latest.event.title if latest.event else "")
        out.append(TrophyOut(
            **_brief(t).model_dump(), sort_order=t.sort_order or 0, archived_at=t.archived_at,
            awarded_count=awarded, last_award=last,
        ))
    return out


def _cabinet_query(db: Session):
    return db.query(Trophy).options(
        selectinload(Trophy.editions).selectinload(EventTrophy.winners).selectinload(EventTrophyWinner.user),
        selectinload(Trophy.editions).selectinload(EventTrophy.event),
    )


@router.get("/", response_model=list[TrophyOut])
def list_trophies(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """The whole cabinet, archived last."""
    trophies = _cabinet_query(db).all()
    trophies.sort(key=lambda t: (t.archived_at is not None, t.sort_order or 0, t.name.lower()))
    return _cabinet_out(db, trophies)


@router.post("/", response_model=TrophyOut, status_code=201)
def create_trophy(data: TrophyCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    t = Trophy(
        name=data.name.strip(),
        emoji=(data.emoji or "").strip() or None,
        description=(data.description or "").strip() or None,
        sort_order=data.sort_order or 0,
        created_by=admin.id,
    )
    db.add(t)
    db.commit()
    return _cabinet_out(db, [_cabinet_query(db).filter(Trophy.id == t.id).one()])[0]


@router.put("/{trophy_id}", response_model=TrophyOut)
def update_trophy(
    trophy_id: int, data: TrophyUpdate, db: Session = Depends(get_db), _: User = Depends(require_admin)
):
    t = _trophy_or_404(db, trophy_id)
    fields = data.model_dump(exclude_unset=True)
    if "name" in fields and fields["name"]:
        t.name = fields["name"].strip()
    if "emoji" in fields:
        t.emoji = (fields["emoji"] or "").strip() or None
    if "description" in fields:
        t.description = (fields["description"] or "").strip() or None
    if fields.get("sort_order") is not None:
        t.sort_order = fields["sort_order"]
    if fields.get("archived") is not None:
        t.archived_at = (t.archived_at or datetime.utcnow()) if fields["archived"] else None
    db.commit()
    return _cabinet_out(db, [_cabinet_query(db).filter(Trophy.id == t.id).one()])[0]


@router.delete("/{trophy_id}")
def delete_trophy(trophy_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Only a trophy nobody has won yet can be deleted — history is archived,
    never erased."""
    t = _trophy_or_404(db, trophy_id)
    if any(e.status == "revealed" and e.winners for e in t.editions):
        raise HTTPException(409, "This trophy has been awarded — archive it instead")
    _refuse_if_on_a_card(db, [e.id for e in t.editions])
    remove_upload(t.image_url, "trophies")
    db.delete(t)
    db.commit()
    return {"ok": True}


@router.post("/{trophy_id}/image", response_model=TrophyOut)
async def upload_trophy_image(
    trophy_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    t = _trophy_or_404(db, trophy_id)
    t.image_url = await save_image_upload(
        file, subdir="trophies", prefix=f"trophy_{trophy_id}", box=(512, 512), quality=85, replaces=t.image_url,
    )
    db.commit()
    return _cabinet_out(db, [_cabinet_query(db).filter(Trophy.id == t.id).one()])[0]


@router.delete("/{trophy_id}/image", response_model=TrophyOut)
def delete_trophy_image(trophy_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    t = _trophy_or_404(db, trophy_id)
    remove_upload(t.image_url, "trophies")
    t.image_url = None
    db.commit()
    return _cabinet_out(db, [_cabinet_query(db).filter(Trophy.id == t.id).one()])[0]


# ── Editions ──────────────────────────────────────────────────────────────────

def _event_editions(db: Session, event_id: int, status: Optional[str] = None) -> list[EventTrophy]:
    q = (
        db.query(EventTrophy)
        .options(
            selectinload(EventTrophy.trophy),
            selectinload(EventTrophy.winners).selectinload(EventTrophyWinner.user),
            selectinload(EventTrophy.votes),
        )
        .filter(EventTrophy.event_id == event_id)
    )
    if status:
        q = q.filter(EventTrophy.status == status)
    return sorted(q.all(), key=lambda e: (e.sort_order or 0, e.id))


@router.get("/events/{event_id}", response_model=list[TrophyEditionOut])
def list_editions(event_id: int, db: Session = Depends(get_db), viewer: User = Depends(require_feature("trophies"))):
    """An event's trophies as the viewer may see them: drafts are admin-only."""
    editions = _event_editions(db, event_id)
    if viewer.role != "admin":
        editions = [e for e in editions if e.status != "draft"]
    eligible = _attendee_ids(db, event_id)
    return [_edition_out(db, e, viewer, eligible) for e in editions]


@router.post("/events/{event_id}", response_model=TrophyEditionOut, status_code=201)
def add_edition(
    event_id: int, data: TrophyEditionCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    if not db.query(LanEvent).filter(LanEvent.id == event_id).first():
        raise HTTPException(404, "Event not found")
    trophy = _trophy_or_404(db, data.trophy_id)
    if trophy.archived_at is not None:
        raise HTTPException(400, "This trophy is archived")
    if db.query(EventTrophy).filter(EventTrophy.event_id == event_id, EventTrophy.trophy_id == trophy.id).first():
        raise HTTPException(409, "This trophy is already in play at this event")
    count = db.query(EventTrophy).filter(EventTrophy.event_id == event_id).count()
    e = EventTrophy(event_id=event_id, trophy_id=trophy.id, mode=data.mode, status="draft", sort_order=count)
    db.add(e)
    db.commit()
    return _edition_out(db, _edition_or_404(db, e.id), admin, _attendee_ids(db, event_id))


@router.patch("/editions/{edition_id}", response_model=TrophyEditionOut)
def update_edition(
    edition_id: int, data: TrophyEditionUpdate, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    e = _edition_or_404(db, edition_id)
    fields = data.model_dump(exclude_unset=True)

    if fields.get("mode") and fields["mode"] != e.mode:
        if e.status != "draft":
            raise HTTPException(400, "The mode can only change while the trophy is a draft")
        e.mode = fields["mode"]
        e.winners.clear()  # a direct pick doesn't carry over into a vote, nor back

    target = fields.get("status")
    if target and target != e.status:
        required = _TRANSITIONS.get((e.status, target), "missing")
        if required == "missing" or (required is not None and required != e.mode):
            raise HTTPException(400, f"Can't go from {e.status} to {target}")
        if target == "closed" and e.status == "voting":
            _propose_winners(db, e)
        elif target == "voting" and e.status == "closed":
            e.winners.clear()
        if e.status == "revealed":
            e.revealed_at = None
            revoked = revoke_trophy_boosters(db, e.id)  # the unopened ones; see cards.py
            add_audit(db, admin.id, "trophy_unrevealed", clip(
                f"{_audit_label(e)}: {_winner_names(e)}, back to {target}{_revoked(revoked)}"
            ))
        e.status = target

    if fields.get("sort_order") is not None:
        e.sort_order = fields["sort_order"]
    db.commit()
    return _edition_out(db, _edition_or_404(db, e.id), admin, _attendee_ids(db, e.event_id))


@router.delete("/editions/{edition_id}")
def delete_edition(edition_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """A revealed edition stays: its winners earned XP and a place in their
    showcase. Taking it back is a separate, audited step (undo the reveal), as
    for its winners and for a whole trophy."""
    e = _edition_or_404(db, edition_id)
    if e.status == "revealed" and e.winners:
        raise HTTPException(409, "This trophy has been revealed: undo the reveal first")
    _refuse_if_on_a_card(db, [e.id])
    revoked = revoke_trophy_boosters(db, e.id)
    add_audit(db, admin.id, "trophy_edition_deleted", clip(
        f"{_audit_label(e)}, {e.status}: {_winner_names(e)}{_revoked(revoked)}"
    ))
    db.delete(e)
    db.commit()
    return {"ok": True}


def _refuse_if_on_a_card(db: Session, edition_ids: list[int]) -> None:
    """A Souvenir card can show a trophy (card_faces.event_trophy_id). Foreign
    keys are enforced since 1.6.0: the card has to leave its deck first, which
    the admin decides, rather than losing its trophy here."""
    if edition_ids and db.query(CardFace.id).filter(CardFace.event_trophy_id.in_(edition_ids)).first():
        raise HTTPException(409, "A Souvenir card shows this trophy: remove the card from its deck first")


@router.put("/editions/{edition_id}/winners", response_model=TrophyEditionOut)
def set_winners(
    edition_id: int, data: TrophyWinnersIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    """Pick (direct mode) or adjust (after a vote: tie-break, citation) the
    winners. Not while a vote is running — that would pre-empt it."""
    e = _edition_or_404(db, edition_id)
    if e.status == "voting":
        raise HTTPException(400, "Close the vote first")
    ids = list(dict.fromkeys(w.user_id for w in data.winners))
    found = {u.id: u.username for u in db.query(User).filter(User.id.in_(ids)).all()} if ids else {}
    if set(ids) - set(found):
        raise HTTPException(404, "User not found")
    if e.status == "revealed" and not ids:
        raise HTTPException(400, "A revealed trophy needs a winner — un-reveal it first")

    votes = dict(_tally(e)) if e.mode == "vote" else {}
    citations = {w.user_id: (w.citation or "").strip() or None for w in data.winners}
    before = _winner_names(e)
    e.winners.clear()
    db.flush()
    for uid in ids:
        e.winners.append(EventTrophyWinner(user_id=uid, citation=citations[uid], vote_count=votes.get(uid)))
    revoked = 0
    if e.status == "revealed":
        # A winner removed after the reveal loses the trophy's unopened booster;
        # a new one gets theirs on their next visit (cards.ensure_grants).
        revoked = revoke_trophy_boosters(db, e.id, keep_owner_ids=ids)
    add_audit(db, admin.id, "trophy_winners_set", clip(
        f"{_audit_label(e)}, {e.status}: {before} → {_names(found[uid] for uid in ids)}{_revoked(revoked)}"
    ))
    db.commit()
    return _edition_out(db, _edition_or_404(db, e.id), admin, _attendee_ids(db, e.event_id))


@router.post("/editions/{edition_id}/vote", response_model=TrophyEditionOut)
def vote(
    edition_id: int, data: TrophyVoteIn, db: Session = Depends(get_db), voter: User = Depends(require_feature("trophies"))
):
    """Cast or change a ballot. Attendees only, one each, not for yourself."""
    e = _edition_or_404(db, edition_id)
    if e.status != "voting":
        raise HTTPException(400, "Voting isn't open for this trophy")
    eligible = _attendee_ids(db, e.event_id)
    if voter.id not in eligible:
        raise HTTPException(403, "Only this event's attendees can vote")
    if data.nominee_id == voter.id:
        raise HTTPException(400, "You can't vote for yourself")
    if data.nominee_id not in eligible:
        raise HTTPException(400, "You can only vote for an attendee")
    ballot = next((v for v in e.votes if v.voter_id == voter.id), None)
    if ballot:
        ballot.nominee_id = data.nominee_id
    else:
        e.votes.append(TrophyVote(voter_id=voter.id, nominee_id=data.nominee_id))
    try:
        db.commit()
    except IntegrityError:
        # Two clicks at once: the other one just created this voter's ballot
        # (uq_trophy_vote). Change that ballot rather than answer 500.
        db.rollback()
        e = _edition_or_404(db, edition_id)
        ballot = next((v for v in e.votes if v.voter_id == voter.id), None)
        if ballot is None:
            raise HTTPException(409, "Your vote wasn't recorded, try again")
        ballot.nominee_id = data.nominee_id
        db.commit()
    return _edition_out(db, _edition_or_404(db, edition_id), voter, eligible)


@router.post("/editions/{edition_id}/reveal", response_model=TrophyEditionOut)
def reveal(
    edition_id: int, data: TrophyRevealIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    """Make the winner(s) public: profile showcase, recap, the kiosk ceremony
    (it picks up newly revealed editions on its next poll), the activity feed
    (and so desktop notifications), and optionally Discord."""
    e = _edition_or_404(db, edition_id)
    expected = "closed" if e.mode == "vote" else "draft"
    if e.status != expected:
        raise HTTPException(400, "Close the vote first" if e.status == "voting" else f"Can't reveal from {e.status}")
    if not e.winners:
        raise HTTPException(400, "Pick a winner first")
    e.status = "revealed"
    e.revealed_at = datetime.utcnow()
    winners = _sorted_winners(e)
    for w in winners:
        add_activity(
            db, w.user_id, "trophy_awarded",
            f"{_trophy_label(e.trophy)}" + (f" — {w.citation}" if w.citation else ""),
            "trophy_edition", e.id,
        )
    add_audit(db, admin.id, "trophy_revealed", clip(f"{_audit_label(e)}: {_winner_names(e)}"))
    db.flush()
    for w in winners:
        if w.user:
            achievements.sync_user_achievements(db, w.user, notify=True)
    db.commit()

    if data.post_to_discord:
        # Imported here: discord_notify pulls in the mailer and httpx, which
        # nothing else in this module needs.
        from discord_notify import send_discord_message

        event = db.query(LanEvent).filter(LanEvent.id == e.event_id).first()
        lines = [f"{_trophy_label(e.trophy)} → " + ", ".join(f"**{w.user.username}**" for w in winners if w.user)]
        lines += [f"> **{w.user.username}** — {w.citation}" for w in winners if w.user and w.citation]
        if event:
            lines.append(f"_{event.title}_")
        send_discord_message(db, "\n".join(lines))  # best effort — a Discord hiccup doesn't undo the reveal

    return _edition_out(db, _edition_or_404(db, e.id), admin, _attendee_ids(db, e.event_id))


# ── Trophy night ──────────────────────────────────────────────────────────────
# The same transitions as update_edition, on every edition of an event at once,
# plus what makes it a moment: the attendees are notified (activity feed → the
# web vote modal and desktop toasts), the room follows the turnout on the kiosk.

def _event_or_404(db: Session, event_id: int) -> LanEvent:
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    return event


def _bulk_out(db: Session, event_id: int, admin: User, changed: int, notified: int = 0) -> TrophyBulkOut:
    eligible = _attendee_ids(db, event_id)
    return TrophyBulkOut(
        changed=changed,
        notified=notified,
        editions=[_edition_out(db, e, admin, eligible) for e in _event_editions(db, event_id)],
    )


def _notify(db: Session, admin: User, event: LanEvent, recipients: Iterable[int], action: str, description: str) -> int:
    """One targeted activity entry per recipient (never a broadcast: a member
    who isn't at this LAN has nothing to vote on). The admin who acted isn't
    notified of their own click."""
    n = 0
    for uid in sorted(set(recipients) - {admin.id}):
        add_activity(db, admin.id, action, description, "event", event.id, recipient_user_id=uid)
        n += 1
    return n


@router.post("/events/{event_id}/open-votes", response_model=TrophyBulkOut)
def open_votes(
    event_id: int, data: TrophyOpenVotesIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    """Open the vote on every vote-mode draft of the event. Direct-mode
    trophies, and votes already open, closed or revealed, are left alone."""
    event = _event_or_404(db, event_id)
    drafts = [e for e in _event_editions(db, event_id, "draft") if e.mode == "vote"]
    if not drafts:
        raise HTTPException(400, "No trophy waiting for a vote")
    for e in drafts:
        e.status = "voting"
    labels = ", ".join(_trophy_label(e.trophy) for e in drafts)
    notified = 0
    if data.notify:
        notified = _notify(db, admin, event, _attendee_ids(db, event_id), "trophy_vote_open",
                           f"Trophy votes are open: {labels}")
    db.commit()

    if data.post_to_discord:
        from discord_notify import send_discord_message

        base = (get_setting(db, "app_base_url") or "").rstrip("/")
        lines = ["🗳️ **Trophy votes are open! / Les votes des trophées sont ouverts !**", labels, f"_{event.title}_"]
        if base:
            lines.append(base)
        send_discord_message(db, "\n".join(lines))  # best effort, like the reveal

    return _bulk_out(db, event_id, admin, len(drafts), notified)


@router.post("/events/{event_id}/close-votes", response_model=TrophyBulkOut)
def close_votes(event_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Close every open vote of the event and propose its winners, ready for
    the reveals — one by one, so the kiosk plays a ceremony for each."""
    _event_or_404(db, event_id)
    voting = _event_editions(db, event_id, "voting")
    if not voting:
        raise HTTPException(400, "No vote is open")
    for e in voting:
        _propose_winners(db, e)
        e.status = "closed"
    db.commit()
    return _bulk_out(db, event_id, admin, len(voting))


@router.post("/events/{event_id}/nudge", response_model=TrophyBulkOut)
def nudge(event_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Remind the attendees who still have an open trophy to vote on — and
    only them. Their vote modal pops up again."""
    event = _event_or_404(db, event_id)
    voting = _event_editions(db, event_id, "voting")
    if not voting:
        raise HTTPException(400, "No vote is open")
    eligible = _attendee_ids(db, event_id)
    notified = 0
    if len(eligible) > 1:  # alone, there's nobody to vote for
        for uid in sorted(eligible):
            left = sum(1 for e in voting if not any(v.voter_id == uid for v in e.votes))
            if left:
                notified += _notify(db, admin, event, [uid], "trophy_vote_nudge",
                                    f"{left} trophy vote{'s' if left > 1 else ''} still waiting for you")
    db.commit()
    return _bulk_out(db, event_id, admin, 0, notified)


@router.get("/ballot", response_model=Optional[TrophyBallotOut])
def my_ballot(db: Session = Depends(get_db), viewer: User = Depends(require_feature("trophies"))):
    """The viewer's open trophy votes, or null. Polled by every open tab (the
    vote modal), so the common case — no vote open anywhere — is one query."""
    event_ids = [r[0] for r in db.query(EventTrophy.event_id).filter(EventTrophy.status == "voting").distinct().all()]
    if not event_ids:
        return None
    events = (
        db.query(LanEvent).filter(LanEvent.id.in_(event_ids))
        .order_by(LanEvent.start_date.desc(), LanEvent.id.desc()).all()
    )
    for event in events:
        eligible = _attendee_ids(db, event.id)
        if viewer.id not in eligible:
            continue
        others = eligible - {viewer.id}
        nominees = db.query(User).filter(User.id.in_(others)).all() if others else []
        nudge_row = (
            db.query(ActivityLog.id)
            .filter(
                ActivityLog.action == "trophy_vote_nudge",
                ActivityLog.recipient_user_id == viewer.id,
                ActivityLog.entity_type == "event",
                ActivityLog.entity_id == event.id,
            )
            .order_by(ActivityLog.id.desc())
            .first()
        )
        return TrophyBallotOut(
            event_id=event.id,
            event_title=event.title,
            editions=[_edition_out(db, e, viewer, eligible) for e in _event_editions(db, event.id, "voting")],
            nominees=[
                TrophyNominee(user_id=u.id, username=u.username, avatar_url=u.avatar_url)
                for u in sorted(nominees, key=lambda u: u.username.lower())
            ],
            nudge_id=nudge_row[0] if nudge_row else None,
        )
    return None


# ── Showcase ──────────────────────────────────────────────────────────────────

@router.get("/users/{user_id}", response_model=list[UserTrophyOut])
def user_trophies(user_id: int, db: Session = Depends(get_db), _: User = Depends(require_feature("trophies"))):
    """A member's revealed trophies, newest event first — their showcase."""
    rows = (
        db.query(EventTrophyWinner)
        .join(EventTrophy, EventTrophy.id == EventTrophyWinner.event_trophy_id)
        .join(LanEvent, LanEvent.id == EventTrophy.event_id)
        .options(
            selectinload(EventTrophyWinner.edition).selectinload(EventTrophy.trophy),
            selectinload(EventTrophyWinner.edition).selectinload(EventTrophy.event),
        )
        .filter(EventTrophyWinner.user_id == user_id, EventTrophy.status == "revealed")
        .order_by(LanEvent.start_date.desc(), EventTrophy.sort_order, EventTrophy.id)
        .all()
    )
    return [
        UserTrophyOut(
            edition_id=w.edition.id,
            trophy=_brief(w.edition.trophy),
            event_id=w.edition.event_id,
            event_title=w.edition.event.title,
            event_start_date=w.edition.event.start_date,
            citation=w.citation,
            revealed_at=w.edition.revealed_at,
        )
        for w in rows
    ]
