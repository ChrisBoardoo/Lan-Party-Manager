"""The post-event recap — the auto-generated page everyone screenshots.

Aggregates a finished event into one payload: who won, who showed up, how many
nights, the crew's best photos, what it cost, and who earned what badge. Nothing
here is stored; it's all derived on read from tables other features already own.

Gated by the `recap` feature flag (opt-in, default off). Reading is open to every
member — a recap the crew can't see is pointless — while minting or revoking the
public share link is admin-only.

**The money rule.** An authenticated recap includes spend aggregates when the
treasury is on. A recap fetched with a share token NEVER does, and never carries
the financial badge either: a public URL is the internet. This mirrors the
kiosk's rule that usernames and avatars are already projector-visible but money
is not.
"""
import secrets
from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

import badges as badges_mod
from auth import get_current_user, require_admin
from database import get_db
from bingo_utils import completed_line_indices
from event_utils import event_prorata_inputs
from models import (
    Card,
    ChatMessage,
    ChatMessageReaction,
    EventBingoCell,
    EventMeal,
    EventRSVP,
    EventTrophy,
    LanEvent,
    Match,
    MediaItem,
    MediaReaction,
    RecapShare,
    Tournament,
    User,
)
from prorata import calculate_prorata
from router_media import best_media_query, hydrate_reactions
from router_settings import (
    DEFAULT_CURRENCY,
    get_setting,
    is_feature_enabled,
    require_feature,
)
from schemas import (
    AnnualWrappedEventBrief,
    AnnualWrappedOut,
    AnnualWrappedTopPlayer,
    BadgeOut,
    MediaItemOut,
    RecapAttendance,
    RecapBingo,
    RecapChampion,
    RecapChampionMember,
    RecapChatAwards,
    RecapCulinary,
    RecapEvent,
    RecapHighlightPerson,
    RecapMedia,
    RecapMoney,
    RecapOut,
    RecapPerson,
    RecapPlayer,
    RecapShareOut,
    RecapTournament,
    RecapTrophy,
    RecapTrophyWinner,
    TrophyBrief,
)
from router_merch import owners_among
from router_trophies import revealed_editions
from tournament_stats import stats_load_options, tournaments_for_event, winning_team_id, winning_user_ids

router = APIRouter()


# ── Helpers ───────────────────────────────────────────────────────────────────

def _event_or_404(db: Session, event_id: int) -> LanEvent:
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    return event


def _require_recap_enabled(db: Session) -> None:
    """Explicit flag check for admin-only endpoints.

    require_feature lets admins through by design, so admin routes that must
    still respect the flag have to ask again — the same pattern router_gear uses
    for admin-posted requests.
    """
    if not is_feature_enabled(db, "recap"):
        raise HTTPException(404, "This feature is not enabled")


def require_recap_token(
    x_recap_token: Optional[str] = Header(None),
    db: Session = Depends(get_db),
) -> LanEvent:
    """Authorize a public recap view by share token alone — no user session.

    Mirrors router_kiosk.require_kiosk: 404 when the feature is off (the surface
    stays invisible), 401 when the token is missing or wrong, and a constant-time
    compare on *bytes* — secrets.compare_digest raises TypeError on non-ASCII
    str, which would surface as a 500 rather than a clean 401.

    Header-only, deliberately: a token in a query string ends up in access logs,
    browser history and Referer headers.
    """
    if not is_feature_enabled(db, "recap"):
        raise HTTPException(404, "This feature is not enabled")
    if not x_recap_token:
        raise HTTPException(401, "Invalid recap token")

    provided = x_recap_token.encode("utf-8")
    for share in db.query(RecapShare).all():
        if secrets.compare_digest(provided, share.token.encode("utf-8")):
            return _event_or_404(db, share.event_id)
    raise HTTPException(401, "Invalid recap token")


def _tournaments_with_relations(db: Session, event_id: int) -> List[Tournament]:
    return tournaments_for_event(db, event_id, options=stats_load_options())


def _attendance(db: Session, event: LanEvent) -> RecapAttendance:
    rsvps = (
        db.query(EventRSVP)
        .filter(EventRSVP.event_id == event.id, EventRSVP.status == "in")
        .all()
    )
    dated = [r for r in rsvps if r.arrival_date and r.departure_date]

    stays = []
    for r in dated:
        # Clamp to the event window, exactly as the pro-rata split does.
        arrival = max(r.arrival_date, event.start_date)
        departure = min(r.departure_date, event.end_date)
        stays.append(max(0, (departure - arrival).days))

    return RecapAttendance(
        attendee_count=len(rsvps),
        total_person_nights=sum(stays),
        longest_stay=max(stays) if stays else 0,
        first_arrival=min((r.arrival_date for r in dated), default=None),
        last_departure=max((r.departure_date for r in dated), default=None),
    )


def _tournaments(db: Session, event_id: int) -> List[RecapTournament]:
    tournaments = _tournaments_with_relations(db, event_id)
    champ_teams = []
    for t in tournaments:
        wt_id = winning_team_id(t)
        team = next((tm for tm in t.teams if tm.id == wt_id), None) if wt_id else None
        champ_teams.append((t, team))

    member_user_ids = {
        m.user_id for _, tm in champ_teams if tm is not None for m in tm.members if m.user_id is not None
    }
    users_by_id = (
        {u.id: u for u in db.query(User).filter(User.id.in_(member_user_ids)).all()}
        if member_user_ids
        else {}
    )

    out: List[RecapTournament] = []
    for t, team in champ_teams:
        champion = None
        if team is not None:
            details = []
            for m in team.members:
                u = users_by_id.get(m.user_id) if m.user_id is not None else None
                details.append(RecapChampionMember(
                    id=m.id,
                    player_name=u.username if u else m.player_name,
                    user_id=m.user_id,
                    avatar_url=u.avatar_url if u else None,
                ))
            champion = RecapChampion(
                team_name=team.team_name,
                color=team.color,
                members=[m.player_name for m in team.members],
                member_details=details,
            )
        out.append(RecapTournament(
            tournament_id=t.id,
            game_name=t.game_name,
            bracket_type=t.bracket_type,
            match_count=sum(1 for m in t.matches if m.status == "completed"),
            champion=champion,
        ))
    return out


def _mvp(db: Session, event_id: int) -> Optional[RecapPlayer]:
    """Most bracket wins at this event.

    Ties break on lowest user_id — arbitrary, but deterministic, which matters
    more than which of two equally-deserving people is named.
    """
    wins: dict[int, int] = {}
    for t in _tournaments_with_relations(db, event_id):
        if t.status != "completed":
            continue
        for uid in winning_user_ids(t):
            wins[uid] = wins.get(uid, 0) + 1
    if not wins:
        return None

    best = max(wins.values())
    winner_id = min(uid for uid, n in wins.items() if n == best)
    user = db.query(User).filter(User.id == winner_id).first()
    if not user:
        return None
    return RecapPlayer(
        user_id=user.id, username=user.username, avatar_url=user.avatar_url, wins=best
    )


def _media(db: Session, event_id: int, viewer_id: Optional[int]) -> RecapMedia:
    items = db.query(MediaItem).filter(MediaItem.event_id == event_id).all()
    top = best_media_query(db, event_id=event_id).limit(6).all()
    return RecapMedia(
        total=len(items),
        photo_count=sum(1 for i in items if i.file_type == "image"),
        video_count=sum(1 for i in items if i.file_type == "video"),
        top=[MediaItemOut.model_validate(i) for i in hydrate_reactions(db, top, viewer_id)],
    )


def _money(db: Session, event: LanEvent) -> Optional[RecapMoney]:
    if not is_feature_enabled(db, "treasury"):
        return None

    rsvps, expenses, payments = event_prorata_inputs(db, event)
    # viewer_id=None: aggregates only, and it also guarantees calculate_prorata
    # never populates a creditor's phone number.
    result = calculate_prorata(event, rsvps, expenses, payments, viewer_id=None)
    lines = result["settlements"]
    shares = result["shares"]

    return RecapMoney(
        total_expenses=result["total_expenses"],
        currency=get_setting(db, "currency") or DEFAULT_CURRENCY,
        per_person_avg=round(result["total_expenses"] / len(shares), 2) if shares else 0.0,
        settled_lines=sum(1 for l in lines if l["paid"]),
        total_lines=len(lines),
    )


def _trophies(db: Session, event: LanEvent) -> List[RecapTrophy]:
    """Revealed trophies of this edition. Stored decisions, not derived — but
    they carry no money, so the public share link shows them too."""
    if not is_feature_enabled(db, "trophies"):
        return []
    return [
        RecapTrophy(
            trophy=TrophyBrief(
                id=e.trophy.id, name=e.trophy.name, emoji=e.trophy.emoji,
                image_url=e.trophy.image_url, description=e.trophy.description,
            ),
            winners=[
                RecapTrophyWinner(
                    user_id=w.user_id, username=w.user.username, avatar_url=w.user.avatar_url, citation=w.citation,
                )
                for w in e.winners if w.user
            ],
        )
        for e in revealed_editions(db, event.id)
    ]


def _merch_owners(db: Session, event: LanEvent) -> List[RecapPerson]:
    """The LAN's attendees who said they have an item of the crew's merch."""
    if not is_feature_enabled(db, "merch"):
        return []
    attending = select(EventRSVP.user_id).where(EventRSVP.event_id == event.id, EventRSVP.status == "in")
    return [RecapPerson(user_id=u.id, username=u.username, avatar_url=u.avatar_url) for u in owners_among(db, attending)]


def _chat_awards(db: Session, event_id: int) -> Optional[RecapChatAwards]:
    """Craving Chat records for this LAN (member-only, never exposed on shared links)."""
    if not is_feature_enabled(db, "craving_chat"):
        return None
    total = db.query(func.count(ChatMessage.id)).filter(ChatMessage.event_id == event_id).scalar() or 0
    if total == 0:
        return None

    top_row = (
        db.query(ChatMessage.user_id, func.count(ChatMessage.id).label("cnt"))
        .filter(ChatMessage.event_id == event_id)
        .group_by(ChatMessage.user_id)
        .order_by(func.count(ChatMessage.id).desc())
        .first()
    )
    top_chatter = None
    if top_row:
        u = db.query(User).filter(User.id == top_row[0]).first()
        if u:
            top_chatter = RecapHighlightPerson(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url, count=top_row[1]
            )

    best_react = (
        db.query(ChatMessage, func.count(ChatMessageReaction.id).label("rc"))
        .join(ChatMessageReaction, ChatMessageReaction.message_id == ChatMessage.id)
        .options(selectinload(ChatMessage.user))
        .filter(ChatMessage.event_id == event_id)
        .group_by(ChatMessage.id)
        .order_by(func.count(ChatMessageReaction.id).desc(), ChatMessage.id.desc())
        .first()
    )
    mr_content = None
    mr_author = None
    mr_count = 0
    if best_react:
        msg, rc = best_react
        text_body = (msg.content or "").strip()
        mr_content = (text_body[:137] + "…") if len(text_body) > 140 else (text_body or None)
        mr_author = msg.user.username if msg.user else None
        mr_count = rc

    return RecapChatAwards(
        total_messages=total,
        top_chatter=top_chatter,
        most_reacted_content=mr_content,
        most_reacted_author=mr_author,
        most_reacted_count=mr_count,
    )


def _culinary(db: Session, event_id: int) -> Optional[RecapCulinary]:
    """Meals & Chefs highlights for LAN Wrapped v2."""
    if not is_feature_enabled(db, "meals"):
        return None
    meals = (
        db.query(EventMeal)
        .options(selectinload(EventMeal.chef), selectinload(EventMeal.likes))
        .filter(EventMeal.event_id == event_id)
        .all()
    )
    if not meals:
        return None

    chef_likes: dict[int, int] = {}
    chef_objs: dict[int, User] = {}
    total_likes = 0
    top_dish = None
    top_dish_likes = -1

    for m in meals:
        likes_n = len(m.likes or [])
        total_likes += likes_n
        if m.chef_user_id and m.chef:
            chef_likes[m.chef_user_id] = chef_likes.get(m.chef_user_id, 0) + likes_n
            chef_objs[m.chef_user_id] = m.chef
        # Prefer a meal with a photo and highest likes
        score = likes_n * 10 + (1 if m.photo_url else 0)
        if score > top_dish_likes:
            top_dish_likes = score
            top_dish = m

    top_chef = None
    if chef_likes:
        best_uid = max(chef_likes, key=lambda uid: chef_likes[uid])
        if chef_likes[best_uid] > 0:
            cu = chef_objs[best_uid]
            top_chef = RecapHighlightPerson(
                user_id=cu.id, username=cu.username, avatar_url=cu.avatar_url, count=chef_likes[best_uid]
            )

    return RecapCulinary(
        meals_count=len(meals),
        total_likes=total_likes,
        top_chef=top_chef,
        top_dish_title=top_dish.title if top_dish else None,
        top_dish_photo_url=top_dish.photo_url if top_dish else None,
    )


def _bingo(db: Session, event_id: int) -> Optional[RecapBingo]:
    if not is_feature_enabled(db, "bingo"):
        return None
    cells = db.query(EventBingoCell).filter(EventBingoCell.event_id == event_id).all()
    if not cells:
        return None
    validated = [c for c in cells if c.status == "validated"]
    claims: dict[int, int] = {}
    for c in validated:
        if c.claimed_by is not None:
            claims[c.claimed_by] = claims.get(c.claimed_by, 0) + 1
    top_claimer = None
    if claims:
        best_uid = max(claims, key=lambda uid: claims[uid])
        u = db.query(User).filter(User.id == best_uid).first()
        if u:
            top_claimer = RecapHighlightPerson(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url, count=claims[best_uid]
            )
    return RecapBingo(
        grid_size=cells[0].grid_size or 4,
        validated_count=len(validated),
        total_cells=len(cells),
        lines_completed=len(completed_line_indices(cells)),
        top_claimer=top_claimer,
    )


def _build_recap(db: Session, event: LanEvent, *, viewer_id: Optional[int], shared: bool) -> RecapOut:
    include_financial = not shared
    return RecapOut(
        event=RecapEvent(
            id=event.id,
            title=event.title,
            start_date=event.start_date,
            end_date=event.end_date,
            cover_image_url=event.cover_image_url,
            nights=max(0, (event.end_date - event.start_date).days),
        ),
        attendance=_attendance(db, event),
        tournaments=_tournaments(db, event.id),
        mvp=_mvp(db, event.id),
        media=_media(db, event.id, viewer_id),
        money=None if shared else _money(db, event),
        badges=[
            BadgeOut(
                code=a.code,
                user_id=a.user_id,
                username=a.username,
                avatar_url=a.avatar_url,
                value=a.value,
            )
            for a in badges_mod.event_badges(db, event, include_financial=include_financial)
        ],
        trophies=_trophies(db, event),
        merch_owners=_merch_owners(db, event),
        chat_awards=None if shared else _chat_awards(db, event.id),
        culinary=_culinary(db, event.id),
        bingo=_bingo(db, event.id),
        generated_at=datetime.utcnow(),
        shared=shared,
        show_signature=is_feature_enabled(db, "public_signature"),
        crew_name=(get_setting(db, "crew_name") or "").strip() or None,
        crew_tagline=(get_setting(db, "crew_tagline") or "").strip() or None,
    )


# ── Annual Crew Wrapped ───────────────────────────────────────────────────────

def _year_from_dt(val) -> Optional[int]:
    if val is None:
        return None
    if isinstance(val, (datetime, date)):
        return val.year
    if isinstance(val, str) and len(val) >= 4 and val[:4].isdigit():
        return int(val[:4])
    return None


def _available_wrapped_years(db: Session, requested_year: int) -> List[int]:
    years = {requested_year, datetime.utcnow().year}
    for (d,) in db.query(LanEvent.start_date).all():
        y = _year_from_dt(d)
        if y:
            years.add(y)
    for model, col in (
        (MediaItem, MediaItem.created_at),
        (ChatMessage, ChatMessage.created_at),
        (Match, Match.created_at),
        (Card, Card.created_at),
    ):
        for fn in (func.min, func.max):
            val = db.query(fn(col)).scalar()
            y = _year_from_dt(val)
            if y:
                years.add(y)
    return sorted(years, reverse=True)


def _build_annual_wrapped(db: Session, year: int, viewer_id: int) -> AnnualWrappedOut:
    start_d = date(year, 1, 1)
    end_d = date(year, 12, 31)
    start_dt = datetime(year, 1, 1, 0, 0, 0)
    end_dt = datetime(year + 1, 1, 1, 0, 0, 0)

    events = (
        db.query(LanEvent)
        .filter(LanEvent.start_date >= start_d, LanEvent.start_date <= end_d)
        .order_by(LanEvent.start_date.asc())
        .all()
    )
    event_ids = [e.id for e in events]
    event_briefs: List[AnnualWrappedEventBrief] = []
    total_lan_nights = 0
    total_person_nights = 0
    for ev in events:
        nights = max(0, (ev.end_date - ev.start_date).days)
        total_lan_nights += nights
        att = _attendance(db, ev)
        total_person_nights += att.total_person_nights
        event_briefs.append(
            AnnualWrappedEventBrief(
                id=ev.id,
                title=ev.title,
                start_date=ev.start_date,
                end_date=ev.end_date,
                nights=nights,
            )
        )

    # Tournaments belonging to the year's LANs or created standalone in this year.
    t_filters = [
        (Tournament.event_id.is_(None))
        & (Tournament.created_at >= start_dt)
        & (Tournament.created_at < end_dt)
    ]
    if event_ids:
        t_filters.append(Tournament.event_id.in_(event_ids))
    tournaments = (
        db.query(Tournament)
        .options(*stats_load_options())
        .filter(or_(*t_filters))
        .all()
    )
    tournament_ids = [t.id for t in tournaments]

    matches_completed = (
        db.query(func.count(Match.id))
        .filter(
            Match.status == "completed",
            or_(
                (Match.played_at >= start_dt) & (Match.played_at < end_dt),
                (Match.played_at.is_(None)) & (Match.created_at >= start_dt) & (Match.created_at < end_dt),
                Match.tournament_id.in_(tournament_ids) if tournament_ids else False,
            ),
        )
        .scalar()
        or 0
    )

    # Top winner: most tournament titles won in this year.
    win_counts: dict[int, int] = {}
    for t in tournaments:
        for uid in winning_user_ids(t):
            win_counts[uid] = win_counts.get(uid, 0) + 1
    top_winner = None
    if win_counts:
        best_wins = max(win_counts.values())
        winner_uid = min(uid for uid, n in win_counts.items() if n == best_wins)
        u = db.query(User).filter(User.id == winner_uid).first()
        if u:
            top_winner = AnnualWrappedTopPlayer(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url, count=best_wins
            )

    # Media stats + top photographer + up to 4 highlight photos.
    media_year_filter = (MediaItem.created_at >= start_dt) & (MediaItem.created_at < end_dt)
    photos_count = (
        db.query(func.count(MediaItem.id))
        .filter(media_year_filter, MediaItem.file_type == "image")
        .scalar()
        or 0
    )
    videos_count = (
        db.query(func.count(MediaItem.id))
        .filter(media_year_filter, MediaItem.file_type == "video")
        .scalar()
        or 0
    )
    top_photo_row = (
        db.query(MediaItem.uploaded_by, func.count(MediaItem.id).label("cnt"))
        .filter(media_year_filter)
        .group_by(MediaItem.uploaded_by)
        .order_by(func.count(MediaItem.id).desc(), MediaItem.uploaded_by.asc())
        .first()
    )
    top_photographer = None
    if top_photo_row:
        u = db.query(User).filter(User.id == top_photo_row[0]).first()
        if u:
            top_photographer = AnnualWrappedTopPlayer(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url, count=top_photo_row[1]
            )

    top_media_rows = (
        db.query(MediaItem)
        .outerjoin(MediaReaction, MediaReaction.media_id == MediaItem.id)
        .filter(media_year_filter, MediaItem.file_type == "image")
        .group_by(MediaItem.id)
        .order_by(func.count(MediaReaction.id).desc(), MediaItem.id.desc())
        .limit(4)
        .all()
    )
    highlight_media = [
        MediaItemOut.model_validate(i)
        for i in hydrate_reactions(db, top_media_rows, viewer_id)
    ]

    # Chat stats + top chatter.
    chat_year_filter = (ChatMessage.created_at >= start_dt) & (ChatMessage.created_at < end_dt)
    chat_messages_count = (
        db.query(func.count(ChatMessage.id)).filter(chat_year_filter).scalar() or 0
    )
    top_chat_row = (
        db.query(ChatMessage.user_id, func.count(ChatMessage.id).label("cnt"))
        .filter(chat_year_filter)
        .group_by(ChatMessage.user_id)
        .order_by(func.count(ChatMessage.id).desc(), ChatMessage.user_id.asc())
        .first()
    )
    top_chatter = None
    if top_chat_row:
        u = db.query(User).filter(User.id == top_chat_row[0]).first()
        if u:
            top_chatter = AnnualWrappedTopPlayer(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url, count=top_chat_row[1]
            )

    # Cards pulled + trophies revealed in the year.
    cards_pulled_count = (
        db.query(func.count(Card.id))
        .filter(Card.created_at >= start_dt, Card.created_at < end_dt)
        .scalar()
        or 0
    )
    trophies_revealed_count = (
        db.query(func.count(EventTrophy.id))
        .filter(
            EventTrophy.status == "revealed",
            or_(
                (EventTrophy.revealed_at >= start_dt) & (EventTrophy.revealed_at < end_dt),
                EventTrophy.event_id.in_(event_ids) if event_ids else False,
            ),
        )
        .scalar()
        or 0
    )

    member_count = (
        db.query(func.count(User.id))
        .filter(User.is_active.is_(True), User.deleted_at.is_(None))
        .scalar()
        or 0
    )

    return AnnualWrappedOut(
        year=year,
        available_years=_available_wrapped_years(db, year),
        crew_name=(get_setting(db, "crew_name") or "").strip() or None,
        crew_tagline=(get_setting(db, "crew_tagline") or "").strip() or None,
        show_signature=is_feature_enabled(db, "public_signature"),
        member_count=member_count,
        lan_count=len(events),
        total_lan_nights=total_lan_nights,
        total_person_nights=total_person_nights,
        events=event_briefs,
        tournaments_count=len(tournaments),
        matches_completed=matches_completed,
        photos_count=photos_count,
        videos_count=videos_count,
        chat_messages_count=chat_messages_count,
        cards_pulled_count=cards_pulled_count,
        trophies_revealed_count=trophies_revealed_count,
        top_winner=top_winner,
        top_chatter=top_chatter,
        top_photographer=top_photographer,
        highlight_media=highlight_media,
        generated_at=datetime.utcnow(),
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.get("/year/{year}", response_model=AnnualWrappedOut)
def get_annual_wrapped(
    year: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Year-in-review ("Crew Wrapped YYYY") aggregated on read from existing tables.

    Declared before /{event_id} so "year" is never parsed as an event id.
    """
    if year < 2000 or year > 2100:
        raise HTTPException(400, "Invalid year")
    return _build_annual_wrapped(db, year, viewer_id=user.id)


@router.get("/shared", response_model=RecapOut)
def get_shared_recap(
    event: LanEvent = Depends(require_recap_token),
    db: Session = Depends(get_db),
):
    """A recap fetched with a share token — no login.

    Declared before /{event_id} so "shared" is never parsed as an id.
    """
    return _build_recap(db, event, viewer_id=None, shared=True)


@router.get("/{event_id}", response_model=RecapOut)
def get_recap(
    event_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_feature("recap")),
):
    """The full recap for a member of the crew."""
    event = _event_or_404(db, event_id)
    return _build_recap(db, event, viewer_id=user.id, shared=False)


@router.get("/{event_id}/share", response_model=RecapShareOut)
def get_share(
    event_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    _require_recap_enabled(db)
    _event_or_404(db, event_id)
    share = db.query(RecapShare).filter(RecapShare.event_id == event_id).first()
    return RecapShareOut(event_id=event_id, token=share.token if share else None)


@router.post("/{event_id}/share", response_model=RecapShareOut)
def mint_share(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Mint or rotate this event's public link. Rotating invalidates the old URL
    immediately — that's also how you revoke a link that got out."""
    _require_recap_enabled(db)
    _event_or_404(db, event_id)

    token = secrets.token_urlsafe(24)
    share = db.query(RecapShare).filter(RecapShare.event_id == event_id).first()
    if share:
        share.token = token
        share.created_by = current_user.id
    else:
        db.add(RecapShare(event_id=event_id, token=token, created_by=current_user.id))
    db.commit()
    return RecapShareOut(event_id=event_id, token=token)


@router.delete("/{event_id}/share", response_model=RecapShareOut)
def revoke_share(
    event_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    _require_recap_enabled(db)
    _event_or_404(db, event_id)
    share = db.query(RecapShare).filter(RecapShare.event_id == event_id).first()
    if share:
        db.delete(share)
        db.commit()
    return RecapShareOut(event_id=event_id, token=None)
