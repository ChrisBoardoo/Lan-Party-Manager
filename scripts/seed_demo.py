#!/usr/bin/env python3
"""Seed a fresh LAN Party Manager SQLite database with realistic demo data.

Creates an 8-player fictional crew (Nova, Mizu, Rekt, Pablo, Kira, Vex, Sora,
Taco), two LAN editions (one completed, one upcoming), pro-rata treasury
expenses, BO3 tournaments, calendar planning, gear, groceries, game servers,
Craving Chat messages + timed poll, trophies, Chess bot Elo ratings, and
multi-LAN League of Legends matches so SC2-style evolution curves work right
out of the box.

Safety: refuses to run if the database already contains users, unless --force
is passed (never run --force against a production database!).

Usage (local):
    python scripts/seed_demo.py --db sqlite:///./backend/data/lanparty.db

Usage (inside Docker container):
    docker compose exec backend python /app/scripts/seed_demo.py
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Seed a fresh LPM database with demo data.")
    p.add_argument(
        "--db",
        default=os.getenv("DATABASE_URL", ""),
        help="SQLAlchemy DATABASE_URL (default: env DATABASE_URL or sqlite:///./backend/data/lanparty.db)",
    )
    p.add_argument(
        "--password",
        default="lanparty-demo",
        help="Password set on every demo account (default: lanparty-demo)",
    )
    p.add_argument(
        "--force",
        action="store_true",
        help="Delete existing rows and re-seed (DANGEROUS: test/demo databases only)",
    )
    return p.parse_args()


def main() -> int:
    args = parse_args()
    db_url = args.db or f"sqlite:///{(BACKEND_DIR / 'data' / 'lanparty.db').as_posix()}"
    os.environ["DATABASE_URL"] = db_url
    # Avoid touching production secret_key when invoked standalone
    os.environ.setdefault("SECRET_KEY", "demo-seed-ephemeral-signing-key-32chars!")

    from sqlalchemy import create_engine, inspect
    from sqlalchemy.orm import sessionmaker

    import auth
    import models
    from database import Base

    connect_args = {"check_same_thread": False} if db_url.startswith("sqlite") else {}
    engine = create_engine(db_url, connect_args=connect_args)

    insp = inspect(engine)
    if not insp.has_table("users"):
        Base.metadata.create_all(bind=engine)

    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = Session()

    try:
        existing = db.query(models.User).count()
        if existing > 0:
            if not args.force:
                print(
                    f"Refusing to seed: database already has {existing} user(s). "
                    "Pass --force on a throwaway demo DB to wipe and re-seed.",
                    file=sys.stderr,
                )
                return 1
            Base.metadata.drop_all(bind=engine)
            Base.metadata.create_all(bind=engine)

        now = datetime.utcnow()
        today = date.today()
        pw_hash = auth.get_password_hash(args.password)

        # ── 1. Feature flags ───────────────────────────────────────────────────
        demo_flags = {
            "craving_chat_enabled": "true",
            "planning_enabled": "true",
            "planning_default_can_propose": "true",
            "planning_default_can_vote": "true",
            "gear_enabled": "true",
            "groceries_enabled": "true",
            "checklist_enabled": "true",
            "kiosk_enabled": "true",
            "kiosk_live_drop_enabled": "true",
            "recap_enabled": "true",
            "setup_enabled": "true",
            "trophies_enabled": "true",
            "lol_stats_enabled": "true",
            "xp_enabled": "true",
            "quests_enabled": "true",
            "cards_enabled": "true",
            "cards_trading_enabled": "true",
            "cards_recycling_enabled": "true",
            "avatar_frames_enabled": "true",
            "duels_enabled": "true",
            "minigames_enabled": "true",
            "games_enabled": "true",
            "servers_enabled": "true",
            "prizes_enabled": "true",
            "sponsors_enabled": "true",
            "cards_since": (today - timedelta(days=120)).isoformat(),
        }
        for key, value in demo_flags.items():
            db.add(models.AppSetting(key=key, value=value))

        # ── 2. Crew (8 fictional members) ──────────────────────────────────────
        crew_specs = [
            ("Nova", "nova@demo.local", "admin", True, True, "holo", "M", 1),
            ("Mizu", "mizu@demo.local", "treasurer", True, False, "gold", "L", 2),
            ("Rekt", "rekt@demo.local", "user", False, True, "rainbow", "L", 3),
            ("Pablo", "pablo@demo.local", "user", True, False, None, "XL", 25),
            ("Kira", "kira@demo.local", "user", False, False, None, "S", 90),
            ("Vex", "vex@demo.local", "user", False, False, None, "M", 180),
            ("Sora", "sora@demo.local", "user", True, False, None, "M", 360),
            ("Taco", "taco@demo.local", "user", False, False, None, "L", 720),
        ]
        users: dict[str, models.User] = {}
        for name, email, role, chef, org, frame, size, seen_mins in crew_specs:
            u = models.User(
                username=name,
                email=email,
                hashed_password=pw_hash,
                role=role,
                is_meal_prep_volunteer=chef,
                is_tournament_organizer=org,
                profile_complete=True,
                is_active=True,
                clothing_size=size,
                avatar_frame=frame,
                riot_id=f"{name}#LAN1",
                riot_id_key=f"{name.lower()}#lan1",
                last_seen=now - timedelta(minutes=seen_mins),
            )
            db.add(u)
            users[name] = u
        db.flush()

        # ── 3. Two LAN Events (one completed, one upcoming) ───────────────────
        past_start = today - timedelta(days=95)
        past_end = past_start + timedelta(days=3)
        past_lan = models.LanEvent(
            title="Autumn LAN VI",
            description="Four days of brackets, late-night ARAMs and homemade burgers.",
            location="The Barn — Demo Venue",
            start_date=past_start,
            end_date=past_end,
            capacity=10,
            created_by=users["Nova"].id,
        )

        next_start = today + timedelta(days=18)
        next_end = next_start + timedelta(days=3)
        next_lan = models.LanEvent(
            title="Spring LAN VII",
            description="Bring your rig, a power strip and your best excuses.",
            location="The Barn — Demo Venue",
            start_date=next_start,
            end_date=next_end,
            capacity=10,
            created_by=users["Nova"].id,
        )
        db.add_all([past_lan, next_lan])
        db.flush()

        db.add(
            models.EventInvite(
                event_id=next_lan.id,
                code="DEMOLAN7",
                created_by=users["Nova"].id,
            )
        )

        # RSVPs with varied stay lengths on next_lan so pro-rata split shines
        stay_offsets = {
            "Nova": (0, 3),   # 3 nights
            "Mizu": (0, 3),   # 3 nights
            "Rekt": (0, 3),   # 3 nights
            "Pablo": (0, 2),  # 2 nights
            "Kira": (1, 3),   # 2 nights
            "Vex": (1, 3),    # 2 nights
            "Sora": (1, 2),   # 1 night
            "Taco": (0, 3),   # 3 nights
        }
        for name, (a_off, d_off) in stay_offsets.items():
            db.add(
                models.EventRSVP(
                    event_id=past_lan.id,
                    user_id=users[name].id,
                    status="in",
                    arrival_date=past_start,
                    departure_date=past_end,
                )
            )
            db.add(
                models.EventRSVP(
                    event_id=next_lan.id,
                    user_id=users[name].id,
                    status="in" if name != "Taco" else "out",
                    arrival_date=next_start + timedelta(days=a_off) if name != "Taco" else None,
                    departure_date=next_start + timedelta(days=d_off) if name != "Taco" else None,
                )
            )

        # ── 4. Treasury Expenses (pro-rata demo) ──────────────────────────────
        db.add_all(
            [
                models.Expense(
                    description="Venue rent (weekend)",
                    amount=420.0,
                    category="venue",
                    date=next_start - timedelta(days=5),
                    created_by=users["Mizu"].id,
                    paid_by=users["Nova"].id,
                    event_id=next_lan.id,
                ),
                models.Expense(
                    description="Supermarket run & drinks",
                    amount=184.5,
                    category="food",
                    date=next_start - timedelta(days=1),
                    created_by=users["Mizu"].id,
                    paid_by=users["Mizu"].id,
                    event_id=next_lan.id,
                ),
                models.Expense(
                    description="Friday night pizzas",
                    amount=96.0,
                    category="food",
                    date=next_start,
                    created_by=users["Mizu"].id,
                    paid_by=users["Pablo"].id,
                    event_id=next_lan.id,
                ),
                models.Expense(
                    description="Autumn LAN VI — Venue & groceries",
                    amount=560.0,
                    category="venue",
                    date=past_start,
                    created_by=users["Mizu"].id,
                    paid_by=users["Mizu"].id,
                    event_id=past_lan.id,
                ),
            ]
        )

        # ── 5. Announcement, Gear, Groceries, Planning, Games & Servers ───────
        db.add(
            models.Announcement(
                message="BYO chair & 5m Ethernet cable — doors open Friday at 18:00!",
                level="info",
                event_id=next_lan.id,
                created_by=users["Nova"].id,
                expires_at=now + timedelta(days=30),
            )
        )

        db.add_all(
            [
                models.GearItem(
                    event_id=next_lan.id,
                    name="24-port Gigabit Switch",
                    category="network",
                    quantity=1,
                    pledged_by=users["Nova"].id,
                    is_request=False,
                    created_by=users["Nova"].id,
                ),
                models.GearItem(
                    event_id=next_lan.id,
                    name="1080p Projector + HDMI cable",
                    category="display",
                    quantity=1,
                    pledged_by=users["Rekt"].id,
                    is_request=False,
                    created_by=users["Rekt"].id,
                ),
                models.GearItem(
                    event_id=next_lan.id,
                    name="Extra 6-socket power strip",
                    category="power",
                    quantity=2,
                    pledged_by=None,
                    is_request=True,
                    created_by=users["Nova"].id,
                ),
            ]
        )

        db.add_all(
            [
                models.GroceryItem(
                    event_id=next_lan.id,
                    category="Drinks",
                    name="Sparkling water & sodas",
                    quantity="3 packs",
                    assigned_to=users["Mizu"].id,
                    is_bought=True,
                    created_by=users["Mizu"].id,
                ),
                models.GroceryItem(
                    event_id=next_lan.id,
                    category="Dinner",
                    name="Burger buns & patties",
                    quantity="16",
                    assigned_to=users["Sora"].id,
                    is_bought=False,
                    created_by=users["Nova"].id,
                ),
                models.GroceryItem(
                    event_id=next_lan.id,
                    category="Breakfast",
                    name="Coffee beans & croissants",
                    quantity="2 kg",
                    assigned_to=None,
                    is_bought=False,
                    created_by=users["Pablo"].id,
                ),
            ]
        )

        # Games catalog + shared libraries (so Random Game Picker works)
        game_specs = [
            ("Counter-Strike 2", "Tactical FPS", 10),
            ("Rocket League", "Sports", 8),
            ("League of Legends", "MOBA", 10),
            ("Trackmania", "Racing", 16),
            ("Valheim", "Survival Co-op", 10),
            ("Age of Empires II: DE", "RTS", 8),
        ]
        games: dict[str, models.Game] = {}
        for gname, genre, max_p in game_specs:
            g = models.Game(name=gname, genre=genre, default_max_players=max_p, is_custom=False)
            db.add(g)
            games[gname] = g
        db.flush()

        for uname, u in users.items():
            for gname, g in games.items():
                if uname == "Sora" and gname == "Valheim":
                    continue  # leave 1 missing player so "missing 1" picker mode shines
                db.add(
                    models.UserGameLibrary(
                        user_id=u.id,
                        game_id=g.id,
                        is_favorite=gname in ("Counter-Strike 2", "Rocket League"),
                    )
                )

        db.add_all(
            [
                models.GameServer(
                    game_id=games["Counter-Strike 2"].id,
                    name="CS2 Crew 5v5",
                    address="192.168.10.50",
                    port=27015,
                    password="lanparty",
                    steam_join=True,
                    event_id=next_lan.id,
                ),
                models.GameServer(
                    game_id=games["Valheim"].id,
                    name="Valheim Dedicated",
                    address="192.168.10.50",
                    port=2456,
                    password="odin",
                    steam_join=True,
                    event_id=next_lan.id,
                ),
            ]
        )

        # Calendar planning slots
        slot1_start = datetime.combine(next_start, datetime.min.time()) + timedelta(hours=21)
        slot2_start = datetime.combine(next_start + timedelta(days=1), datetime.min.time()) + timedelta(hours=15)
        slot3_start = datetime.combine(next_start + timedelta(days=1), datetime.min.time()) + timedelta(hours=21)
        b1 = models.ScheduleBlock(
            event_id=next_lan.id,
            game="Counter-Strike 2 — Warm-up",
            proposed_start=slot1_start,
            proposed_end=slot1_start + timedelta(hours=2),
            status="locked",
            locked_start=slot1_start,
            locked_end=slot1_start + timedelta(hours=2),
            color="tangerine",
            created_by=users["Nova"].id,
        )
        b2 = models.ScheduleBlock(
            event_id=next_lan.id,
            game="Rocket League — 2v2 Bracket",
            proposed_start=slot2_start,
            proposed_end=slot2_start + timedelta(hours=2, minutes=30),
            status="locked",
            locked_start=slot2_start,
            locked_end=slot2_start + timedelta(hours=2, minutes=30),
            color="peacock",
            created_by=users["Rekt"].id,
        )
        b3 = models.ScheduleBlock(
            event_id=next_lan.id,
            game="Age of Empires II — 4v4 Regicide",
            proposed_start=slot3_start,
            proposed_end=slot3_start + timedelta(hours=2),
            status="proposed",
            color="sage",
            created_by=users["Pablo"].id,
        )
        db.add_all([b1, b2, b3])
        db.flush()

        for uname in ("Nova", "Mizu", "Rekt", "Pablo", "Kira"):
            db.add(
                models.BlockVote(
                    block_id=b3.id,
                    user_id=users[uname].id,
                    slot_start=slot3_start,
                    available=uname != "Kira",
                )
            )

        # ── 6. Tournaments (1 completed BO3, 1 live BO3 final) ────────────────
        t_past = models.Tournament(
            game_name="Counter-Strike 2",
            game_id=games["Counter-Strike 2"].id,
            bracket_type="single_elimination",
            event_type="team",
            organizer_id=users["Nova"].id,
            event_id=past_lan.id,
            status="completed",
            max_team_size=2,
            best_of=3,
            final_best_of=3,
        )
        db.add(t_past)
        db.flush()

        past_teams = []
        for tname, (m1, m2), color in [
            ("TILT", ("Nova", "Mizu"), "#FF3D00"),
            ("PIXEL", ("Rekt", "Pablo"), "#38BDF8"),
            ("NEON", ("Kira", "Vex"), "#4ADE80"),
            ("APEX", ("Sora", "Taco"), "#FBBF24"),
        ]:
            tm = models.Team(tournament_id=t_past.id, team_name=tname, color=color)
            db.add(tm)
            db.flush()
            db.add_all(
                [
                    models.TeamMember(team_id=tm.id, player_name=m1, user_id=users[m1].id),
                    models.TeamMember(team_id=tm.id, player_name=m2, user_id=users[m2].id),
                ]
            )
            past_teams.append(tm)

        m_sf1 = models.Match(
            tournament_id=t_past.id,
            round="Semifinals",
            round_number=1,
            match_number=1,
            team_a_id=past_teams[0].id,
            team_b_id=past_teams[2].id,
            score_a=2,
            score_b=0,
            winner_id=past_teams[0].id,
            status="completed",
            best_of=3,
            played_at=datetime.combine(past_start + timedelta(days=1), datetime.min.time()) + timedelta(hours=20),
        )
        m_sf2 = models.Match(
            tournament_id=t_past.id,
            round="Semifinals",
            round_number=1,
            match_number=2,
            team_a_id=past_teams[1].id,
            team_b_id=past_teams[3].id,
            score_a=2,
            score_b=1,
            winner_id=past_teams[1].id,
            status="completed",
            best_of=3,
            played_at=datetime.combine(past_start + timedelta(days=1), datetime.min.time()) + timedelta(hours=21),
        )
        m_fin = models.Match(
            tournament_id=t_past.id,
            round="Final",
            round_number=2,
            match_number=1,
            team_a_id=past_teams[0].id,
            team_b_id=past_teams[1].id,
            score_a=2,
            score_b=1,
            winner_id=past_teams[0].id,
            status="completed",
            best_of=3,
            played_at=datetime.combine(past_start + timedelta(days=2), datetime.min.time()) + timedelta(hours=22),
        )
        db.add_all([m_sf1, m_sf2, m_fin])
        db.flush()
        db.add_all(
            [
                models.MatchGame(match_id=m_fin.id, game_number=1, winner_team_id=past_teams[0].id, points_a=13, points_b=9),
                models.MatchGame(match_id=m_fin.id, game_number=2, winner_team_id=past_teams[1].id, points_a=10, points_b=13),
                models.MatchGame(match_id=m_fin.id, game_number=3, winner_team_id=past_teams[0].id, points_a=13, points_b=11),
            ]
        )

        # ── 7. Craving Chat + Reactions + Timed Express Poll ──────────────────
        c1 = models.ChatMessage(
            event_id=next_lan.id,
            user_id=users["Nova"].id,
            content="Spring LAN VII is 18 days away — check your stay dates so Mizu can lock the pro-rata!",
            created_at=now - timedelta(hours=5),
            updated_at=now - timedelta(hours=5),
        )
        c2 = models.ChatMessage(
            event_id=next_lan.id,
            user_id=users["Mizu"].id,
            content="Switch & projector are confirmed. Still looking for 2 extra power strips in Gear.",
            created_at=now - timedelta(hours=3),
            updated_at=now - timedelta(hours=3),
        )
        c3 = models.ChatMessage(
            event_id=next_lan.id,
            user_id=users["Rekt"].id,
            content="Warm-up game tonight at 21:00?",
            created_at=now - timedelta(minutes=25),
            updated_at=now - timedelta(minutes=25),
            poll_expires_at=now + timedelta(hours=2),
        )
        db.add_all([c1, c2, c3])
        db.flush()
        next_lan.pinned_message_id = c1.id

        for uname, emoji in [("Mizu", "🔥"), ("Rekt", "🔥"), ("Pablo", "👍"), ("Kira", "🎉")]:
            db.add(models.ChatMessageReaction(message_id=c1.id, user_id=users[uname].id, emoji=emoji))

        opt1 = models.ChatPollOption(message_id=c3.id, position=0, label="Counter-Strike 2")
        opt2 = models.ChatPollOption(message_id=c3.id, position=1, label="Rocket League")
        opt3 = models.ChatPollOption(message_id=c3.id, position=2, label="Trackmania")
        db.add_all([opt1, opt2, opt3])
        db.flush()
        for uname, opt in [("Nova", opt1), ("Mizu", opt1), ("Rekt", opt1), ("Pablo", opt2), ("Kira", opt2), ("Vex", opt3)]:
            db.add(models.ChatPollVote(message_id=c3.id, option_id=opt.id, user_id=users[uname].id))

        # ── 8. Trophies Cabinet & Past Winners ────────────────────────────────
        tr_mvp = models.Trophy(name="MVP of the LAN", emoji="🏆", description="Most decisive player of the weekend.", created_by=users["Nova"].id)
        tr_chef = models.Trophy(name="Master Chef", emoji="🍔", description="Kept the crew fed past midnight.", created_by=users["Nova"].id)
        tr_salt = models.Trophy(name="Golden Rage-Quit", emoji="💀", description="Most memorable desk slam.", created_by=users["Nova"].id)
        db.add_all([tr_mvp, tr_chef, tr_salt])
        db.flush()

        for tr, winner_name, citation in [
            (tr_mvp, "Nova", "Carried the CS2 final 13-11 on map 3"),
            (tr_chef, "Sora", "Legendary Saturday night smash burgers"),
            (tr_salt, "Rekt", "Uninstalled Rocket League for 14 minutes"),
        ]:
            et = models.EventTrophy(
                event_id=past_lan.id,
                trophy_id=tr.id,
                mode="vote",
                status="revealed",
                revealed_at=datetime.combine(past_end, datetime.min.time()) + timedelta(hours=14),
            )
            db.add(et)
            db.flush()
            db.add(
                models.EventTrophyWinner(
                    event_trophy_id=et.id,
                    user_id=users[winner_name].id,
                    citation=citation,
                    vote_count=5,
                )
            )

        # ── 9. League of Legends Matches (for SC2-style Evolution Curves!) ────
        lol_series = [
            # (event, days_ago, duration_s, [(user, champ, win, k, d, a, dmg), ...])
            (past_lan, 95, 1920, [("Nova", "Ahri", True, 9, 3, 11, 26400), ("Mizu", "LeeSin", True, 7, 4, 14, 18900), ("Rekt", "Jinx", True, 12, 5, 8, 34200), ("Pablo", "Thresh", True, 1, 4, 21, 7800)]),
            (past_lan, 94, 2140, [("Nova", "Orianna", False, 5, 6, 9, 22100), ("Mizu", "Vi", False, 4, 7, 8, 15200), ("Rekt", "Ezreal", False, 8, 5, 6, 29500), ("Pablo", "Leona", False, 2, 8, 12, 8400)]),
            (past_lan, 94, 1780, [("Nova", "Sylas", True, 11, 4, 7, 28900), ("Mizu", "Viego", True, 9, 3, 10, 23400), ("Rekt", "Caitlyn", True, 10, 2, 9, 31800), ("Pablo", "Nautilus", True, 2, 5, 19, 9100)]),
            (past_lan, 93, 2290, [("Nova", "Viktor", True, 13, 3, 10, 41200), ("Mizu", "JarvanIV", True, 5, 5, 18, 19500), ("Rekt", "Kaisa", True, 14, 4, 7, 38600), ("Pablo", "Braum", True, 0, 3, 24, 6900)]),
            (None, 30, 1850, [("Nova", "Ahri", True, 10, 2, 12, 29800), ("Mizu", "LeeSin", True, 8, 3, 11, 21100), ("Rekt", "Jinx", False, 6, 6, 7, 25400), ("Pablo", "Thresh", True, 2, 3, 18, 8200)]),
            (None, 12, 2010, [("Nova", "Syndra", True, 14, 2, 9, 37500), ("Mizu", "Vi", True, 9, 4, 15, 22800), ("Rekt", "Lucian", True, 11, 3, 10, 33100), ("Pablo", "Rakan", True, 1, 2, 22, 7400)]),
        ]
        for idx, (ev, days_ago, dur, lines) in enumerate(lol_series, start=1):
            m = models.LolMatch(
                event_id=ev.id if ev else None,
                riot_game_id=f"DEMO_EUW1_{10000 + idx}",
                game_mode="CLASSIC",
                queue_type="FLEX",
                is_custom=False,
                duration_s=dur,
                submitted_by=users["Nova"].id,
                created_at=now - timedelta(days=days_ago),
            )
            db.add(m)
            db.flush()
            for uname, champ, win, k, d, a, dmg in lines:
                u = users[uname]
                db.add(
                    models.LolMatchPlayer(
                        match_id=m.id,
                        user_id=u.id,
                        riot_id=u.riot_id,
                        riot_id_key=u.riot_id_key,
                        champion=champ,
                        team_id=100,
                        win=win,
                        kills=k,
                        deaths=d,
                        assists=a,
                        damage=dmg,
                    )
                )

        # ── 10. Chess Bot Elo Leaderboard ─────────────────────────────────────
        for uname, rating, games_n, best in [
            ("Nova", 1180, 14, 1200),
            ("Mizu", 940, 9, 1000),
            ("Rekt", 815, 11, 800),
            ("Pablo", 690, 5, 700),
            ("Kira", 635, 4, 600),
        ]:
            db.add(
                models.BotRating(
                    user_id=users[uname].id,
                    rating=rating,
                    games=games_n,
                    best_win=best,
                    updated_at=now - timedelta(days=1),
                )
            )

        db.commit()

        print("Demo database seeded successfully!")
        print(f"  Database : {db_url}")
        print(f"  Users    : {len(users)} (password for all accounts: {args.password})")
        print("  Admin    : Nova / " + args.password)
        print("  Treasurer: Mizu / " + args.password)
        print("  Invite   : DEMOLAN7 (Spring LAN VII)")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
