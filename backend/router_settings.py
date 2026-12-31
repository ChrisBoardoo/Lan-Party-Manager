from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session
from datetime import date
from typing import Optional, List

import tracked_games
from activity import add_audit, clip
from database import get_db
from models import AppSetting, EventRSVP, MerchItem, User
from event_utils import current_event, local_today
from schemas import AppSettingOut, AppSettingUpdate
from auth import require_admin, get_current_user

router = APIRouter()

ALLOWED_KEYS = {
    "twitch_client_id",
    "twitch_client_secret",
    "discord_invite_url",
    "discord_webhook_url",
    "discord_tpl_reminder",
    "discord_tpl_announcement",
    "discord_oauth_enabled",
    "discord_oauth_client_id",
    "discord_oauth_client_secret",
    "steam_link_enabled",
    "steam_web_api_key",
    "smtp_host",
    "smtp_port",
    "smtp_username",
    "smtp_password",
    "smtp_from_address",
    "smtp_use_tls",
    "app_base_url",
    "app_timezone",
    "reminder_days_before",
    "currency",
    "treasury_enabled",
    "sponsors_enabled",
    "prizes_enabled",
    "planning_enabled",
    "planning_default_can_propose",
    "planning_default_can_vote",
    "kiosk_enabled",
    "kiosk_live_drop_enabled",
    "gear_enabled",
    "groceries_enabled",
    "recap_enabled",
    "setup_enabled",
    "streams_enabled",
    "checklist_enabled",
    "merch_size_enabled",
    "minigames_enabled",
    "games_enabled",
    "craving_chat_enabled",
    "craving_chat_welcome_enabled",
    "trophies_enabled",
    "lol_stats_enabled",
    "gametime_enabled",
    "xp_enabled",
    "quests_enabled",
    "cards_enabled",
    "cards_trading_enabled",
    # Recycling a duplicate into spendable XP (cards.recycle): off by default.
    "cards_recycling_enabled",
    # Avatar frames bought with spendable XP (cosmetics.py): off by default.
    "avatar_frames_enabled",
    # Web Push (push.py, router_push.py): off by default; each member then
    # turns it on per device.
    "push_enabled",
    # Game servers panel (router_servers.py): off by default.
    "servers_enabled",
    # Crew merch showcase (router_merch.py): off by default; its kiosk scene is a
    # separate choice (an ad on the big screen), off by default too.
    "merch_enabled",
    "merch_kiosk_enabled",
    # Duels, chess between two members (duels.py): off by default.
    "duels_enabled",
    # Tournament XP predictions (predictions.py): off by default, requires XP.
    "predictions_enabled",
    # Event meals, chefs & culinary memory (router_meals.py): off by default.
    "meals_enabled",
    # Interactive 3D floorplan & seat booking (router_floorplan.py): off by default.
    "floorplan_enabled",
    # Kiosk Soundboard (router_soundboard.py): off by default, requires kiosk_enabled.
    "soundboard_enabled",
    "soundboard_cooldown_s",
    # WAN Warmup quick gaming sessions (router_warmups.py): off by default.
    "warmups_enabled",
    # 100 Achievements & daily streaks (achievements.py): off by default.
    "achievements_enabled",
    # Collaborative LAN Bingo (router_bingo.py): off by default.
    "bingo_enabled",
    # Event Carpool & PC Trunk sharing (router_carpool.py): off by default.
    "carpool_enabled",
    # Rotating community Weekly Challenge (weekly_challenge.py): off by default.
    "weekly_challenge_enabled",
    # Opt-in Sunday evening crew digest email (digest.py): off by default.
    "weekly_digest_enabled",
    # Subtle "LAN Party Manager" sign-off on public/shared surfaces (Kiosk
    # corner QR, shared recap footer, Wrapped PNG poster): default ON, opt-out.
    "public_signature_enabled",
    # Crew identity (optional): name & short tagline shown in the top bar,
    # Kiosk header, public recap and Wrapped PNG poster.
    "crew_name",
    "crew_tagline",
    # The day cards started counting (ISO date): boosters are earned from it,
    # nothing before (no backfill). Set when cards are first switched on; an
    # admin may move it back to pay out a past LAN.
    "cards_since",
    # Guest WiFi (the spare network for phones/laptops — PCs are wired). Shown
    # only when wifi_ssid is set; the password never goes through /public-config,
    # only through GET /wifi (admins + current-event attendees) and the kiosk.
    "wifi_ssid",
    "wifi_password",
    "wifi_security",
    "wifi_hidden",
}

# Settings whose value never goes into an audit line: credentials, and a URL
# that is one (whoever holds a Discord webhook URL posts as the crew). Their
# line only says the key was set, changed or cleared. A key holding one of
# _SECRET_HINTS counts too, so a new secret is covered before it's listed here.
SECRET_KEYS = {
    "twitch_client_secret",
    "discord_webhook_url",
    "discord_oauth_client_secret",
    "steam_web_api_key",
    "smtp_password",
    "wifi_password",
    # Wargaming's application_id is the API key itself (wargaming.py): written
    # through /api/tracking/wargaming, never through PUT /settings, listed anyway.
    "wargaming_application_id",
}
_SECRET_HINTS = ("secret", "password", "token", "api_key", "webhook", "cloud_backup_")
# Room for the key and both values in one audit line (activity.AUDIT_DETAILS_MAX).
AUDIT_VALUE_MAX = 80

# Currency symbols the UI knows how to render. Keep in sync with the
# frontend selector in Settings.tsx and the CURRENCIES list there.
ALLOWED_CURRENCIES = {"€", "$", "£"}
DEFAULT_CURRENCY = "€"

# The `T:` values of the WIFI: QR payload. WPA covers WPA/WPA2/WPA3-transition
# for phone camera readers; "nopass" is an open network.
ALLOWED_WIFI_SECURITY = {"WPA", "WEP", "nopass"}
DEFAULT_WIFI_SECURITY = "WPA"
CREW_NAME_MAX = 40
CREW_TAGLINE_MAX = 80


def get_setting(db: Session, key: str) -> Optional[str]:
    s = db.query(AppSetting).filter(AppSetting.key == key).first()
    return s.value if s else None


def crew_identity(db: Session) -> tuple[Optional[str], Optional[str]]:
    """Trimmed (crew_name, crew_tagline), each None when unset or blank."""
    name = (get_setting(db, "crew_name") or "").strip() or None
    tagline = (get_setting(db, "crew_tagline") or "").strip() or None
    return name, tagline


def is_feature_enabled(db: Session, feature: str) -> bool:
    """Single source of truth for optional-feature visibility. Mirrors the
    values returned by /public-config so the backend and UI never disagree.

    - prizes:   opt-in, default OFF
    - sponsors: opt-in, default OFF
    - planning: opt-in, default OFF
    - gear:     opt-in, default OFF
    - groceries: opt-in, default OFF (per-event food/drink shopping list)
    - recap:    opt-in, default OFF (the post-event recap page + badges)
    - setup:    opt-in, default OFF ("My Setup" + its public share link)
    - checklist: opt-in, default OFF (private per-event packing checklist)
    - minigames: opt-in, default OFF (embedded games + score leaderboard)
    - games:    opt-in, default OFF (profile game library/wishlist + games finder)
    - craving_chat: default ON, opt-out (one continuous thread for the crew,
      every active member, all year round — router_chat.py; until 1.6.0 a
      room per LAN, open around it)
    - trophies: opt-in, default OFF (crew-defined trophies awarded per event,
      by vote or by an admin — see router_trophies.py)
    - lol_stats: opt-in, default OFF (League of Legends games captured by the
      desktop app during a LAN — see router_lol.py)
    - gametime: opt-in, default OFF (game time detected by the desktop app — see
      router_gametime.py)
    - xp:       opt-in, default OFF (crew XP and levels, derived on read — see xp.py)
    - cards:    opt-in, default OFF (collectible crew cards and boosters — see cards.py)
    - quests:   opt-in, default OFF, and only with XP on (the monthly contract,
                worth XP — see quests.py)
    - push:     opt-in, default OFF (Web Push notifications on members' devices,
                which needs the app served over https — see push.py)
    - servers:  opt-in, default OFF (the crew's game servers on a LAN's page and
                the kiosk — see router_servers.py)
    - merch:    opt-in, default OFF (the crew's merch showcase, linking out to
                its own shop — see router_merch.py)
    - duels:    opt-in, default OFF, and only with mini-games on, whose page
                they live in (chess between two members — see duels.py)
    - treasury: default ON, opt-out (can be enabled alongside prizes since 1.9.0-rc3)
    - streams:  default ON, opt-out (not every LAN has a streamer in their ranks)
    - merch_size: default ON, opt-out (not every crew does event merch/t-shirts)
    """
    prizes_enabled = get_setting(db, "prizes_enabled") == "true"
    if feature == "prizes":
        return prizes_enabled
    if feature == "sponsors":
        return get_setting(db, "sponsors_enabled") == "true"
    if feature == "planning":
        return get_setting(db, "planning_enabled") == "true"
    if feature == "gear":
        return get_setting(db, "gear_enabled") == "true"
    if feature == "groceries":
        return get_setting(db, "groceries_enabled") == "true"
    if feature == "recap":
        return get_setting(db, "recap_enabled") == "true"
    if feature == "setup":
        return get_setting(db, "setup_enabled") == "true"
    if feature == "checklist":
        return get_setting(db, "checklist_enabled") == "true"
    if feature == "minigames":
        return get_setting(db, "minigames_enabled") == "true"
    if feature == "games":
        return get_setting(db, "games_enabled") == "true"
    if feature == "treasury":
        return get_setting(db, "treasury_enabled") != "false"
    if feature == "streams":
        return get_setting(db, "streams_enabled") != "false"
    if feature == "merch_size":
        return get_setting(db, "merch_size_enabled") != "false"
    if feature == "craving_chat":
        return get_setting(db, "craving_chat_enabled") != "false"
    if feature == "craving_chat_welcome":
        return is_feature_enabled(db, "craving_chat") and get_setting(db, "craving_chat_welcome_enabled") == "true"
    if feature == "trophies":
        return get_setting(db, "trophies_enabled") == "true"
    if feature == "lol_stats":
        return get_setting(db, "lol_stats_enabled") == "true"
    if feature == "gametime":
        return get_setting(db, "gametime_enabled") == "true"
    if feature == "xp":
        return get_setting(db, "xp_enabled") == "true"
    if feature == "cards":
        return get_setting(db, "cards_enabled") == "true"
    if feature == "cards_trading":
        return get_setting(db, "cards_trading_enabled") == "true" and get_setting(db, "cards_enabled") == "true"
    if feature == "cards_recycling":
        return get_setting(db, "cards_recycling_enabled") == "true" and get_setting(db, "cards_enabled") == "true"
    if feature == "avatar_frames":
        return get_setting(db, "avatar_frames_enabled") == "true" and get_setting(db, "xp_enabled") == "true"
    if feature == "quests":
        return get_setting(db, "quests_enabled") == "true" and get_setting(db, "xp_enabled") == "true"
    if feature == "push":
        return get_setting(db, "push_enabled") == "true"
    if feature == "servers":
        return get_setting(db, "servers_enabled") == "true"
    if feature == "merch":
        return get_setting(db, "merch_enabled") == "true"
    if feature == "duels":
        return get_setting(db, "duels_enabled") == "true" and get_setting(db, "minigames_enabled") == "true"
    if feature == "predictions":
        return get_setting(db, "predictions_enabled") == "true" and get_setting(db, "xp_enabled") == "true"
    if feature == "meals":
        return get_setting(db, "meals_enabled") == "true"
    if feature == "floorplan":
        return get_setting(db, "floorplan_enabled") == "true"
    if feature == "soundboard":
        return get_setting(db, "soundboard_enabled") == "true" and get_setting(db, "kiosk_enabled") == "true"
    if feature == "warmups":
        return get_setting(db, "warmups_enabled") == "true"
    if feature == "achievements":
        return get_setting(db, "achievements_enabled") == "true"
    if feature == "kiosk":
        return get_setting(db, "kiosk_enabled") == "true"
    if feature == "bingo":
        return get_setting(db, "bingo_enabled") == "true"
    if feature == "carpool":
        return get_setting(db, "carpool_enabled") == "true"
    if feature == "weekly_challenge":
        return get_setting(db, "weekly_challenge_enabled") == "true"
    if feature == "weekly_digest":
        return get_setting(db, "weekly_digest_enabled") == "true"
    if feature == "public_signature":
        return get_setting(db, "public_signature_enabled") != "false"
    if feature.startswith("tracking_"):
        # A tracked game (tracked_games.py): opt-in, default OFF, one flag per game.
        return get_setting(db, f"{feature}_enabled") == "true"
    return True


def any_tracking_enabled(db: Session) -> bool:
    """True when at least one registered tracked game is switched on — what
    opens the Games page (and its "Game tracking" tab) to members when no
    other Games feature is on. False while the registry is empty."""
    return any(is_feature_enabled(db, f"tracking_{key}") for key in tracked_games.REGISTRY)


def settable_keys() -> set[str]:
    """ALLOWED_KEYS plus one tracking flag per registered game (the registry
    is code, so the list follows it without a migration)."""
    return ALLOWED_KEYS | {tracked_games.flag_key(key) for key in tracked_games.REGISTRY}


def is_secret_setting(key: str) -> bool:
    """A setting whose value is never echoed in an audit line. The write-only
    keys a database copy scrubs (router_backup.SNAPSHOT_SETTINGS) count too,
    though this API refuses them anyway."""
    from router_backup import SNAPSHOT_SETTINGS  # lazy: kept off this module's import

    return key in SECRET_KEYS or key in SNAPSHOT_SETTINGS or any(hint in key for hint in _SECRET_HINTS)


def _audit_value(value: Optional[str]) -> str:
    return clip(value, AUDIT_VALUE_MAX) if value else "(empty)"


def audit_setting(db: Session, admin_id: int, key: str, old: Optional[str], new: Optional[str],
                  note: Optional[str] = None) -> None:
    """One audit line for a setting that changed (D-5 of the 2026-10-20 review:
    a flag turns an XP source on or off, cards_since moved back pays boosters
    for past LANs). Nothing for a value saved again unchanged; a secret's line
    never carries its value."""
    if (old or "") == (new or ""):
        return
    if is_secret_setting(key):
        details = f"{key}: {'set' if not old else 'cleared' if not new else 'changed'}"
    else:
        details = f"{key}: {_audit_value(old)} → {_audit_value(new)}"
    if note:
        details += f" ({note})"
    add_audit(db, admin_id, "setting_changed", clip(details))


def wifi_config(db: Session) -> Optional[dict]:
    """The guest WiFi as {ssid, password, security, hidden}, or None when no
    SSID is set (an empty SSID is how an admin hides the whole feature)."""
    ssid = (get_setting(db, "wifi_ssid") or "").strip()
    if not ssid:
        return None
    security = get_setting(db, "wifi_security") or DEFAULT_WIFI_SECURITY
    if security not in ALLOWED_WIFI_SECURITY:
        security = DEFAULT_WIFI_SECURITY
    return {
        "ssid": ssid,
        # An open network has no password, whatever might be left in the field.
        "password": None if security == "nopass" else (get_setting(db, "wifi_password") or None),
        "security": security,
        "hidden": get_setting(db, "wifi_hidden") == "true",
    }


def planning_defaults(db: Session) -> tuple[bool, bool]:
    """Global default for the two planning toggles (can_propose, can_vote).
    Both default ON ("Friends LAN") when unset — an admin opts a toggle out by
    storing "false". A per-event override on LanEvent supersedes these."""
    return (
        get_setting(db, "planning_default_can_propose") != "false",
        get_setting(db, "planning_default_can_vote") != "false",
    )


def require_feature(feature: str):
    """Dependency factory: reject requests to a disabled feature's endpoints.

    Turns UI-only hiding into real access control. Admins always pass through so
    they can still manage/configure a feature before (or after) enabling it —
    only non-admin members are blocked when the feature is off."""
    def dependency(
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user),
    ) -> User:
        if user.role != "admin" and not is_feature_enabled(db, feature):
            raise HTTPException(404, "This feature is not enabled")
        return user

    return dependency


@router.get("/", response_model=List[AppSettingOut])
def list_settings(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    keys = settable_keys()
    rows = db.query(AppSetting).filter(AppSetting.key.in_(keys)).all()
    # Return a row for each key even if not stored yet
    stored = {r.key: r for r in rows}
    result = []
    for key in sorted(keys):
        if key in stored:
            result.append(stored[key])
        else:
            # Virtual placeholder
            obj = AppSetting(key=key, value=None)
            result.append(obj)
    return result


@router.get("/discord-invite")
def get_discord_invite(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return {"discord_invite_url": get_setting(db, "discord_invite_url")}


@router.get("/public-config")
def get_public_config(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """App-wide config that any logged-in user needs to render the UI correctly
    (not just admins who can edit it): the currency symbol and which optional
    features are enabled."""
    can_propose, can_vote = planning_defaults(db)
    crew_name, crew_tagline = crew_identity(db)
    return {
        "currency": get_setting(db, "currency") or DEFAULT_CURRENCY,
        "crew_name": crew_name,
        "crew_tagline": crew_tagline,
        "treasury_enabled": is_feature_enabled(db, "treasury"),
        "sponsors_enabled": is_feature_enabled(db, "sponsors"),
        "prizes_enabled": is_feature_enabled(db, "prizes"),
        "planning_enabled": is_feature_enabled(db, "planning"),
        "planning_default_can_propose": can_propose,
        "planning_default_can_vote": can_vote,
        "gear_enabled": is_feature_enabled(db, "gear"),
        "groceries_enabled": is_feature_enabled(db, "groceries"),
        "recap_enabled": is_feature_enabled(db, "recap"),
        "setup_enabled": is_feature_enabled(db, "setup"),
        "streams_enabled": is_feature_enabled(db, "streams"),
        "checklist_enabled": is_feature_enabled(db, "checklist"),
        "merch_size_enabled": is_feature_enabled(db, "merch_size"),
        "minigames_enabled": is_feature_enabled(db, "minigames"),
        "games_enabled": is_feature_enabled(db, "games"),
        "craving_chat_enabled": is_feature_enabled(db, "craving_chat"),
        "trophies_enabled": is_feature_enabled(db, "trophies"),
        "lol_stats_enabled": is_feature_enabled(db, "lol_stats"),
        "gametime_enabled": is_feature_enabled(db, "gametime"),
        "xp_enabled": is_feature_enabled(db, "xp"),
        "quests_enabled": is_feature_enabled(db, "quests"),
        "cards_enabled": is_feature_enabled(db, "cards"),
        "cards_trading_enabled": is_feature_enabled(db, "cards_trading"),
        "avatar_frames_enabled": is_feature_enabled(db, "avatar_frames"),
        "push_enabled": is_feature_enabled(db, "push"),
        "servers_enabled": is_feature_enabled(db, "servers"),
        "merch_enabled": is_feature_enabled(db, "merch"),
        # The footer's "Merch" link shows only when there's something to see.
        "merch_has_items": db.query(MerchItem.id).first() is not None,
        "duels_enabled": is_feature_enabled(db, "duels"),
        "predictions_enabled": is_feature_enabled(db, "predictions"),
        "meals_enabled": is_feature_enabled(db, "meals"),
        "floorplan_enabled": is_feature_enabled(db, "floorplan"),
        "soundboard_enabled": is_feature_enabled(db, "soundboard"),
        "kiosk_enabled": is_feature_enabled(db, "kiosk"),
        "warmups_enabled": is_feature_enabled(db, "warmups"),
        "achievements_enabled": is_feature_enabled(db, "achievements"),
        "bingo_enabled": is_feature_enabled(db, "bingo"),
        "carpool_enabled": is_feature_enabled(db, "carpool"),
        "weekly_challenge_enabled": is_feature_enabled(db, "weekly_challenge"),
        "weekly_digest_enabled": is_feature_enabled(db, "weekly_digest"),
        "public_signature_enabled": is_feature_enabled(db, "public_signature"),
        "tracking_enabled": any_tracking_enabled(db),
    }


class WifiOut(BaseModel):
    ssid: str
    password: Optional[str]
    security: str
    hidden: bool
    # The event these credentials are handed out for — the event page only shows
    # the WiFi card on this one, not on every event the viewer happens to open.
    event_id: Optional[int]


@router.get("/wifi", response_model=Optional[WifiOut])
def get_wifi(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The guest WiFi credentials, for the people who'll actually be in the room:
    admins, and members with an "in" RSVP to the current event. Everyone else
    gets a 404 — same as a disabled feature, so the network's existence isn't
    advertised to members who aren't coming. `null` when no SSID is set."""
    event = current_event(db)
    if user.role != "admin":
        attending = event is not None and db.query(EventRSVP).filter(
            EventRSVP.event_id == event.id,
            EventRSVP.user_id == user.id,
            EventRSVP.status == "in",
        ).first() is not None
        if not attending:
            raise HTTPException(404, "Not found")
    wifi = wifi_config(db)
    return WifiOut(**wifi, event_id=event.id if event else None) if wifi else None


class DiscordTestRequest(BaseModel):
    type: str  # "announcement" | "reminder"


@router.post("/discord-test")
def discord_test(
    data: DiscordTestRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Post a sample Discord message so an admin can confirm the webhook + template
    render correctly before relying on the real announcement/reminder jobs."""
    # Imported here (not at module top) to avoid a circular import — discord_notify
    # imports get_setting from this module.
    from discord_notify import (
        send_discord_message,
        DEFAULT_REMINDER_TEMPLATE,
        DEFAULT_ANNOUNCEMENT_TEMPLATE,
    )
    from mailer import render_template

    if not get_setting(db, "discord_webhook_url"):
        raise HTTPException(400, "Discord webhook URL is not configured")

    sample = {
        "event_title": "Test LAN Party",
        "start_date": "2026-08-15",
        "end_date": "2026-08-17",
        "location": "Chris's basement",
        "app_base_url": get_setting(db, "app_base_url") or "",
    }

    if data.type == "reminder":
        tpl = get_setting(db, "discord_tpl_reminder") or DEFAULT_REMINDER_TEMPLATE
    elif data.type == "announcement":
        tpl = get_setting(db, "discord_tpl_announcement") or DEFAULT_ANNOUNCEMENT_TEMPLATE
    else:
        raise HTTPException(400, f"Unknown test type: {data.type}")

    content = "🧪 **[TEST]** " + render_template(tpl, **sample)
    if not send_discord_message(db, content):
        raise HTTPException(502, "Failed to post to Discord — check the webhook URL")
    return {"ok": True}


class SmtpTestRequest(BaseModel):
    to_address: Optional[str] = None


@router.post("/smtp-test")
def smtp_test(
    data: SmtpTestRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Send a clean test email using the configured SMTP settings so an admin
    can verify credentials and check deliverability (e.g. mail-tester.com)."""
    import html as html_lib
    from mailer import send_email

    if not get_setting(db, "smtp_host"):
        raise HTTPException(400, "SMTP host is not configured")

    to_addr = (data.to_address or admin.email or "").strip()
    if not to_addr or "@" not in to_addr or any(c.isspace() for c in to_addr) or len(to_addr) > 254:
        raise HTTPException(400, "A valid recipient email address is required")

    crew_name = (
        get_setting(db, "crew_name")
        or get_setting(db, "instance_name")
        or "LAN Party Manager"
    ).strip()
    app_url = (get_setting(db, "app_base_url") or "").strip().rstrip("/")
    subject = f"Test SMTP — {crew_name}"
    plain = (
        f"Bonjour {admin.username},\n\n"
        f"Ceci est un email de test envoyé depuis {crew_name} pour vérifier la configuration SMTP "
        f"et la délivrabilité (en-têtes RFC 5322, SPF/DKIM).\n"
        + (f"\nInstance : {app_url}\n" if app_url else "")
        + f"\nÀ bientôt,\n{crew_name}"
    )
    esc = html_lib.escape
    html_body = (
        '<!doctype html><html><body style="margin:0;padding:20px;background:#FFFFFF;'
        'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#111827;">'
        '<div style="max-width:560px;">'
        f'<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Bonjour {esc(admin.username)},</p>'
        f'<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">'
        f'Ceci est un email de test envoyé depuis <strong>{esc(crew_name)}</strong> pour vérifier la '
        f'configuration SMTP et la délivrabilité.</p>'
        + (
            f'<p style="margin:12px 0;font-size:14px;"><a href="{esc(app_url)}" '
            f'style="color:#D93800;text-decoration:underline;">{esc(app_url)}</a></p>'
            if app_url
            else ""
        )
        + f'<p style="margin:16px 0 0;font-size:13px;color:#6B7280;">À bientôt,<br>{esc(crew_name)}</p>'
        "</div></body></html>"
    )
    if not send_email(db, to_addr, subject, plain, html_body=html_body):
        raise HTTPException(502, "Failed to send test email — check SMTP host, port, TLS and credentials")
    return {"ok": True, "to": to_addr}


_UPDATE_CHECK_CACHE: dict[str, object] = {"ts": 0.0, "data": None}
_UPDATE_CHECK_TTL = 86400  # 24h
_GITHUB_LATEST_URL = "https://api.github.com/repos/ChrisBoardoo/Lan-Party-Manager/releases/latest"


def _parse_semver(tag: str) -> tuple[int, ...]:
    clean = tag.strip().lstrip("vV").split("-", 1)[0]
    parts = []
    for p in clean.split("."):
        try:
            parts.append(int(p))
        except ValueError:
            parts.append(0)
    return tuple(parts)


@router.get("/update-check")
def check_for_updates(
    request: Request,
    force: bool = False,
    _: User = Depends(require_admin),
):
    """Admin-only, non-blocking check against GitHub latest release (24h cache, silent offline)."""
    import json
    import time
    import urllib.request
    from pathlib import Path

    # Prefer request.app.version (from backend/main.py, always bundled in Docker
    # images and verified by check_version_sync.py) over repo-root version.json,
    # which sits outside the ./backend Docker build context on Raspberry Pi.
    current = (getattr(request.app, "version", None) or "").strip()
    if not current:
        vpath = Path(__file__).resolve().parent.parent / "version.json"
        if vpath.is_file():
            try:
                current = json.loads(vpath.read_text(encoding="utf-8")).get("version") or ""
            except Exception:
                pass
    current = current or "0.0.0"

    now = time.time()
    cached = _UPDATE_CHECK_CACHE.get("data")
    if not force and cached and (now - float(_UPDATE_CHECK_CACHE.get("ts") or 0.0)) < _UPDATE_CHECK_TTL:
        return cached

    result = {
        "current_version": current,
        "latest_version": None,
        "update_available": False,
        "release_url": "https://github.com/ChrisBoardoo/Lan-Party-Manager/releases",
        "status": "offline",
    }
    try:
        req = urllib.request.Request(
            _GITHUB_LATEST_URL,
            headers={"Accept": "application/vnd.github+json", "User-Agent": f"LPM/{current}"},
        )
        with urllib.request.urlopen(req, timeout=3) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        tag = str(payload.get("tag_name") or "").strip()
        if tag:
            latest = tag.lstrip("vV")
            result = {
                "current_version": current,
                "latest_version": latest,
                "update_available": _parse_semver(latest) > _parse_semver(current),
                "release_url": str(payload.get("html_url") or result["release_url"]),
                "status": "ok",
            }
    except Exception:
        pass

    _UPDATE_CHECK_CACHE["ts"] = now
    _UPDATE_CHECK_CACHE["data"] = result
    return result


@router.put("/{key}", response_model=AppSettingOut)
def upsert_setting(
    key: str,
    data: AppSettingUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    if key not in settable_keys():
        raise HTTPException(400, f"Unknown setting key: {key}")
    if key == "currency" and data.value and data.value not in ALLOWED_CURRENCIES:
        raise HTTPException(400, f"Unsupported currency: {data.value}")
    if key == "wifi_security" and data.value and data.value not in ALLOWED_WIFI_SECURITY:
        raise HTTPException(400, f"Unsupported WiFi security: {data.value}")
    if key == "cards_since" and data.value:
        try:
            date.fromisoformat(data.value)
        except ValueError:
            raise HTTPException(400, "cards_since must be a date (YYYY-MM-DD)")
    if key == "crew_name":
        cleaned = (data.value or "").strip()
        if len(cleaned) > CREW_NAME_MAX:
            raise HTTPException(400, f"crew_name must be at most {CREW_NAME_MAX} characters")
        data = AppSettingUpdate(value=cleaned)
    if key == "crew_tagline":
        cleaned = (data.value or "").strip()
        if len(cleaned) > CREW_TAGLINE_MAX:
            raise HTTPException(400, f"crew_tagline must be at most {CREW_TAGLINE_MAX} characters")
        data = AppSettingUpdate(value=cleaned)
    if key == "cards_enabled" and data.value == "true" and not get_setting(db, "cards_since"):
        # The first switch-on starts the count: boosters are earned from today.
        # An admin may have cleared the date earlier: its row then exists with an
        # empty value, and a second row would break the key's unique constraint.
        since = local_today(db).isoformat()
        row = db.query(AppSetting).filter(AppSetting.key == "cards_since").first()
        if row:
            row.value = since
        else:
            db.add(AppSetting(key="cards_since", value=since))
        audit_setting(db, admin.id, "cards_since", None, since, "set when cards were switched on")
    s = db.query(AppSetting).filter(AppSetting.key == key).first()
    audit_setting(db, admin.id, key, s.value if s else None, data.value)
    if s:
        s.value = data.value
    else:
        s = AppSetting(key=key, value=data.value)
        db.add(s)
    db.commit()
    db.refresh(s)
    if key == "achievements_enabled" and data.value == "true":
        from achievements import backfill_achievements

        backfill_achievements(db)
        db.commit()
    from xp import invalidate_ledger  # lazy: xp imports this module

    invalidate_ledger()  # a flag or cards_since changed what the ledger counts
    return s
