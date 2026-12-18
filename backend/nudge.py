"""Admin FOMO re-engagement email builder for inactive crew members (1.9.0-rc1 Jalon 1.7)."""
from datetime import datetime, timedelta
import html as html_lib
from typing import Any, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

import achievements
import cards
import xp
from event_utils import local_today
from models import (
    BlockVote,
    CardBooster,
    ChatMessage,
    EventFloorplan,
    EventFloorplanSeat,
    EventRSVP,
    LanEvent,
    MediaItem,
    ScheduleBlock,
    User,
    UserAchievement,
    WarmUpSession,
)
from router_settings import get_setting, is_feature_enabled

COOLDOWN_DAYS = 7


def _app_base_url(db: Session, fallback_origin: Optional[str] = None) -> str:
    raw = (get_setting(db, "app_url") or fallback_origin or "").strip().rstrip("/")
    return raw


def build_fomo_context(db: Session, target: User) -> dict[str, Any]:
    """Compute real, feature-flag-aware FOMO indicators for `target`."""
    now = datetime.utcnow()
    today = local_today(db)
    since = target.last_seen or target.created_at or (now - timedelta(days=30))
    days_inactive = max(0, int((now - since).total_seconds() // 86400))

    # Next upcoming or active LAN event
    next_event_row = (
        db.query(LanEvent)
        .filter(LanEvent.end_date >= today)
        .order_by(LanEvent.start_date.asc())
        .first()
    )
    next_event: Optional[dict[str, Any]] = None
    if next_event_row:
        attendees = (
            db.query(func.count(EventRSVP.id))
            .join(User, EventRSVP.user_id == User.id)
            .filter(
                EventRSVP.event_id == next_event_row.id,
                EventRSVP.status == "in",
                User.is_active == True,  # noqa: E712
                User.deleted_at.is_(None),
            )
            .scalar()
            or 0
        )
        rsvp = (
            db.query(EventRSVP)
            .filter(EventRSVP.event_id == next_event_row.id, EventRSVP.user_id == target.id)
            .first()
        )
        has_floorplan = (
            db.query(EventFloorplan.id)
            .filter(EventFloorplan.event_id == next_event_row.id)
            .first()
            is not None
        )
        has_seat = False
        if has_floorplan:
            has_seat = (
                db.query(EventFloorplanSeat.id)
                .filter(
                    EventFloorplanSeat.event_id == next_event_row.id,
                    EventFloorplanSeat.user_id == target.id,
                )
                .first()
                is not None
            )
        next_event = {
            "id": next_event_row.id,
            "title": next_event_row.title,
            "days_until": max(0, (next_event_row.start_date - today).days),
            "attendees": int(attendees),
            "rsvp_status": rsvp.status if rsvp else None,
            "needs_seat": bool(has_floorplan and not has_seat),
        }

    missed_chat = 0
    if is_feature_enabled(db, "craving_chat"):
        missed_chat = int(
            db.query(func.count(ChatMessage.id))
            .filter(ChatMessage.created_at > since, ChatMessage.user_id != target.id)
            .scalar()
            or 0
        )

    missed_media = int(
        db.query(func.count(MediaItem.id))
        .filter(
            MediaItem.created_at > since,
            MediaItem.uploaded_by != target.id,
            MediaItem.source != "bingo",
        )
        .scalar()
        or 0
    )

    warmups_held = 0
    if is_feature_enabled(db, "warmups"):
        warmups_held = int(
            db.query(func.count(WarmUpSession.id))
            .filter(WarmUpSession.created_at > since)
            .scalar()
            or 0
        )

    xp_rank: Optional[int] = None
    xp_total = 0
    passed_by: Optional[str] = None
    if is_feature_enabled(db, "xp"):
        active_users = (
            db.query(User)
            .filter(User.is_active == True, User.deleted_at.is_(None))  # noqa: E712
            .all()
        )
        name_by_id = {u.id: u.username for u in active_users}
        board = xp.crew_xp(db, active_users)
        for idx, entry in enumerate(board):
            if entry.user_id == target.id:
                xp_rank = idx + 1
                xp_total = int(entry.total)
                if idx > 0:
                    passed_by = name_by_id.get(board[idx - 1].user_id)
                break

    unopened_boosters = 0
    daily_booster_ready = False
    if is_feature_enabled(db, "cards"):
        unopened_boosters = int(
            db.query(func.count(CardBooster.id))
            .filter(CardBooster.owner_id == target.id, CardBooster.opened_at.is_(None))
            .scalar()
            or 0
        )
        try:
            ds = cards.daily_status(db, target)
            daily_booster_ready = bool(ds and ds.get("status") == "waiting")
        except Exception:
            daily_booster_ready = False

    achievements_unlocked = 0
    achievements_total = 0
    if is_feature_enabled(db, "achievements"):
        available = achievements._active_catalog(db)
        achievements_total = len(available)
        avail_codes = {d.code for d in available}
        unlocked_rows = (
            db.query(UserAchievement.code)
            .filter(UserAchievement.user_id == target.id)
            .all()
        )
        achievements_unlocked = sum(1 for (c,) in unlocked_rows if c in avail_codes)

    pending_planning = 0
    if next_event_row and is_feature_enabled(db, "planning"):
        block_ids = [
            bid
            for (bid,) in db.query(ScheduleBlock.id)
            .filter(ScheduleBlock.event_id == next_event_row.id)
            .all()
        ]
        if block_ids:
            voted_ids = {
                bid
                for (bid,) in db.query(BlockVote.block_id)
                .filter(BlockVote.user_id == target.id, BlockVote.block_id.in_(block_ids))
                .all()
            }
            pending_planning = len(block_ids) - len(voted_ids)

    return {
        "days_inactive": days_inactive,
        "next_event": next_event,
        "missed_chat": missed_chat,
        "missed_media": missed_media,
        "warmups_held": warmups_held,
        "xp_rank": xp_rank,
        "xp_total": xp_total,
        "passed_by": passed_by,
        "unopened_boosters": unopened_boosters,
        "daily_booster_ready": daily_booster_ready,
        "achievements_unlocked": achievements_unlocked,
        "achievements_total": achievements_total,
        "pending_planning": pending_planning,
    }


def render_fomo_email(
    db: Session,
    target: User,
    ctx: dict[str, Any],
    lang: str = "fr",
    custom_note: Optional[str] = None,
    fallback_origin: Optional[str] = None,
) -> tuple[str, str, str, list[str]]:
    """Build (subject, plain_body, html_body, highlights) in FR or EN."""
    fr = lang.lower().startswith("fr")
    crew_name = (get_setting(db, "instance_name") or "LAN Party Manager").strip()
    app_url = _app_base_url(db, fallback_origin)
    days = ctx["days_inactive"]
    ev = ctx["next_event"]

    highlights: list[str] = []

    if ev:
        if fr:
            d_txt = f"dans J-{ev['days_until']}" if ev["days_until"] > 0 else "en cours !"
            tail = ""
            if ev["rsvp_status"] != "in":
                tail = " — ton RSVP attend encore !"
            elif ev["needs_seat"]:
                tail = " — ta place sur le Plan 3D n'est pas encore réservée !"
            highlights.append(
                f"{ev['title']} ({d_txt}) : déjà {ev['attendees']} inscrits{tail}"
            )
        else:
            d_txt = f"in D-{ev['days_until']}" if ev["days_until"] > 0 else "happening now!"
            tail = ""
            if ev["rsvp_status"] != "in":
                tail = " — your RSVP is still missing!"
            elif ev["needs_seat"]:
                tail = " — your seat on the 3D floorplan isn't claimed yet!"
            highlights.append(
                f"{ev['title']} ({d_txt}): {ev['attendees']} already in{tail}"
            )

    if ctx["missed_chat"] > 0:
        highlights.append(
            f"{ctx['missed_chat']} nouveaux messages dans le Craving Chat depuis ton dernier passage"
            if fr
            else f"{ctx['missed_chat']} new messages in Craving Chat since your last visit"
        )
    if ctx["missed_media"] > 0:
        highlights.append(
            f"{ctx['missed_media']} nouvelles photos partagées dans la Galerie Médias"
            if fr
            else f"{ctx['missed_media']} new photos shared in the Media Gallery"
        )
    if ctx["warmups_held"] > 0:
        highlights.append(
            f"{ctx['warmups_held']} soirée(s) WAN Warmup lancée(s) avec le crew"
            if fr
            else f"{ctx['warmups_held']} WAN Warmup session(s) played with the crew"
        )
    if ctx["xp_rank"] is not None:
        if fr:
            ahead = f" — {ctx['passed_by']} est juste devant toi !" if ctx["passed_by"] else " — tu es en tête !"
            highlights.append(f"Classement XP : #{ctx['xp_rank']} ({ctx['xp_total']} XP){ahead}")
        else:
            ahead = f" — {ctx['passed_by']} is right ahead of you!" if ctx["passed_by"] else " — you're #1!"
            highlights.append(f"XP Leaderboard: #{ctx['xp_rank']} ({ctx['xp_total']} XP){ahead}")
    if ctx["unopened_boosters"] > 0:
        highlights.append(
            f"{ctx['unopened_boosters']} booster(s) non ouvert(s) t'attendent dans ta Collection"
            if fr
            else f"{ctx['unopened_boosters']} unopened booster(s) waiting in your Collection"
        )
    elif ctx["daily_booster_ready"]:
        highlights.append(
            "Ton booster quotidien gratuit est prêt à être ouvert"
            if fr
            else "Your free daily booster is ready to open"
        )
    if ctx["achievements_total"] > 0:
        highlights.append(
            f"Succès : {ctx['achievements_unlocked']}/{ctx['achievements_total']} débloqués"
            if fr
            else f"Achievements: {ctx['achievements_unlocked']}/{ctx['achievements_total']} unlocked"
        )
    if ctx["pending_planning"] > 0:
        highlights.append(
            f"{ctx['pending_planning']} créneau(x) du Planning attendent ton vote"
            if fr
            else f"{ctx['pending_planning']} Planning slot(s) waiting for your vote"
        )

    if not highlights:
        highlights.append(
            "Le crew t'attend sur le Hub pour préparer les prochaines sessions !"
            if fr
            else "The crew is waiting for you on the Hub to prep the next sessions!"
        )

    clean_note = (custom_note or "").strip()

    if fr:
        if ev and ev["days_until"] > 0:
            subject = f"[{crew_name}] {ev['title']} dans J-{ev['days_until']} — le crew t'attend !"
        else:
            subject = f"[{crew_name}] Ça bouge sur LPM — passe faire un tour !"
        intro = (
            f"Salut {target.username},\n\nÇa fait {days} jour(s) qu'on ne t'a pas vu sur {crew_name} !"
            if days > 0
            else f"Salut {target.username},\n\nPetit coucou de {crew_name} !"
        )
        what_missed = "Voici ce que tu es en train de manquer :"
        cta_label = "Rejoindre le Hub"
        ics_hint = "Bloquer la LAN dans ton agenda (.ics) :"
        signoff = f"— L'équipe {crew_name}"
    else:
        if ev and ev["days_until"] > 0:
            subject = f"[{crew_name}] {ev['title']} in D-{ev['days_until']} — the crew misses you!"
        else:
            subject = f"[{crew_name}] Things are moving on LPM — drop by!"
        intro = (
            f"Hey {target.username},\n\nIt's been {days} day(s) since we last saw you on {crew_name}!"
            if days > 0
            else f"Hey {target.username},\n\nQuick ping from {crew_name}!"
        )
        what_missed = "Here's what you're missing:"
        cta_label = "Open the Hub"
        ics_hint = "Add the LAN to your calendar (.ics):"
        signoff = f"— The {crew_name} crew"

    plain_lines = [intro, ""]
    if clean_note:
        plain_lines += [f"> {clean_note}", ""]
    plain_lines.append(what_missed)
    plain_lines += [f"- {h}" for h in highlights]
    if app_url:
        plain_lines += ["", f"{cta_label}: {app_url}"]
        if ev:
            plain_lines.append(f"{ics_hint} {app_url}/events/{ev['id']}")
    plain_lines += ["", signoff]
    plain_body = "\n".join(plain_lines)

    # Dark Tron Legacy HTML email
    esc = html_lib.escape
    note_html = ""
    if clean_note:
        note_html = (
            '<div style="border-left:3px solid #FF3D00;background:#1A1210;padding:12px 14px;'
            'margin:16px 0;color:#F5F5F5;font-size:14px;line-height:1.5;">'
            f"{esc(clean_note)}</div>"
        )
    items_html = "".join(
        '<li style="margin:8px 0;color:#E5E5E5;font-size:14px;line-height:1.5;">'
        f'<span style="color:#FF3D00;font-weight:bold;">&#9656;</span> {esc(h)}</li>'
        for h in highlights
    )
    cta_html = ""
    if app_url:
        cta_html = (
            '<div style="margin:24px 0 8px;">'
            f'<a href="{esc(app_url)}" style="display:inline-block;background:#FF3D00;color:#0A0A0A;'
            'font-family:monospace;font-weight:bold;text-transform:uppercase;letter-spacing:1.5px;'
            f'text-decoration:none;padding:12px 22px;font-size:13px;">{esc(cta_label)}</a></div>'
        )
        if ev:
            ev_url = f"{app_url}/events/{ev['id']}"
            cta_html += (
                '<p style="margin:10px 0 0;font-size:12px;color:#A3A3A3;">'
                f'{esc(ics_hint)} <a href="{esc(ev_url)}" style="color:#FF6B3D;">{esc(ev["title"])}</a></p>'
            )

    intro_html = esc(intro).replace("\n\n", "<br><br>").replace("\n", "<br>")
    html_body = (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#0A0A0A;'
        'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#F5F5F5;">'
        '<div style="max-width:560px;margin:0 auto;background:#121212;border:1px solid #262626;'
        'border-top:3px solid #FF3D00;padding:28px;">'
        f'<div style="font-family:monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;'
        f'color:#FF3D00;margin-bottom:12px;">// {esc(crew_name)}</div>'
        f'<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#F5F5F5;">{intro_html}</p>'
        f"{note_html}"
        f'<p style="margin:18px 0 8px;font-family:monospace;font-size:11px;letter-spacing:1.5px;'
        f'text-transform:uppercase;color:#A3A3A3;">{esc(what_missed)}</p>'
        f'<ul style="list-style:none;padding:0;margin:0;">{items_html}</ul>'
        f"{cta_html}"
        f'<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #262626;'
        f'font-size:12px;color:#737373;">{esc(signoff)}</p>'
        "</div></body></html>"
    )

    return subject, plain_body, html_body, highlights
