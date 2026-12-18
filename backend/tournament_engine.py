"""Tournament bracket generation & advancement engine (1.8.0-rc2).

Handles all 6 tournament formats cleanly via explicit Match link columns
(`next_winner_match_id` / `next_loser_match_id`, `stage`, `group_index`) plus
dynamic Swiss pairing and Grand Prix / FFA round scoring.
"""
from __future__ import annotations

import math
import random
from typing import Callable, Optional, Sequence, Tuple

from fastapi import HTTPException
from sqlalchemy.orm import Session

from models import Match, Team, Tournament
from tournament_stats import team_records

ROUNDS_MAP = {
    2: ["final"],
    4: ["semifinal", "final"],
    8: ["quarterfinal", "semifinal", "final"],
    16: ["round_of_16", "quarterfinal", "semifinal", "final"],
    32: ["round_of_32", "round_of_16", "quarterfinal", "semifinal", "final"],
}

FFA_DEFAULT_POINTS = (15, 12, 10, 8, 6, 5, 4, 3, 2, 1)


def bracket_rounds(n: int) -> list[str]:
    size = 2 ** math.ceil(math.log2(max(n, 2)))
    return ROUNDS_MAP.get(size, ["final"])


def generate_round_robin_pairs(teams: Sequence[Team]) -> list[list[tuple[Team, Team]]]:
    """Circle-method round-robin schedule."""
    lst = list(teams)
    if len(lst) % 2 == 1:
        lst.append(None)  # type: ignore[arg-type]
    n = len(lst)
    rounds = []
    for _ in range(n - 1):
        pairs = []
        for i in range(n // 2):
            a, b = lst[i], lst[n - 1 - i]
            if a is not None and b is not None:
                pairs.append((a, b))
        rounds.append(pairs)
        lst = [lst[0]] + [lst[-1]] + lst[1:-1]
    return rounds


def _ordered_teams(teams: Sequence[Team]) -> list[Team]:
    seeded = sorted(teams, key=lambda x: (x.seed is None, x.seed or 0, x.id))
    if all(tm.seed is None for tm in teams):
        random.shuffle(seeded)
    return seeded


def _build_knockout_tree(
    db: Session,
    t: Tournament,
    slots: Sequence[Optional[Team]],
    *,
    stage: str,
    start_round_number: int = 1,
    third_place: bool = False,
) -> list[Match]:
    """Build a single-elimination tree with explicit `next_winner_*` / `next_loser_*` links."""
    bracket_size = len(slots)
    rounds = bracket_rounds(bracket_size)
    k = len(rounds)

    def best_of_for(r_idx: int) -> int:
        if r_idx == k and t.final_best_of is not None:
            return t.final_best_of
        return t.best_of

    by_round: list[list[Match]] = []
    # Create rounds top-down or bottom-up: bottom-up avoids needing extra flushes per round
    prev_matches: list[Match] = []
    for r_idx in range(1, k + 1):
        rn = start_round_number + r_idx - 1
        rname = rounds[r_idx - 1]
        count = bracket_size // (2 ** r_idx)
        cur_matches: list[Match] = []
        for i in range(count):
            if r_idx == 1:
                ta = slots[i * 2]
                tb = slots[i * 2 + 1]
                winner_id = None
                status = "pending"
                if ta is None and tb is not None:
                    winner_id, status, ta, tb = tb.id, "completed", tb, None
                elif tb is None and ta is not None:
                    winner_id, status = ta.id, "completed"
                m = Match(
                    tournament_id=t.id,
                    round=rname,
                    round_number=rn,
                    match_number=i + 1,
                    team_a_id=ta.id if ta else None,
                    team_b_id=tb.id if tb else None,
                    winner_id=winner_id,
                    status=status,
                    best_of=best_of_for(r_idx),
                    stage=stage,
                )
            else:
                m = Match(
                    tournament_id=t.id,
                    round=rname,
                    round_number=rn,
                    match_number=i + 1,
                    status="pending",
                    best_of=best_of_for(r_idx),
                    stage=stage,
                )
            db.add(m)
            cur_matches.append(m)
        db.flush()
        if prev_matches:
            for j, pm in enumerate(prev_matches):
                target = cur_matches[j // 2]
                pm.next_winner_match_id = target.id
                pm.next_winner_slot = "a" if j % 2 == 0 else "b"
        by_round.append(cur_matches)
        prev_matches = cur_matches

    if third_place and k >= 2:
        semis = by_round[-2]
        final_rn = by_round[-1][0].round_number
        bronze = Match(
            tournament_id=t.id,
            round="third_place",
            round_number=final_rn,
            match_number=2,
            status="pending",
            best_of=t.best_of,
            stage="third_place",
        )
        db.add(bronze)
        db.flush()
        semis[0].next_loser_match_id = bronze.id
        semis[0].next_loser_slot = "a"
        semis[1].next_loser_match_id = bronze.id
        semis[1].next_loser_slot = "b"

    return [m for grp in by_round for m in grp]


def _propagate_knockout_byes(db: Session, t: Tournament) -> None:
    """Propagate initial bye completions through `next_winner_*` / `next_loser_*`."""
    all_matches = db.query(Match).filter(Match.tournament_id == t.id).all()
    by_id = {m.id: m for m in all_matches}
    changed = True
    while changed:
        changed = False
        for m in all_matches:
            if m.status != "completed":
                continue
            if m.next_winner_match_id and m.winner_id is not None:
                nxt = by_id.get(m.next_winner_match_id)
                slot_attr = "team_a_id" if m.next_winner_slot == "a" else "team_b_id"
                if nxt and getattr(nxt, slot_attr) != m.winner_id:
                    setattr(nxt, slot_attr, m.winner_id)
                    changed = True
            # Handle Double Elimination empty/bye LB matches cleanly
            if getattr(m, "stage", "main") == "winner" and m.next_loser_match_id and m.winner_id is not None:
                loser_id = m.team_b_id if m.winner_id == m.team_a_id else m.team_a_id
                if loser_id is not None:
                    lnxt = by_id.get(m.next_loser_match_id)
                    lslot = "team_a_id" if m.next_loser_slot == "a" else "team_b_id"
                    if lnxt and getattr(lnxt, lslot) != loser_id:
                        setattr(lnxt, lslot, loser_id)
                        changed = True
        # Auto-complete any Round-1 / LB bye match whose both source parents are completed
        # and produced only 0 or 1 team.
        parents_of: dict[int, list[Match]] = {}
        for pm in all_matches:
            if pm.next_winner_match_id:
                parents_of.setdefault(pm.next_winner_match_id, []).append(pm)
            if pm.next_loser_match_id:
                parents_of.setdefault(pm.next_loser_match_id, []).append(pm)
        for m in all_matches:
            if m.status == "completed":
                continue
            srcs = parents_of.get(m.id, [])
            if srcs and all(s.status == "completed" for s in srcs):
                if m.team_a_id is not None and m.team_b_id is None:
                    m.winner_id = m.team_a_id
                    m.status = "completed"
                    changed = True
                elif m.team_b_id is not None and m.team_a_id is None:
                    m.winner_id = m.team_b_id
                    m.team_a_id, m.team_b_id = m.team_b_id, None
                    m.status = "completed"
                    changed = True
                elif m.team_a_id is None and m.team_b_id is None:
                    m.status = "completed"
                    changed = True


def _generate_double_elimination(db: Session, t: Tournament, seeded: list[Team]) -> dict:
    """Create explicit Winner Bracket + Loser Bracket + Grand Final."""
    n = len(seeded)
    bracket_size = 2 ** math.ceil(math.log2(max(n, 2)))
    if bracket_size == 2:
        # 2 teams -> WB Final -> Grand Final (+ optional Reset)
        wb = Match(
            tournament_id=t.id,
            round="wb_final",
            round_number=1,
            match_number=1,
            team_a_id=seeded[0].id,
            team_b_id=seeded[1].id,
            status="pending",
            best_of=t.best_of,
            stage="winner",
        )
        gf = Match(
            tournament_id=t.id,
            round="final",
            round_number=2,
            match_number=1,
            status="pending",
            best_of=t.final_best_of or t.best_of,
            stage="grand_final",
        )
        db.add_all([wb, gf])
        db.flush()
        wb.next_winner_match_id = gf.id
        wb.next_winner_slot = "a"
        wb.next_loser_match_id = gf.id
        wb.next_loser_slot = "b"
        t.status = "winner"
        return {"ok": True, "type": "double_elimination", "teams": n, "bracket_size": 2}

    k = int(math.log2(bracket_size))
    byes = bracket_size - n
    slots = [s for team in seeded[:byes] for s in (team, None)] + seeded[byes:]

    # 1. Build Winner Bracket rounds 1..k
    wb_rounds: list[list[Match]] = []
    for r in range(1, k + 1):
        count = bracket_size // (2 ** r)
        rname = "wb_final" if r == k else f"wb_round_{r}"
        rmatches: list[Match] = []
        for i in range(count):
            if r == 1:
                ta, tb = slots[i * 2], slots[i * 2 + 1]
                w_id, st = None, "pending"
                if ta is None and tb is not None:
                    w_id, st, ta, tb = tb.id, "completed", tb, None
                elif tb is None and ta is not None:
                    w_id, st = ta.id, "completed"
                m = Match(
                    tournament_id=t.id,
                    round=rname,
                    round_number=r,
                    match_number=i + 1,
                    team_a_id=ta.id if ta else None,
                    team_b_id=tb.id if tb else None,
                    winner_id=w_id,
                    status=st,
                    best_of=t.best_of,
                    stage="winner",
                )
            else:
                m = Match(
                    tournament_id=t.id,
                    round=rname,
                    round_number=r,
                    match_number=i + 1,
                    status="pending",
                    best_of=t.best_of,
                    stage="winner",
                )
            db.add(m)
            rmatches.append(m)
        db.flush()
        if wb_rounds:
            for j, pm in enumerate(wb_rounds[-1]):
                pm.next_winner_match_id = rmatches[j // 2].id
                pm.next_winner_slot = "a" if j % 2 == 0 else "b"
        wb_rounds.append(rmatches)

    # 2. Build Loser Bracket (2*(k-1) rounds)
    lb_rounds: list[list[Match]] = []
    lb_rn = 1
    # LB Round 1 receives WB Round 1 losers paired in halves
    lb1_count = len(wb_rounds[0]) // 2
    lb1: list[Match] = []
    for i in range(lb1_count):
        m = Match(
            tournament_id=t.id,
            round=f"lb_round_{lb_rn}",
            round_number=lb_rn,
            match_number=i + 1,
            status="pending",
            best_of=t.best_of,
            stage="loser",
        )
        db.add(m)
        lb1.append(m)
    db.flush()
    for idx, wm in enumerate(wb_rounds[0]):
        wm.next_loser_match_id = lb1[idx // 2].id
        wm.next_loser_slot = "a" if idx % 2 == 0 else "b"
    lb_rounds.append(lb1)
    lb_rn += 1

    # Subsequent WB rounds drop into LB alternating drop-down & consolidation
    for wb_r_idx in range(1, k):
        wb_drop = wb_rounds[wb_r_idx]
        prev_lb = lb_rounds[-1]
        drop_cnt = len(wb_drop)
        # Drop-down round: prev_lb[j] winner vs wb_drop[drop_cnt - 1 - j] loser (reverse avoids rematches)
        drop_matches: list[Match] = []
        rname = "lb_final" if (wb_r_idx == k - 1 and drop_cnt == 1) else f"lb_round_{lb_rn}"
        for j in range(drop_cnt):
            m = Match(
                tournament_id=t.id,
                round=rname,
                round_number=lb_rn,
                match_number=j + 1,
                status="pending",
                best_of=t.best_of,
                stage="loser",
            )
            db.add(m)
            drop_matches.append(m)
        db.flush()
        for j in range(drop_cnt):
            prev_lb[j].next_winner_match_id = drop_matches[j].id
            prev_lb[j].next_winner_slot = "a"
            wm = wb_drop[drop_cnt - 1 - j]
            wm.next_loser_match_id = drop_matches[j].id
            wm.next_loser_slot = "b"
        lb_rounds.append(drop_matches)
        lb_rn += 1

        # Consolidation round if > 1 match remains
        if drop_cnt > 1:
            cons_cnt = drop_cnt // 2
            cons_matches: list[Match] = []
            cons_name = "lb_final" if (wb_r_idx == k - 1 and cons_cnt == 1) else f"lb_round_{lb_rn}"
            for j in range(cons_cnt):
                m = Match(
                    tournament_id=t.id,
                    round=cons_name,
                    round_number=lb_rn,
                    match_number=j + 1,
                    status="pending",
                    best_of=t.best_of,
                    stage="loser",
                )
                db.add(m)
                cons_matches.append(m)
            db.flush()
            for j, dm in enumerate(drop_matches):
                dm.next_winner_match_id = cons_matches[j // 2].id
                dm.next_winner_slot = "a" if j % 2 == 0 else "b"
            lb_rounds.append(cons_matches)
            lb_rn += 1

    # 3. Grand Final
    gf_rn = max(len(wb_rounds), len(lb_rounds)) + 1
    gf = Match(
        tournament_id=t.id,
        round="final",
        round_number=gf_rn,
        match_number=1,
        status="pending",
        best_of=t.final_best_of or t.best_of,
        stage="grand_final",
    )
    db.add(gf)
    db.flush()
    wb_rounds[-1][0].next_winner_match_id = gf.id
    wb_rounds[-1][0].next_winner_slot = "a"
    lb_rounds[-1][0].next_winner_match_id = gf.id
    lb_rounds[-1][0].next_winner_slot = "b"

    db.flush()
    _propagate_knockout_byes(db, t)
    t.status = "winner"
    return {"ok": True, "type": "double_elimination", "teams": n, "bracket_size": bracket_size}


def _generate_groups_then_knockout(db: Session, t: Tournament, seeded: list[Team]) -> dict:
    """Distribute teams snake-wise into 2 or 4 groups, build RR per group + pre-create knockout tree."""
    n = len(seeded)
    if n < 4:
        raise HTTPException(400, "Need at least 4 teams for Groups + Playoffs")
    g_cnt = t.group_count if t.group_count in (2, 4) else (4 if n >= 12 else 2)
    if g_cnt == 4 and n < 8:
        g_cnt = 2

    groups: list[list[Team]] = [[] for _ in range(g_cnt)]
    for idx, team in enumerate(seeded):
        cycle = idx // g_cnt
        pos = idx % g_cnt
        target_g = pos if cycle % 2 == 0 else (g_cnt - 1 - pos)
        groups[target_g].append(team)

    max_group_rounds = 0
    for g_idx, g_teams in enumerate(groups):
        rr_rounds = generate_round_robin_pairs(g_teams)
        max_group_rounds = max(max_group_rounds, len(rr_rounds))
        for rn, pairs in enumerate(rr_rounds, start=1):
            for mn, (ta, tb) in enumerate(pairs, start=1):
                db.add(Match(
                    tournament_id=t.id,
                    round=f"round_{rn}",
                    round_number=rn,
                    match_number=(g_idx * 100) + mn,
                    team_a_id=ta.id,
                    team_b_id=tb.id,
                    status="pending",
                    best_of=t.best_of,
                    stage="group",
                    group_index=g_idx,
                ))

    ko_slots = [None] * (g_cnt * 2)  # 4 teams (2 groups) or 8 teams (4 groups)
    _build_knockout_tree(
        db,
        t,
        ko_slots,
        stage="knockout",
        start_round_number=max_group_rounds + 1,
        third_place=bool(t.third_place_match),
    )
    t.status = "group"
    return {"ok": True, "type": "groups_then_knockout", "groups": g_cnt, "teams": n}


def _pair_swiss_strict(
    ordered_ids: list[int],
    played_pairs: set[tuple[int, int]],
) -> Optional[list[tuple[int, int]]]:
    """Backtracking strict pairing with zero rematches."""
    if not ordered_ids:
        return []
    first = ordered_ids[0]
    rest = ordered_ids[1:]
    for idx, cand in enumerate(rest):
        pair = (min(first, cand), max(first, cand))
        if pair in played_pairs:
            continue
        remaining = rest[:idx] + rest[idx + 1:]
        sub = _pair_swiss_strict(remaining, played_pairs)
        if sub is not None:
            return [(first, cand)] + sub
    return None


def _pair_swiss_greedy(
    ordered_ids: list[int],
    played_pairs: set[tuple[int, int]],
) -> list[tuple[int, int]]:
    """Pair nearby standings without rematches, falling back only if impossible."""
    strict = _pair_swiss_strict(ordered_ids, played_pairs)
    if strict is not None:
        return strict
    out: list[tuple[int, int]] = []
    pool = list(ordered_ids)
    while len(pool) >= 2:
        a = pool.pop(0)
        b_idx = next(
            (i for i, cand in enumerate(pool) if (min(a, cand), max(a, cand)) not in played_pairs),
            0,
        )
        b = pool.pop(b_idx)
        out.append((a, b))
    return out


def _generate_swiss_round(
    db: Session,
    t: Tournament,
    round_number: int,
    seeded: Optional[list[Team]] = None,
) -> list[Match]:
    """Generate matches for Swiss `round_number` avoiding prior rematches."""
    if round_number == 1:
        teams = seeded or _ordered_teams(t.teams)
        paired_teams = list(teams)
        created: list[Match] = []
        bye_team: Optional[Team] = paired_teams.pop() if len(paired_teams) % 2 == 1 else None
        for idx in range(0, len(paired_teams), 2):
            ta, tb = paired_teams[idx], paired_teams[idx + 1]
            m = Match(
                tournament_id=t.id,
                round=f"swiss_{round_number}",
                round_number=round_number,
                match_number=(idx // 2) + 1,
                team_a_id=ta.id,
                team_b_id=tb.id,
                status="pending",
                best_of=t.best_of,
                stage="swiss",
            )
            db.add(m)
            created.append(m)
        if bye_team is not None:
            m = Match(
                tournament_id=t.id,
                round=f"swiss_{round_number}",
                round_number=round_number,
                match_number=len(created) + 1,
                team_a_id=bye_team.id,
                team_b_id=None,
                winner_id=bye_team.id,
                status="completed",
                best_of=t.best_of,
                stage="swiss",
            )
            db.add(m)
            created.append(m)
        db.flush()
        return created

    # Subsequent Swiss rounds: sort by standings (points, Buchholz, wins)
    records = team_records(t)
    ordered_ids = [r.team_id for r in records]
    prior_matches = db.query(Match).filter(Match.tournament_id == t.id, Match.stage == "swiss").all()
    played_pairs = {
        (min(m.team_a_id, m.team_b_id), max(m.team_a_id, m.team_b_id))
        for m in prior_matches
        if m.team_a_id and m.team_b_id
    }
    had_bye = {m.team_a_id for m in prior_matches if m.team_a_id and m.team_b_id is None}

    bye_id: Optional[int] = None
    if len(ordered_ids) % 2 == 1:
        for tid in reversed(ordered_ids):
            if tid not in had_bye:
                bye_id = tid
                break
        if bye_id is None:
            bye_id = ordered_ids[-1]
        ordered_ids = [tid for tid in ordered_ids if tid != bye_id]

    pairs = _pair_swiss_greedy(ordered_ids, played_pairs) or []
    created = []
    for mn, (a_id, b_id) in enumerate(pairs, start=1):
        m = Match(
            tournament_id=t.id,
            round=f"swiss_{round_number}",
            round_number=round_number,
            match_number=mn,
            team_a_id=a_id,
            team_b_id=b_id,
            status="pending",
            best_of=t.best_of,
            stage="swiss",
        )
        db.add(m)
        created.append(m)
    if bye_id is not None:
        m = Match(
            tournament_id=t.id,
            round=f"swiss_{round_number}",
            round_number=round_number,
            match_number=len(created) + 1,
            team_a_id=bye_id,
            team_b_id=None,
            winner_id=bye_id,
            status="completed",
            best_of=t.best_of,
            stage="swiss",
        )
        db.add(m)
        created.append(m)
    db.flush()
    return created


def generate_tournament_format(db: Session, t: Tournament, teams: list[Team]) -> dict:
    """Entry point for generating brackets/rounds across all 6 tournament formats."""
    btype = t.bracket_type
    if btype == "ffa_points":
        t.status = "ffa_active"
        return {"ok": True, "type": "ffa_points", "rounds": t.ffa_rounds or 4, "teams": len(teams)}

    if btype == "round_robin":
        seeded = sorted(teams, key=lambda x: (x.seed is None, x.seed or 0, x.id))
        rr_rounds = generate_round_robin_pairs(seeded)
        for rn, pairs in enumerate(rr_rounds, start=1):
            for mn, (ta, tb) in enumerate(pairs, start=1):
                db.add(Match(
                    tournament_id=t.id,
                    round=f"round_{rn}",
                    round_number=rn,
                    match_number=mn,
                    team_a_id=ta.id,
                    team_b_id=tb.id,
                    status="pending",
                    best_of=t.best_of,
                    stage="main",
                ))
        t.status = "round_robin"
        return {"ok": True, "type": "round_robin", "rounds": len(rr_rounds), "teams": len(teams)}

    seeded = _ordered_teams(teams)
    if btype == "swiss":
        target_rounds = t.swiss_rounds or min(5, max(3, math.ceil(math.log2(len(teams)))))
        target_rounds = min(target_rounds, max(1, len(teams) - (0 if len(teams) % 2 else 1)))
        t.swiss_rounds = target_rounds
        _generate_swiss_round(db, t, 1, seeded=seeded)
        t.status = "swiss_1"
        return {"ok": True, "type": "swiss", "rounds": target_rounds, "teams": len(teams)}

    if btype == "groups_then_knockout":
        return _generate_groups_then_knockout(db, t, seeded)

    if btype == "double_elimination":
        return _generate_double_elimination(db, t, seeded)

    # single_elimination
    bracket_size = 2 ** math.ceil(math.log2(len(seeded)))
    byes = bracket_size - len(seeded)
    slots: list[Optional[Team]] = [s for team in seeded[:byes] for s in (team, None)] + seeded[byes:]
    _build_knockout_tree(db, t, slots, stage="main", start_round_number=1, third_place=bool(t.third_place_match))
    db.flush()
    _propagate_knockout_byes(db, t)
    t.status = bracket_rounds(len(seeded))[0]
    return {"ok": True, "type": "single_elimination", "rounds": bracket_rounds(len(seeded)), "teams": len(teams)}


def route_knockout_slots(
    db: Session,
    t: Tournament,
    match: Match,
    *,
    winner_id: Optional[int],
    status: str,
    notify_ready: Callable[[Session, Tournament, Match, Optional[int]], int],
    actor_id: Optional[int],
) -> None:
    """Propagate winner/loser into downstream knockout slots BEFORE mutating `match` (409 guards)."""
    btype = t.bracket_type

    if match.next_winner_match_id:
        nxt = db.query(Match).filter(Match.id == match.next_winner_match_id).first()
        slot_attr = "team_a_id" if match.next_winner_slot == "a" else "team_b_id"
        target_val = winner_id if status == "completed" else None
        if nxt is not None and getattr(nxt, slot_attr) != target_val:
            if nxt.games or nxt.status != "pending":
                raise HTTPException(409, "The next match has already started: reopen it first")
            if nxt.reported_at is not None or nxt.reported_games is not None:
                raise HTTPException(409, "The next match has a pending report: reject it first")
            setattr(nxt, slot_attr, target_val)
            if target_val is None:
                nxt.notified_ready_at = None
            elif nxt.team_a_id and nxt.team_b_id and nxt.status == "pending":
                notify_ready(db, t, nxt, actor_id)

    if match.next_loser_match_id:
        lnxt = db.query(Match).filter(Match.id == match.next_loser_match_id).first()
        lslot_attr = "team_a_id" if match.next_loser_slot == "a" else "team_b_id"
        loser_val = (
            (match.team_b_id if winner_id == match.team_a_id else match.team_a_id)
            if status == "completed" and winner_id is not None
            else None
        )
        if lnxt is not None and getattr(lnxt, lslot_attr) != loser_val:
            if lnxt.games or lnxt.status != "pending":
                raise HTTPException(409, "The loser bracket match has already started: reopen it first")
            if lnxt.reported_at is not None or lnxt.reported_games is not None:
                raise HTTPException(409, "The loser bracket match has a pending report: reject it first")
            setattr(lnxt, lslot_attr, loser_val)
            if loser_val is None:
                lnxt.notified_ready_at = None
            elif lnxt.team_a_id and lnxt.team_b_id and lnxt.status == "pending":
                notify_ready(db, t, lnxt, actor_id)

    # Legacy fallback when explicit links weren't stored (pre-0069 brackets)
    if (
        btype == "single_elimination"
        and match.next_winner_match_id is None
        and getattr(match, "stage", "main") == "main"
        and match.round != "final"
    ):
        nxt = db.query(Match).filter(
            Match.tournament_id == match.tournament_id,
            Match.round_number == match.round_number + 1,
            Match.match_number == (match.match_number + 1) // 2,
        ).first()
        slot_attr = "team_a_id" if match.match_number % 2 == 1 else "team_b_id"
        target_val = winner_id if status == "completed" else None
        if nxt is not None and getattr(nxt, slot_attr) != target_val:
            if nxt.games or nxt.status != "pending":
                raise HTTPException(409, "The next match has already started: reopen it first")
            if nxt.reported_at is not None or nxt.reported_games is not None:
                raise HTTPException(409, "The next match has a pending report: reject it first")
            setattr(nxt, slot_attr, target_val)
            if target_val is None:
                nxt.notified_ready_at = None
            elif nxt.team_a_id and nxt.team_b_id and nxt.status == "pending":
                notify_ready(db, t, nxt, actor_id)


def post_match_progression(
    db: Session,
    t: Tournament,
    match: Match,
    *,
    winner_id: Optional[int],
    status: str,
    notify_ready: Callable[[Session, Tournament, Match, Optional[int]], int],
    actor_id: Optional[int],
) -> None:
    """Run Group->Knockout seeding, Bracket Reset creation, and Swiss round generation AFTER mutating `match`."""
    btype = t.bracket_type
    db.flush()

    # Double elimination Grand Final Bracket Reset handling
    if btype == "double_elimination" and getattr(match, "stage", "main") == "grand_final":
        existing_reset = db.query(Match).filter(
            Match.tournament_id == t.id, Match.stage == "grand_final_reset"
        ).first()
        need_reset = (
            status == "completed"
            and winner_id is not None
            and winner_id == match.team_b_id
            and bool(t.allow_bracket_reset)
        )
        if need_reset:
            if existing_reset is None:
                reset_m = Match(
                    tournament_id=t.id,
                    round="grand_final_reset",
                    round_number=match.round_number + 1,
                    match_number=1,
                    team_a_id=match.team_a_id,
                    team_b_id=match.team_b_id,
                    status="pending",
                    best_of=match.best_of,
                    stage="grand_final_reset",
                )
                db.add(reset_m)
                db.flush()
                notify_ready(db, t, reset_m, actor_id)
        elif existing_reset is not None:
            if existing_reset.games or existing_reset.status != "pending":
                raise HTTPException(409, "The bracket reset match has already started: reopen it first")
            db.delete(existing_reset)
            db.flush()

    # Groups -> Knockout auto-qualification
    if btype == "groups_then_knockout" and getattr(match, "stage", "main") == "group":
        group_matches = db.query(Match).filter(
            Match.tournament_id == t.id, Match.stage == "group"
        ).all()
        ko_matches = db.query(Match).filter(
            Match.tournament_id == t.id, Match.stage.in_(("knockout", "third_place"))
        ).order_by(Match.round_number.asc(), Match.match_number.asc()).all()
        if ko_matches:
            first_ko_rn = ko_matches[0].round_number
            ko_first_round = [m for m in ko_matches if m.round_number == first_ko_rn and m.stage == "knockout"]
            all_groups_done = all(m.status == "completed" for m in group_matches)
            if not all_groups_done:
                if any(m.team_a_id or m.team_b_id for m in ko_first_round):
                    if any(m.games or m.status != "pending" or m.reported_at is not None for m in ko_matches):
                        raise HTTPException(409, "Playoffs have already started: reopen playoff matches first")
                    for km in ko_first_round:
                        km.team_a_id = None
                        km.team_b_id = None
                        km.notified_ready_at = None
            else:
                group_indices = sorted({m.group_index for m in group_matches if m.group_index is not None})
                top2_by_group = {}
                for gi in group_indices:
                    recs = team_records(t, group_index=gi)
                    top2_by_group[gi] = [r.team_id for r in recs[:2]]
                pairings: list[Tuple[Optional[int], Optional[int]]] = []
                if len(group_indices) == 2:
                    g0, g1 = top2_by_group[group_indices[0]], top2_by_group[group_indices[1]]
                    pairings = [(g0[0], g1[1]), (g1[0], g0[1])]
                elif len(group_indices) == 4:
                    g0, g1, g2, g3 = (top2_by_group[gi] for gi in group_indices)
                    pairings = [(g0[0], g1[1]), (g2[0], g3[1]), (g1[0], g0[1]), (g3[0], g2[1])]
                if len(pairings) == len(ko_first_round):
                    changed_ko = any(
                        (km.team_a_id, km.team_b_id) != pairings[i]
                        for i, km in enumerate(ko_first_round)
                    )
                    if changed_ko:
                        if any(m.games or m.status != "pending" or m.reported_at is not None for m in ko_matches):
                            raise HTTPException(409, "Playoffs have already started: reopen playoff matches first")
                        for i, km in enumerate(ko_first_round):
                            km.team_a_id, km.team_b_id = pairings[i]
                            km.notified_ready_at = None
                            if km.team_a_id and km.team_b_id:
                                notify_ready(db, t, km, actor_id)

    # Dynamic Swiss pairing once current round completes
    if btype == "swiss" and status == "completed":
        swiss_matches = db.query(Match).filter(
            Match.tournament_id == t.id, Match.stage == "swiss"
        ).all()
        if swiss_matches:
            cur_rn = max(m.round_number for m in swiss_matches)
            target_rn = t.swiss_rounds or 3
            cur_round_matches = [m for m in swiss_matches if m.round_number == cur_rn]
            if all(m.status == "completed" for m in cur_round_matches) and cur_rn < target_rn:
                new_matches = _generate_swiss_round(db, t, cur_rn + 1)
                for nm in new_matches:
                    if nm.status == "pending" and nm.team_a_id and nm.team_b_id:
                        notify_ready(db, t, nm, actor_id)
