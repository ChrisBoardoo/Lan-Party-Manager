"""Sunday evening Weekly Crew Digest email (1.9.0-rc3 Jalon 3.4).

Opt-in per member (`User.weekly_digest_opt_in`) and gated by the admin feature
flag `weekly_digest_enabled` (OFF by default) plus SMTP configuration.
Idempotent per ISO week via `AppSetting("weekly_digest_last_week")`.
"""
from __future__ import annotations

import html
import logging
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

import mailer
import weekly_challenge
import xp
from database import SessionLocal
from event_utils import local_today
from models import (
    AppSetting,
    ChatMessage,
    Duel,
    EventRSVP,
    LanEvent,
    MediaItem,
    User,
    WarmUpSession,
)
from router_settings import get_setting, is_feature_enabled

logger = logging.getLogger(__name__)

DIGEST_SETTING_KEY = "weekly_digest_last_week"


def _iso_week_key(db: Session) -> str:
    iso = local_today(db).isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def build_weekly_digest_data(db: Session, user: User) -> dict[str, Any]:
    now = datetime.utcnow()
    since = now - timedelta(days=7)
    today = local_today(db)

    upcoming = (
        db.query(LanEvent)
        .filter(LanEvent.end_date >= today)
        .order_by(LanEvent.start_date.asc(), LanEvent.id.asc())
        .first()
    )
    next_event: Optional[dict[str, Any]] = None
    if upcoming:
        attendees = (
            db.query(func.count(EventRSVP.id))
            .filter(EventRSVP.event_id == upcoming.id, EventRSVP.status == "in")
            .scalar()
            or 0
        )
        rsvp = (
            db.query(EventRSVP.status)
            .filter(EventRSVP.event_id == upcoming.id, EventRSVP.user_id == user.id)
            .first()
        )
        next_event = {
            "title": upcoming.title,
            "days_until": max(0, (upcoming.start_date - today).days),
            "attendees": int(attendees),
            "rsvp_status": rsvp[0] if rsvp else None,
        }

    chat_count = 0
    if is_feature_enabled(db, "craving_chat"):
        chat_count = int(
            db.query(func.count(ChatMessage.id))
            .filter(ChatMessage.created_at >= since)
            .scalar()
            or 0
        )

    media_count = int(
        db.query(func.count(MediaItem.id))
        .filter(MediaItem.created_at >= since, MediaItem.source != "bingo")
        .scalar()
        or 0
    )

    warmups_count = 0
    if is_feature_enabled(db, "warmups"):
        warmups_count = int(
            db.query(func.count(WarmUpSession.id))
            .filter(WarmUpSession.created_at >= since, WarmUpSession.status != "cancelled")
            .scalar()
            or 0
        )

    xp_rank: Optional[int] = None
    xp_total: Optional[int] = None
    top_xp: list[tuple[str, int]] = []
    if is_feature_enabled(db, "xp"):
        active_users = (
            db.query(User)
            .filter(User.is_active.is_(True), User.deleted_at.is_(None))
            .all()
        )
        user_map = {u.id: u.username for u in active_users}
        board = xp.crew_xp(db, active_users)
        for idx, entry in enumerate(board, start=1):
            if idx <= 3 and entry.user_id in user_map:
                top_xp.append((user_map[entry.user_id], entry.total))
            if entry.user_id == user.id:
                xp_rank = idx
                xp_total = entry.total

    pending_duels = 0
    if is_feature_enabled(db, "duels"):
        active_duels = (
            db.query(Duel)
            .filter(
                Duel.status == "active",
                (Duel.white_id == user.id) | (Duel.black_id == user.id),
            )
            .all()
        )
        for d in active_duels:
            white_turn = (d.ply % 2) == 0
            if (white_turn and d.white_id == user.id) or (not white_turn and d.black_id == user.id):
                pending_duels += 1

    challenge_info: Optional[dict[str, Any]] = None
    if is_feature_enabled(db, "weekly_challenge"):
        wc = weekly_challenge.get_current_weekly_challenge(db, viewer=user)
        challenge_info = {
            "key": wc.challenge_key,
            "current": wc.current,
            "target": wc.target,
            "completed": wc.completed,
        }

    return {
        "next_event": next_event,
        "chat_count": chat_count,
        "media_count": media_count,
        "warmups_count": warmups_count,
        "xp_rank": xp_rank,
        "xp_total": xp_total,
        "top_xp": top_xp,
        "pending_duels": pending_duels,
        "weekly_challenge": challenge_info,
    }


def render_weekly_digest_email(
    db: Session,
    user: User,
    data: dict[str, Any],
) -> tuple[str, str, str]:
    crew_name = (
        get_setting(db, "crew_name")
        or get_setting(db, "instance_name")
        or "LAN Party Manager"
    ).strip()
    app_url = (get_setting(db, "app_base_url") or "").strip().rstrip("/")
    week_key = _iso_week_key(db)
    subject = f"Récap de la semaine — {crew_name} ({week_key})"

    lines: list[str] = []
    ev = data.get("next_event")
    if ev:
        d_txt = f"J-{ev['days_until']}" if ev["days_until"] > 0 else "en cours"
        rsvp_txt = " — tu es inscrit" if ev["rsvp_status"] == "in" else " — pense à ton RSVP"
        lines.append(f"Prochaine LAN : {ev['title']} ({d_txt}, {ev['attendees']} inscrits{rsvp_txt})")

    if data["chat_count"] > 0:
        lines.append(f"Craving Chat : {data['chat_count']} messages cette semaine")
    if data["media_count"] > 0:
        lines.append(f"Galerie Médias : {data['media_count']} nouveaux médias ajoutés")
    if data["warmups_count"] > 0:
        lines.append(f"WAN Warmup : {data['warmups_count']} session(s) lancée(s)")
    if data["xp_rank"] is not None:
        lines.append(f"Ton rang XP : #{data['xp_rank']} ({data['xp_total']} XP)")
    if data["pending_duels"] > 0:
        lines.append(f"Duels Échecs : c'est à ton tour sur {data['pending_duels']} partie(s)")
    wc = data.get("weekly_challenge")
    if wc:
        status = "validé" if wc["completed"] else f"{wc['current']}/{wc['target']}"
        lines.append(f"Défi hebdo du crew : {status}")
    if not lines:
        lines.append("Semaine calme sur le QG — passe dire bonjour au crew sur le Hub.")

    bullet_plain = "\n".join(f"- {line}" for line in lines)
    cta_plain = f"\n\nOuvrir le Hub : {app_url}" if app_url else ""
    plain_body = (
        f"Salut {user.username},\n\n"
        f"Voici le récapitulatif de la semaine sur {crew_name} :\n\n"
        f"{bullet_plain}{cta_plain}\n\n"
        f"Tu reçois cet email car tu as activé le digest hebdo dans ton profil."
    )

    items_html = "".join(
        f'<li style="margin:6px 0;color:#1F2937;font-size:14px;line-height:1.5;">{html.escape(line)}</li>'
        for line in lines
    )
    cta_html = (
        f'<p style="margin:18px 0 6px;font-size:14px;"><a href="{html.escape(app_url)}" '
        f'style="color:#D93800;font-weight:600;text-decoration:underline;">'
        f'Ouvrir le Hub</a></p>'
        if app_url
        else ""
    )
    html_body = (
        '<!doctype html><html><body style="margin:0;padding:20px;background:#FFFFFF;'
        'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#111827;">'
        '<div style="max-width:560px;">'
        f'<p style="margin:0 0 8px;font-family:monospace;font-size:11px;letter-spacing:0.12em;color:#D93800;">'
        f'DIGEST HEBDO · {html.escape(week_key)}</p>'
        f'<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Salut {html.escape(user.username)},</p>'
        f'<p style="margin:0 0 10px;font-size:14px;font-weight:600;color:#111827;">'
        f'Récapitulatif de la semaine sur {html.escape(crew_name)} ({html.escape(week_key)}) :</p>'
        f'<ul style="padding-left:20px;margin:0 0 12px;">{items_html}</ul>'
        f'{cta_html}'
        '<p style="margin-top:18px;font-size:12px;color:#6B7280;">'
        'Digest hebdomadaire opt-in — désactivable à tout moment depuis ton profil.'
        '</p></div></body></html>'
    )
    return subject, plain_body, html_body


def send_weekly_digests(db: Optional[Session] = None, *, force: bool = False) -> int:
    """Send Sunday evening digest to opted-in members. Idempotent per ISO week."""
    own_session = db is None
    sess = db or SessionLocal()
    sent_count = 0
    try:
        if not is_feature_enabled(sess, "weekly_digest"):
            return 0
        if not get_setting(sess, "smtp_host"):
            return 0

        week_key = _iso_week_key(sess)
        if not force and get_setting(sess, DIGEST_SETTING_KEY) == week_key:
            return 0

        recipients = (
            sess.query(User)
            .filter(
                User.is_active.is_(True),
                User.deleted_at.is_(None),
                User.weekly_digest_opt_in.is_(True),
                User.email.isnot(None),
            )
            .all()
        )
        for u in recipients:
            if not (u.email or "").strip():
                continue
            data = build_weekly_digest_data(sess, u)
            subject, plain_body, html_body = render_weekly_digest_email(sess, u, data)
            if mailer.send_email(sess, u.email, subject, plain_body, html_body=html_body):
                sent_count += 1

        row = sess.query(AppSetting).filter(AppSetting.key == DIGEST_SETTING_KEY).first()
        if row:
            row.value = week_key
        else:
            sess.add(AppSetting(key=DIGEST_SETTING_KEY, value=week_key))
        sess.commit()
        return sent_count
    except Exception:
        logger.exception("Weekly digest job failed")
        return sent_count
    finally:
        if own_session:
            sess.close()
