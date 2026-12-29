import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import text
from sqlalchemy.orm import Session
import os

from database import SessionLocal, get_db
from db_migrate import run_migrations
from limiter import limiter
from router_settings import get_setting
from discord_notify import send_event_reminders
from backup_scheduler import run_scheduled_backup
from cloud_backup import run_scheduled_cloud_backup
from media_photos import backfill_photos
from media_videos import backfill_videos
from souvenirs import lighten_card_images
from lan_reminders import send_lan_countdown_reminders
from quests import announce_monthly_contract, freeze_closed_months
from router_auth import router as auth_router
from router_users import router as users_router
from router_expenses import router as expenses_router
from router_tournaments import router as tournaments_router
from router_events import router as events_router
from router_streams import router as streams_router
from router_media import router as media_router
from router_sponsors import router as sponsors_router
from router_prizes import router as prizes_router
from router_planning import router as planning_router
from router_presence import router as presence_router
from router_announcements import router as announcements_router
from router_kiosk import router as kiosk_router
from router_gear import router as gear_router
from router_groceries import router as groceries_router
from router_recap import router as recap_router
from router_setup import router as setup_router
from router_checklist import router as checklist_router
from router_minigames import router as minigames_router
from router_games import router as games_router
from router_settings import router as settings_router
from router_activity import router as activity_router
from router_audit import router as audit_router
from router_backup import router as backup_router
from router_cloud_backup import router as cloud_backup_router
from router_chat import router as chat_router
from router_trophies import router as trophies_router
from router_lol import router as lol_router
from router_gametime import router as gametime_router
from router_xp import router as xp_router
from router_predictions import router as predictions_router
from router_meals import router as meals_router
from router_floorplan import router as floorplan_router
from router_carpool import router as carpool_router
from router_bingo import router as bingo_router
from router_soundboard import router as soundboard_router
from router_warmups import router as warmups_router, send_warmup_reminders, post_warmup_recaps
from digest import send_weekly_digests
from router_achievements import router as achievements_router
from router_cards import router as cards_router
from router_quests import router as quests_router
from router_tracking import router as tracking_router
from router_push import router as push_router
from router_servers import router as servers_router
from router_merch import router as merch_router
from router_duel_bot import router as duel_bot_router
from router_duels import router as duels_router
from router_cosmetics import router as cosmetics_router
import duels
import push
import tracked_cs2
import tracked_wows
import wargaming

logger = logging.getLogger(__name__)

# Ensure required directories exist
os.makedirs("data", exist_ok=True)
upload_base = os.getenv("UPLOAD_DIR", "./uploads")
os.makedirs(upload_base, exist_ok=True)
os.makedirs(os.path.join(upload_base, "media"), exist_ok=True)

# Bring the database schema up to date via Alembic (safely adopts pre-Alembic
# databases at the baseline revision — see db_migrate.py).
run_migrations()

# The tracked games beyond LoL (tracked_games.py), in the "Game tracking"
# tab's order. Each one's flag (tracking_<key>_enabled) is off by default.
tracked_wows.register()
tracked_cs2.register()


def _startup_catch_up() -> None:
    """The closed months' contracts (instant), then gallery photos, gallery
    videos and Souvenir cards. None raises."""
    freeze_closed_months()
    backfill_photos()
    backfill_videos()
    lighten_card_images()


def run_duel_deadlines() -> None:
    """Every hour: games of chess left two weeks without a move are closed
    (duels.sweep; reading a game closes it too, this is for the ones nobody
    opens), then the players whose time for a move is running out are
    reminded (duels.send_reminders). Each costs one indexed read when there's
    nothing to do."""
    db = SessionLocal()
    try:
        duels.sweep(db)
        duels.send_reminders(db)
    except Exception:
        logger.exception("Duel deadlines failed")
    finally:
        db.close()


SCHEDULER_JOB_DEFAULTS = {"misfire_grace_time": 3600, "coalesce": True}


@asynccontextmanager
async def lifespan(app: FastAPI):
    from zoneinfo import ZoneInfo

    db = SessionLocal()
    try:
        tz_name = get_setting(db, "app_timezone") or "UTC"
        try:
            tz = ZoneInfo(tz_name)
        except Exception:
            logger.warning("Invalid app_timezone %r at startup, falling back to UTC", tz_name)
            tz = ZoneInfo("UTC")
    finally:
        db.close()

    # Web Push's key pair, generated into data/ at the first start (push.py).
    push.prepare()
    # World of Warships' ship names, fetched behind if a Wargaming key is set
    # (in memory only: Wargaming's terms forbid a permanent copy).
    wargaming.prepare()

    # APScheduler drops a job that starts more than a second late (its default
    # grace time), without catching up: a busy Pi at 03:00 and the night has no
    # archive. An hour of grace, and several missed runs count as one.
    scheduler = BackgroundScheduler(job_defaults=SCHEDULER_JOB_DEFAULTS)
    scheduler.add_job(send_event_reminders, CronTrigger(hour=10, minute=0, timezone=tz))
    # J-10 / J-7 / J-1 before a LAN: check your dates before they lock.
    scheduler.add_job(send_lan_countdown_reminders, CronTrigger(hour=10, minute=0, timezone=tz))
    # The 1st of the month: the month's contract, on Discord.
    scheduler.add_job(announce_monthly_contract, CronTrigger(day=1, hour=10, minute=0, timezone=tz))
    # Just after midnight: the month that just ended gets its contract's outcome
    # frozen. Daily rather than on the 1st only, so a day the server was down
    # is caught up the next night (the startup catch-up below does it too).
    scheduler.add_job(freeze_closed_months, CronTrigger(hour=0, minute=5, timezone=tz))
    scheduler.add_job(run_duel_deadlines, CronTrigger(minute=10, timezone=tz))
    scheduler.add_job(send_warmup_reminders, IntervalTrigger(minutes=5, timezone=tz))
    scheduler.add_job(post_warmup_recaps, IntervalTrigger(minutes=15, timezone=tz))
    # Opt-in Sunday evening weekly crew digest (19:00 instance local time).
    scheduler.add_job(send_weekly_digests, CronTrigger(day_of_week="sun", hour=19, minute=0, timezone=tz))
    if os.getenv("BACKUP_ENABLED", "true").lower() not in ("0", "false", "no"):
        # Off-hours by default (03:00) — the daily reminder job above runs at 10:00,
        # and neither should land during a LAN party's peak activity window.
        scheduler.add_job(run_scheduled_backup, CronTrigger(hour=3, minute=0, timezone=tz))
    # The off-site copy (cloud_backup.py), after the local archive; a no-op
    # unless an admin connected a storage and switched it on.
    scheduler.add_job(run_scheduled_cloud_backup, CronTrigger(hour=3, minute=30, timezone=tz))
    # Once, now, in the background: photos stored before 1.5.1 (or brought back
    # by restoring an older backup — the restore restarts the process) get their
    # metadata stripped and a thumbnail; then a locked Souvenir card still on
    # its original photo (a restart during the pass that follows a lock) gets
    # its lighter image. One job, so never two photos decoded at once. A no-op
    # once everything is done.
    scheduler.add_job(_startup_catch_up)
    scheduler.start()
    app.state.scheduler = scheduler

    yield

    scheduler.shutdown(wait=False)


app = FastAPI(title="LAN Party Manager API", version="1.9.1", lifespan=lifespan)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

_raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:3001")
_cors_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router,        prefix="/api/auth",        tags=["Auth"])
app.include_router(users_router,       prefix="/api/users",       tags=["Users"])
app.include_router(expenses_router,    prefix="/api/expenses",    tags=["Expenses"])
app.include_router(tournaments_router, prefix="/api/tournaments", tags=["Tournaments"])
app.include_router(events_router,      prefix="/api/events",      tags=["Events"])
app.include_router(streams_router,     prefix="/api/streams",     tags=["Streams"])
app.include_router(media_router,       prefix="/api/media",       tags=["Media"])
app.include_router(sponsors_router,    prefix="/api/sponsors",    tags=["Sponsors"])
app.include_router(prizes_router,      prefix="/api/prizes",      tags=["Prizes"])
app.include_router(planning_router,    prefix="/api/planning",    tags=["Planning"])
app.include_router(presence_router,    prefix="/api/presence",    tags=["Presence"])
app.include_router(announcements_router, prefix="/api/announcements", tags=["Announcements"])
app.include_router(kiosk_router,       prefix="/api/kiosk",       tags=["Kiosk"])
app.include_router(gear_router,        prefix="/api/gear",        tags=["Gear"])
app.include_router(groceries_router,   prefix="/api/groceries",   tags=["Groceries"])
app.include_router(recap_router,       prefix="/api/recap",       tags=["Recap"])
app.include_router(setup_router,       prefix="/api/setup",       tags=["Setup"])
app.include_router(checklist_router,   prefix="/api/checklist",   tags=["Checklist"])
app.include_router(minigames_router,   prefix="/api/minigames",   tags=["MiniGames"])
app.include_router(games_router,       prefix="/api/games",       tags=["Games"])
app.include_router(settings_router,    prefix="/api/settings",    tags=["Settings"])
app.include_router(activity_router,    prefix="/api/activity",    tags=["Activity"])
app.include_router(chat_router,        prefix="/api/chat",        tags=["Chat"])
app.include_router(trophies_router,    prefix="/api/trophies",    tags=["Trophies"])
app.include_router(lol_router,         prefix="/api/lol",         tags=["LoL"])
app.include_router(gametime_router,    prefix="/api/gametime",    tags=["Game time"])
app.include_router(xp_router,          prefix="/api/xp",          tags=["XP"])
app.include_router(predictions_router, prefix="/api/predictions", tags=["Predictions"])
app.include_router(meals_router,       prefix="/api/meals",       tags=["Meals"])
app.include_router(floorplan_router,   prefix="/api/floorplan",   tags=["Floorplan"])
app.include_router(carpool_router,     prefix="/api/carpool",     tags=["Carpool"])
app.include_router(bingo_router,       prefix="/api/bingo",       tags=["Bingo"])
app.include_router(soundboard_router,  prefix="/api/soundboard",  tags=["Soundboard"])
app.include_router(warmups_router,     prefix="/api/warmups",     tags=["Warmups"])
app.include_router(achievements_router, prefix="/api/achievements", tags=["Achievements"])
app.include_router(cards_router,       prefix="/api/cards",       tags=["Cards"])
app.include_router(quests_router,      prefix="/api/quests",      tags=["Quests"])
app.include_router(tracking_router,    prefix="/api/tracking",    tags=["Tracking"])
app.include_router(push_router,        prefix="/api/push",        tags=["Push"])
app.include_router(servers_router,     prefix="/api/servers",     tags=["Servers"])
app.include_router(merch_router,       prefix="/api/merch",       tags=["Merch"])
# Before the duels: /api/duels/bot/... must never be read as a duel id.
app.include_router(duel_bot_router,    prefix="/api/duels/bot",   tags=["Duels"])
app.include_router(duels_router,       prefix="/api/duels",       tags=["Duels"])
app.include_router(cosmetics_router,   prefix="/api/cosmetics",   tags=["Cosmetics"])
app.include_router(audit_router,       prefix="/api/audit",       tags=["Audit"])
app.include_router(cloud_backup_router, prefix="/api/backup/cloud", tags=["Backup"])
app.include_router(backup_router,      prefix="/api/backup",      tags=["Backup"])

# In Docker production, Nginx serves /uploads directly with strict MIME/CSP headers.
# Local `uvicorn` + `vite dev` sessions can opt in via SERVE_UPLOADS=true so uploaded
# photos, thumbnails, avatars and covers render without a local Nginx container.
if os.getenv("SERVE_UPLOADS", "").lower() in ("1", "true", "yes"):
    from fastapi.staticfiles import StaticFiles
    from uploads import UPLOAD_DIR as _UPLOAD_DIR

    os.makedirs(_UPLOAD_DIR, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=_UPLOAD_DIR), name="uploads")


@app.get("/")
def root():
    return {"status": "LAN Party Manager API is running"}


@app.get("/health")
def health(db: Session = Depends(get_db)):
    """Liveness/readiness probe for Docker's `healthcheck:` (and any external
    monitoring) — actually touches the database rather than just returning a
    static 200, so a locked/corrupted SQLite file is caught as unhealthy too,
    not just "the process is still running"."""
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Database unavailable: {e}")
