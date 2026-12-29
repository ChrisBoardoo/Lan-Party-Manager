"""Monthly contract — XP between two LANs.

Each calendar month (instance timezone) has a contract of up to three
objectives; meeting two of them that month is worth `xp.QUEST_XP`, enough for a
booster. Decided by CrossWax on 2026-10-19
(md/2.features/cards/cards_v2_quetes_presence_echanges.md).

The choice of objectives is stored (MonthlyContract): drawn among the
objectives available that month, the first time anyone looks at it, and kept.
Availability moves — a chat room opens, the next LAN gets created — and a
contract that moved with it would change what's asked mid-month. An
objective's rules are drawn with it too (the minigame's minimum score, since
1.6.0): a rule added later applies from the next contract, never to one under
way. Progress is computed on read from facts other features own, like xp.py:
there is nothing to claim, and nothing to farm beyond the facts.

Once a month is over, its outcome is frozen (freeze_closed_months, 1.6.0): who
met it and each member's progress, stored on the contract and never computed
again. Until then every month was computed on read, past ones included, and a
rule changed in 1.4.1 took back contracts some members had been shown as met
— with XP they had already spent (2026-11-10).
"""
import json
import logging
import secrets
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Dict, List, Optional, Set, Tuple

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from card_trades import accepted_by_member
from database import SessionLocal
from discord_notify import send_discord_message
from event_utils import _instance_tz, local_day_start_utc, local_today
from minigames_registry import GAMES as MINIGAMES, format_score
from models import (
    AppSetting, BlockVote, ChatMessage, EventRSVP, LanEvent, LolMatch, LolMatchPlayer, LolMatchSubmitter,
    MiniGameScore,
    MonthlyContract, ScheduleBlock, WarmUpRSVP, WarmUpSession,
)
from router_settings import get_setting, is_feature_enabled
from xp import CHAT_MIN_CHARS, QUEST_XP, invalidate_ledger

logger = logging.getLogger(__name__)

# Not random.random(): like the boosters, nobody gets to predict the draw.
_rng = secrets.SystemRandom()

# ── Rules: the one place to tune the contract ────────────────────────────────

OBJECTIVES_PER_CONTRACT = 3
# Objectives to meet; fewer when fewer were available that month.
REQUIRED = 2

# What each objective asks for, within the month.
TARGETS = {
    "lol_squad": 5,      # LoL games your own app sent, with another crew member in them
    "minigame": 3,       # mini-game runs that made the leaderboard
    "chat_days": 5,      # days with a Craving Chat message that counts
    "rsvp_next": 1,      # an answer to the next LAN's RSVP
    "planning_vote": 1,  # a vote on a planning slot
    "trade": 1,          # an accepted card trade, either side
    "warmup_join": 2,    # WAN Warmup RSVPs ('in' or 'late') on non-cancelled sessions
}

Window = Tuple[datetime, datetime]

# Since 1.4.1 (D-3 of the 2026-10-20 review, tagged 2026-10-21 21:35 Paris), a
# LoL game counts for a member only when their own app sent it. Before, any
# game with two crew accounts counted for both of them. Progress is computed on
# read, past months included, so applying the rule to older games took back
# contracts members had been shown as met — and the XP some had already spent
# on a booster (found on a prod export, 2026-11-10). Games captured before it
# keep the rule they were played under. Naive UTC, like LolMatch.created_at.
LOL_SENDER_RULE_SINCE = datetime(2026, 10, 21, 19, 35)


# ── Months ────────────────────────────────────────────────────────────────────

def month_key(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def month_days(key: str) -> Tuple[date, date]:
    """(its first day, the first day of the next month)."""
    year, month = (int(part) for part in key.split("-"))
    return date(year, month, 1), date(year + month // 12, month % 12 + 1, 1)


def month_window(db: Session, key: str) -> Window:
    """The month as naive UTC instants, the way the app stores them."""
    first, after = month_days(key)
    return local_day_start_utc(db, first), local_day_start_utc(db, after)


# ── Progress: per member, from the facts ──────────────────────────────────────

def _lol_squad(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Games with at least two crew accounts in them, on the same side or not
    (a crew 1v1 counts as much as a premade) — counted for a member only when
    their own app sent the game (lol_match_submitters): a block typed by hand
    can't fill someone else's objective (D-3 of the 2026-10-20 review). A game
    captured before that rule counts for every crew member in it, as it did
    then (LOL_SENDER_RULE_SINCE)."""
    start, end = window
    crew: Dict[int, Set[int]] = defaultdict(set)
    before_rule: Set[int] = set()
    rows = (
        db.query(LolMatchPlayer.match_id, LolMatchPlayer.user_id, LolMatch.created_at)
        .join(LolMatch, LolMatch.id == LolMatchPlayer.match_id)
        .filter(LolMatch.created_at >= start, LolMatch.created_at < end, LolMatchPlayer.user_id.isnot(None))
        .all()
    )
    for match_id, uid, created_at in rows:
        crew[match_id].add(uid)
        if created_at < LOL_SENDER_RULE_SINCE:
            before_rule.add(match_id)
    sent: Dict[int, Set[int]] = defaultdict(set)
    if crew:
        for match_id, uid in (
            db.query(LolMatchSubmitter.match_id, LolMatchSubmitter.user_id)
            .filter(LolMatchSubmitter.match_id.in_(list(crew)))
            .all()
        ):
            sent[match_id].add(uid)
    games: Counter = Counter()
    for match_id, members in crew.items():
        if len(members) >= 2:
            games.update(members if match_id in before_rule else members & sent[match_id])
    return games


def _minigame(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Runs that made the leaderboard (a rejected submission stores no score)
    and, when the objective was drawn with minimums (since 1.6.0, D-4 of the
    2026-10-20 review), reached their game's: three runs at 0 s, sent in a
    second, no longer fill it. A game without a minimum counts every run; a
    contract drawn before keeps the rule it was drawn with."""
    start, end = window
    query = db.query(MiniGameScore.user_id, func.count()).filter(
        MiniGameScore.created_at >= start, MiniGameScore.created_at < end,
    )
    minimums = {game: int(n) for game, n in (objective.get("min_score") or {}).items()}
    if minimums:
        query = query.filter(or_(
            MiniGameScore.game.notin_(list(minimums)),
            *[and_(MiniGameScore.game == game, MiniGameScore.score >= n) for game, n in minimums.items()],
        ))
    return dict(query.group_by(MiniGameScore.user_id).all())


def _chat_days(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Local days with a message that xp.py would count: three characters or
    more, and not the author's previous message again."""
    start, end = window
    tz = _instance_tz(db)
    rows = (
        db.query(ChatMessage.user_id, ChatMessage.created_at, ChatMessage.content)
        .filter(ChatMessage.created_at >= start, ChatMessage.created_at < end)
        .order_by(ChatMessage.user_id, ChatMessage.created_at, ChatMessage.id)
        .all()
    )
    days: Dict[int, Set[date]] = defaultdict(set)
    previous: Dict[int, str] = {}
    for uid, at, content in rows:
        text = " ".join((content or "").split()).casefold()
        repeated = previous.get(uid) == text
        previous[uid] = text
        if len(text) < CHAT_MIN_CHARS or repeated:
            continue
        days[uid].add(at.replace(tzinfo=timezone.utc).astimezone(tz).date())
    return {uid: len(d) for uid, d in days.items()}


def _rsvp_next(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Anyone with an answer for that LAN, given during the month or before
    (someone who answered long ago meets it from day one). An answer given
    after the month doesn't fill that month's contract after the fact. An
    answer is never deleted, only changed: `created_at` is the first one."""
    _, end = window
    rows = (
        db.query(EventRSVP.user_id)
        .filter(
            EventRSVP.event_id == objective.get("event_id"),
            or_(EventRSVP.created_at.is_(None), EventRSVP.created_at < end),
        )
        .all()
    )
    return {uid: 1 for (uid,) in rows}


def _planning_vote(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Answers given during the month, "I'm in" or "can't make it" alike (and
    the hour votes of the heatmap before 1.6.0). Counted by `created_at`: an
    answer left stale by a move stays counted, it was given."""
    start, end = window
    return dict(
        db.query(BlockVote.user_id, func.count())
        .filter(BlockVote.created_at >= start, BlockVote.created_at < end)
        .group_by(BlockVote.user_id)
        .all()
    )


def _trade(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """Card trades accepted during the month, counted for both sides. Since
    1.6.0 a round trip doesn't count (card_trades.accepted_by_member)."""
    return accepted_by_member(db, *window)


def _warmup_join(db: Session, window: Window, objective: dict) -> Dict[int, int]:
    """WAN Warmup RSVPs ('in' or 'late') on non-cancelled sessions within the month."""
    start, end = window
    return dict(
        db.query(WarmUpRSVP.user_id, func.count(WarmUpRSVP.id))
        .join(WarmUpSession, WarmUpSession.id == WarmUpRSVP.session_id)
        .filter(
            WarmUpSession.status != "cancelled",
            WarmUpSession.starts_at >= start,
            WarmUpSession.starts_at < end,
            WarmUpRSVP.status.in_(("in", "late")),
        )
        .group_by(WarmUpRSVP.user_id)
        .all()
    )


# ── Availability: what can be asked this month ────────────────────────────────
# Each returns the objective's extra parameters ({} for none), or None when it
# can't be asked. Checked once, when the month's contract is drawn.

def _offer_lol_squad(db: Session, today: date) -> Optional[dict]:
    return {} if is_feature_enabled(db, "lol_stats") else None


def _offer_minigame(db: Session, today: date) -> Optional[dict]:
    """With each enabled game's minimum score as it is today (the registry's
    contract_min_score), kept with the contract."""
    if not is_feature_enabled(db, "minigames"):
        return None
    minimums = {
        slug: spec.contract_min_score
        for slug, spec in MINIGAMES.items()
        if spec.contract_min_score and (not spec.requires_feature or is_feature_enabled(db, spec.requires_feature))
    }
    return {"min_score": minimums} if minimums else {}


def _offer_chat_days(db: Session, today: date) -> Optional[dict]:
    """Since 1.6.0 the chat is one thread, open all year once the crew has a
    LAN (router_chat.py): asked when the month has enough days left."""
    if not is_feature_enabled(db, "craving_chat") or db.query(LanEvent.id).first() is None:
        return None
    _, after = month_days(month_key(today))
    return {} if (after - today).days >= TARGETS["chat_days"] else None


def _offer_rsvp_next(db: Session, today: date) -> Optional[dict]:
    """The next LAN, asked once per LAN: a member who answered long ago meets
    it from day one, which is fine once, not every month."""
    upcoming = (
        db.query(LanEvent)
        .filter(LanEvent.start_date > today)
        .order_by(LanEvent.start_date, LanEvent.id)
        .first()
    )
    if upcoming is None:
        return None
    for contract in db.query(MonthlyContract).all():
        if any(o["code"] == "rsvp_next" and o.get("event_id") == upcoming.id for o in objectives(contract)):
            return None
    return {"event_id": upcoming.id}


def _offer_planning_vote(db: Session, today: date) -> Optional[dict]:
    """Only while a slot of a LAN to come (or under way) is up for a vote. A
    proposal without a time (from before 1.6.0, "to place") can't be answered
    until someone places it on the calendar, so it doesn't count."""
    if not is_feature_enabled(db, "planning"):
        return None
    slot = (
        db.query(ScheduleBlock.id)
        .join(LanEvent, LanEvent.id == ScheduleBlock.event_id)
        .filter(
            ScheduleBlock.status == "proposed",
            ScheduleBlock.proposed_start.isnot(None),
            ScheduleBlock.proposed_end.isnot(None),
            LanEvent.end_date >= today,
        )
        .first()
    )
    return {} if slot else None


def _offer_trade(db: Session, today: date) -> Optional[dict]:
    return {} if is_feature_enabled(db, "cards_trading") else None


def _offer_warmup_join(db: Session, today: date) -> Optional[dict]:
    return {} if is_feature_enabled(db, "warmups") else None


# code → (availability, progress). The codes are i18n keys on the frontend
# (`quests.objective.<code>`).
CATALOGUE: Dict[str, Tuple[Callable[[Session, date], Optional[dict]], Callable[[Session, Window, dict], Dict[int, int]]]] = {
    "lol_squad": (_offer_lol_squad, _lol_squad),
    "minigame": (_offer_minigame, _minigame),
    "chat_days": (_offer_chat_days, _chat_days),
    "rsvp_next": (_offer_rsvp_next, _rsvp_next),
    "planning_vote": (_offer_planning_vote, _planning_vote),
    "trade": (_offer_trade, _trade),
    "warmup_join": (_offer_warmup_join, _warmup_join),
}


# ── The contract ──────────────────────────────────────────────────────────────

def objectives(contract: Optional[MonthlyContract]) -> List[dict]:
    if contract is None:
        return []
    try:
        drawn = json.loads(contract.objectives)
    except ValueError:
        return []
    return [o for o in drawn if isinstance(o, dict) and o.get("code") in CATALOGUE]


def _draw(db: Session, today: date) -> List[dict]:
    """Up to three of the objectives available, at random — the ones last
    month didn't ask first, so two months in a row differ when they can."""
    first, _ = month_days(month_key(today))
    asked_last_month = {o["code"] for o in objectives(db.get(MonthlyContract, month_key(first - timedelta(days=1))))}
    offered = []
    for code, (offer, _progress) in CATALOGUE.items():
        params = offer(db, today)
        if params is not None:
            offered.append({"code": code, "target": TARGETS[code], **params})
    fresh = [o for o in offered if o["code"] not in asked_last_month]
    again = [o for o in offered if o["code"] in asked_last_month]
    _rng.shuffle(fresh)
    _rng.shuffle(again)
    return (fresh + again)[:OBJECTIVES_PER_CONTRACT]


def current_contract(db: Session, today: Optional[date] = None) -> MonthlyContract:
    """This month's contract, drawn if nobody has looked at it yet. The caller
    commits; two first looks at once race on the primary key — the route rolls
    back and runs it again, which then finds the winner's draw."""
    today = today or local_today(db)
    key = month_key(today)
    contract = db.get(MonthlyContract, key)
    if contract is None:
        drawn = _draw(db, today)
        contract = MonthlyContract(month=key, objectives=json.dumps(drawn), required=min(REQUIRED, len(drawn)))
        db.add(contract)
        db.flush()
    return contract


def _progress(db: Session, contract: MonthlyContract) -> List[Tuple[dict, Dict[int, int]]]:
    window = month_window(db, contract.month)
    return [(o, CATALOGUE[o["code"]][1](db, window, o)) for o in objectives(contract)]


Outcome = Tuple[Set[int], Dict[int, Dict[str, int]]]  # (who met it, progress per member and objective)


def _live(db: Session, contract: MonthlyContract) -> Outcome:
    """Computed from the facts now. Progress is capped at each target."""
    progress: Dict[int, Dict[str, int]] = defaultdict(dict)
    drawn = _progress(db, contract)
    for objective, counts in drawn:
        for uid, n in counts.items():
            if uid is not None and n > 0:
                progress[uid][objective["code"]] = min(n, objective["target"])
    met: Set[int] = set()
    if contract.required > 0:
        for uid, done in progress.items():
            if sum(done.get(o["code"], 0) >= o["target"] for o, _ in drawn) >= contract.required:
                met.add(uid)
    return met, dict(progress)


def _frozen(contract: MonthlyContract) -> Optional[Outcome]:
    if contract.results is None:
        return None
    try:
        data = json.loads(contract.results)
        return {int(uid) for uid in data["met"]}, {int(uid): dict(p) for uid, p in data["progress"].items()}
    except (ValueError, KeyError, TypeError, AttributeError):
        logger.error("Monthly contract %s: unreadable frozen results, computed from the facts", contract.month)
        return None


def _outcome(db: Session, contract: MonthlyContract) -> Outcome:
    """A closed month's frozen outcome; the facts for the month under way (or
    a closed month the daily job hasn't frozen yet: minutes after midnight)."""
    return _frozen(contract) or _live(db, contract)


def contracts_met(db: Session) -> Dict[int, int]:
    """How many monthly contracts each member has met — xp.py pays for them.
    The month under way counts as soon as it's met."""
    met: Counter = Counter()
    for contract in db.query(MonthlyContract).all():
        met.update(_outcome(db, contract)[0])
    return dict(met)


def freeze_closed_months() -> int:
    """Freeze the outcome of every month that's over and not frozen yet.
    Scheduled each day at 00:05 (instance timezone) and run once at startup
    (main.py), in its own session; never raises. Returns how many it froze.
    The UPDATE only takes a month still unfrozen: two runs at once (startup
    and the daily job) can't overwrite one another."""
    db = SessionLocal()
    try:
        today = local_today(db)
        frozen = 0
        for contract in db.query(MonthlyContract).filter(MonthlyContract.results.is_(None)).all():
            if today < month_days(contract.month)[1]:
                continue  # under way
            met, progress = _live(db, contract)
            results = json.dumps({
                "met": sorted(met),
                "progress": {str(uid): progress[uid] for uid in sorted(progress)},
            })
            frozen += db.query(MonthlyContract).filter(
                MonthlyContract.month == contract.month, MonthlyContract.results.is_(None),
            ).update({"results": results, "closed_at": datetime.utcnow()}, synchronize_session=False)
        db.commit()
        if frozen:
            invalidate_ledger()
            logger.info("Monthly contracts: %d closed month(s) frozen", frozen)
            import achievements
            from models import User

            met_ids: set[int] = set()
            for mc in db.query(MonthlyContract).filter(MonthlyContract.closed_at.isnot(None)).all():
                try:
                    data = json.loads(mc.results) if mc.results else {}
                    met_ids.update(int(uid) for uid in (data.get("met") or []))
                except (ValueError, TypeError):
                    pass
            if met_ids:
                for u in db.query(User).filter(User.id.in_(met_ids)).all():
                    achievements.sync_user_achievements(db, u, notify=True)
                db.commit()
        return frozen
    except Exception:
        db.rollback()
        logger.exception("Freezing the closed months' contracts failed")
        return 0
    finally:
        db.close()


def _min_runs(objective: dict) -> List[dict]:
    """The minimum score each game's run needs, as players read it."""
    runs = []
    for slug, n in (objective.get("min_score") or {}).items():
        spec = MINIGAMES.get(slug)
        if spec is not None:
            runs.append({"game": spec.title or slug, "score": format_score(spec, int(n))})
    return runs


def contract_view(db: Session, contract: MonthlyContract, user_id: int, today: Optional[date] = None) -> dict:
    """The contract as one member sees it, with their progress."""
    today = today or local_today(db)
    _, after = month_days(contract.month)
    mine = _outcome(db, contract)[1].get(user_id, {})
    items = []
    for objective in objectives(contract):
        n = mine.get(objective["code"], 0)
        item = {
            "code": objective["code"],
            "target": objective["target"],
            "progress": min(n, objective["target"]),
            "done": n >= objective["target"],
            "min_runs": _min_runs(objective),
        }
        if objective.get("event_id"):
            event = db.get(LanEvent, objective["event_id"])
            item["event_title"] = event.title if event else None
        items.append(item)
    return {
        "month": contract.month,
        "ends_on": after - timedelta(days=1),
        "days_left": max((after - today).days, 0),
        "required": contract.required,
        "xp": QUEST_XP,
        "done": contract.required > 0 and sum(i["done"] for i in items) >= contract.required,
        "objectives": items,
    }


# ── The announcement on the 1st ───────────────────────────────────────────────

ANNOUNCED_KEY = "quests_announced_month"  # internal, not an admin setting
FR_MONTHS = (
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
)
DISCORD_LINES = {
    "lol_squad": "Joue {target} parties de LoL avec la crew",
    "minigame": "Joue {target} parties de mini-jeu (comptées au classement)",
    "chat_days": "Parle sur le Craving Chat {target} jours différents",
    "rsvp_next": "Réponds à l'inscription de {event}",
    "planning_vote": "Vote dans le planning",
    "trade": "Fais {target} échange(s) de cartes",
}


def announcement(db: Session, contract: MonthlyContract) -> str:
    """The Discord post, in French (the crew's) with one line of English."""
    drawn = objectives(contract)
    year, month = contract.month.split("-")
    n, required = len(drawn), contract.required
    goal = f"{required} objectif{'s' if required > 1 else ''} sur {n}"
    lines = [f"📜 **Contrat du mois · {FR_MONTHS[int(month) - 1]} {year}** — remplis {goal} : +{QUEST_XP} XP, "
             "de quoi s'offrir un booster."]
    for o in drawn:
        event = db.get(LanEvent, o["event_id"]) if o.get("event_id") else None
        line = DISCORD_LINES.get(o["code"])
        if line is None:  # never a lost announcement over one missing line
            logger.error("No Discord line for the contract objective %r", o["code"])
            continue
        line = line.format(target=o["target"], event=event.title if event else "la prochaine LAN")
        runs = _min_runs(o)
        if runs:
            line += " — une partie compte à partir de " + ", ".join(f"{r['score']} ({r['game']})" for r in runs)
        lines.append("• " + line)
    lines.append(f"_Monthly contract: meet {required} of {n} objectives this month for +{QUEST_XP} XP._")
    base_url = (get_setting(db, "app_base_url") or "").rstrip("/")
    if base_url:
        lines.append(base_url)
    return "\n".join(lines)


def announce_monthly_contract() -> None:
    """Scheduled job, the 1st of the month: draw the month's contract if nobody
    has yet, and post it on Discord, once a month. Opens its own session, like
    the reminders."""
    db = SessionLocal()
    try:
        if not is_feature_enabled(db, "quests"):
            return
        contract = current_contract(db)
        if not objectives(contract) or get_setting(db, ANNOUNCED_KEY) == contract.month:
            db.commit()
            return
        row = db.query(AppSetting).filter(AppSetting.key == ANNOUNCED_KEY).first()
        if row:
            row.value = contract.month
        else:
            db.add(AppSetting(key=ANNOUNCED_KEY, value=contract.month))
        # Recorded before posting: a crash may skip a post, never send one twice.
        db.commit()
        send_discord_message(db, announcement(db, contract))
    except Exception:
        logger.exception("Monthly contract announcement failed")
        db.rollback()
    finally:
        db.close()
