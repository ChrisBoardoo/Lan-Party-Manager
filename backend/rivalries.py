"""Head-to-Head rivalries & Nemesis detection (1.9.0-rc3 Jalon 3.1).

Aggregates direct head-to-head matchups between active crew members across:
  - Completed tournament matches (`Match`, opposing teams)
  - Finished async chess duels (`Duel`)
  - Tracked opposing-team matches (`CapturedMatchPlayer` & `LolMatchPlayer`)

Identifies a viewer's "Nemesis" (worst matchup with >= 2 games and losses > wins)
and "Punching Bag" / Souffre-douleur (best matchup with >= 2 games and wins > losses).
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from models import (
    CapturedMatchPlayer,
    Duel,
    LolMatchPlayer,
    Match,
    TeamMember,
    User,
)
from schemas import MyRivalriesOut, RivalrySourceLine, RivalrySummaryOut

MIN_GAMES_FOR_BADGE = 2


@dataclass
class _Tally:
    wins: int = 0
    losses: int = 0
    draws: int = 0

    @property
    def played(self) -> int:
        return self.wins + self.losses + self.draws


def _collect_all_opponents(db: Session, viewer_id: int) -> dict[int, dict[str, _Tally]]:
    """Return {opponent_id: {source: _Tally}} for every direct H2H involving viewer_id."""
    tallies: dict[int, dict[str, _Tally]] = defaultdict(
        lambda: {
            "tournaments": _Tally(),
            "duels": _Tally(),
            "tracked": _Tally(),
        }
    )

    # 1. Tournament matches (opposing teams, completed only)
    viewer_team_ids = {
        tid
        for (tid,) in db.query(TeamMember.team_id)
        .filter(TeamMember.user_id == viewer_id)
        .all()
    }
    if viewer_team_ids:
        matches = (
            db.query(Match)
            .filter(
                Match.status == "completed",
                Match.team_a_id.isnot(None),
                Match.team_b_id.isnot(None),
                (Match.team_a_id.in_(viewer_team_ids)) | (Match.team_b_id.in_(viewer_team_ids)),
            )
            .all()
        )
        opp_team_ids: set[int] = set()
        for m in matches:
            in_a = m.team_a_id in viewer_team_ids
            in_b = m.team_b_id in viewer_team_ids
            if in_a and not in_b and m.team_b_id is not None:
                opp_team_ids.add(m.team_b_id)
            elif in_b and not in_a and m.team_a_id is not None:
                opp_team_ids.add(m.team_a_id)

        team_users: dict[int, set[int]] = defaultdict(set)
        if opp_team_ids:
            for tid, uid in (
                db.query(TeamMember.team_id, TeamMember.user_id)
                .filter(TeamMember.team_id.in_(opp_team_ids), TeamMember.user_id.isnot(None))
                .all()
            ):
                if uid != viewer_id:
                    team_users[tid].add(uid)

        for m in matches:
            in_a = m.team_a_id in viewer_team_ids
            in_b = m.team_b_id in viewer_team_ids
            if in_a == in_b:
                continue  # skip degenerate same-team cases
            my_tid = m.team_a_id if in_a else m.team_b_id
            opp_tid = m.team_b_id if in_a else m.team_a_id
            opps = team_users.get(opp_tid or -1, set())
            if not opps:
                continue
            for opp_id in opps:
                t = tallies[opp_id]["tournaments"]
                if m.winner_id is None:
                    t.draws += 1
                elif m.winner_id == my_tid:
                    t.wins += 1
                elif m.winner_id == opp_tid:
                    t.losses += 1

    # 2. Async Chess Duels (finished only)
    duels = (
        db.query(Duel)
        .filter(
            Duel.status == "finished",
            Duel.white_id.isnot(None),
            Duel.black_id.isnot(None),
            (Duel.white_id == viewer_id) | (Duel.black_id == viewer_id),
        )
        .all()
    )
    for d in duels:
        if d.white_id == viewer_id:
            opp_id = d.black_id
            my_color = "white"
        else:
            opp_id = d.white_id
            my_color = "black"
        if not opp_id or opp_id == viewer_id:
            continue
        t = tallies[opp_id]["duels"]
        if d.result == "draw":
            t.draws += 1
        elif d.result == my_color:
            t.wins += 1
        elif d.result in ("white", "black"):
            t.losses += 1

    # 3a. Tracked generic matches (CapturedMatchPlayer: opposing teams)
    my_captured = (
        db.query(CapturedMatchPlayer.match_id, CapturedMatchPlayer.team, CapturedMatchPlayer.result)
        .filter(
            CapturedMatchPlayer.user_id == viewer_id,
            CapturedMatchPlayer.team.isnot(None),
            CapturedMatchPlayer.result.in_(("win", "loss", "draw")),
        )
        .all()
    )
    if my_captured:
        my_by_match = {mid: (team, res) for mid, team, res in my_captured}
        opp_rows = (
            db.query(CapturedMatchPlayer.match_id, CapturedMatchPlayer.user_id, CapturedMatchPlayer.team)
            .filter(
                CapturedMatchPlayer.match_id.in_(list(my_by_match.keys())),
                CapturedMatchPlayer.user_id.isnot(None),
                CapturedMatchPlayer.user_id != viewer_id,
                CapturedMatchPlayer.team.isnot(None),
            )
            .all()
        )
        for mid, opp_id, opp_team in opp_rows:
            my_team, my_res = my_by_match[mid]
            if opp_team == my_team:
                continue
            t = tallies[opp_id]["tracked"]
            if my_res == "win":
                t.wins += 1
            elif my_res == "loss":
                t.losses += 1
            elif my_res == "draw":
                t.draws += 1

    # 3b. Tracked LoL matches (LolMatchPlayer: opposing teams, e.g. customs)
    my_lol = (
        db.query(LolMatchPlayer.match_id, LolMatchPlayer.team_id, LolMatchPlayer.win)
        .filter(
            LolMatchPlayer.user_id == viewer_id,
            LolMatchPlayer.team_id.isnot(None),
        )
        .all()
    )
    if my_lol:
        my_lol_by_match = {mid: (tid, bool(win)) for mid, tid, win in my_lol}
        opp_lol_rows = (
            db.query(LolMatchPlayer.match_id, LolMatchPlayer.user_id, LolMatchPlayer.team_id)
            .filter(
                LolMatchPlayer.match_id.in_(list(my_lol_by_match.keys())),
                LolMatchPlayer.user_id.isnot(None),
                LolMatchPlayer.user_id != viewer_id,
                LolMatchPlayer.team_id.isnot(None),
            )
            .all()
        )
        for mid, opp_id, opp_team in opp_lol_rows:
            my_team, my_win = my_lol_by_match[mid]
            if opp_team == my_team:
                continue
            t = tallies[opp_id]["tracked"]
            if my_win:
                t.wins += 1
            else:
                t.losses += 1

    return tallies


def _build_summary(
    viewer_id: int,
    opponent: User,
    sources: dict[str, _Tally],
) -> RivalrySummaryOut:
    by_source: list[RivalrySourceLine] = []
    wins = losses = draws = 0
    for key in ("tournaments", "duels", "tracked"):
        t = sources.get(key)
        if t and t.played > 0:
            wins += t.wins
            losses += t.losses
            draws += t.draws
            by_source.append(
                RivalrySourceLine(
                    source=key,
                    wins=t.wins,
                    losses=t.losses,
                    draws=t.draws,
                    played=t.played,
                )
            )
    played = wins + losses + draws
    win_rate: Optional[float] = round((wins / played) * 100.0, 1) if played > 0 else None

    label: Optional[str] = None
    if played >= MIN_GAMES_FOR_BADGE:
        if losses > wins:
            label = "nemesis"
        elif wins > losses:
            label = "punching_bag"
        else:
            label = "even"

    return RivalrySummaryOut(
        viewer_id=viewer_id,
        opponent_id=opponent.id,
        opponent_username=opponent.username,
        opponent_avatar_url=opponent.avatar_url,
        wins=wins,
        losses=losses,
        draws=draws,
        played=played,
        win_rate=win_rate,
        label=label,
        by_source=by_source,
    )


def get_rivalry_between(db: Session, viewer_id: int, opponent: User) -> RivalrySummaryOut:
    """Head-to-head summary between viewer_id and one specific opponent."""
    if viewer_id == opponent.id:
        return RivalrySummaryOut(
            viewer_id=viewer_id,
            opponent_id=opponent.id,
            opponent_username=opponent.username,
            opponent_avatar_url=opponent.avatar_url,
        )
    all_tallies = _collect_all_opponents(db, viewer_id)
    sources = all_tallies.get(opponent.id, {})
    return _build_summary(viewer_id, opponent, sources)


def get_my_rivalries(db: Session, viewer_id: int) -> MyRivalriesOut:
    """All direct opponents for viewer_id + highlighted Nemesis and Punching Bag."""
    all_tallies = _collect_all_opponents(db, viewer_id)
    opp_ids = [oid for oid, src in all_tallies.items() if sum(t.played for t in src.values()) > 0]
    if not opp_ids:
        return MyRivalriesOut()

    users = {
        u.id: u
        for u in db.query(User)
        .filter(User.id.in_(opp_ids), User.deleted_at.is_(None), User.is_active.is_(True))
        .all()
    }

    summaries: list[RivalrySummaryOut] = []
    for oid in opp_ids:
        u = users.get(oid)
        if not u:
            continue
        summaries.append(_build_summary(viewer_id, u, all_tallies[oid]))

    summaries.sort(key=lambda s: (-s.played, -abs(s.wins - s.losses), s.opponent_username.lower()))

    nemesis_candidates = [
        s for s in summaries if s.played >= MIN_GAMES_FOR_BADGE and s.losses > s.wins
    ]
    nemesis = (
        min(
            nemesis_candidates,
            key=lambda s: (
                s.win_rate if s.win_rate is not None else 100.0,
                -(s.losses - s.wins),
                -s.played,
            ),
        )
        if nemesis_candidates
        else None
    )

    pb_candidates = [
        s for s in summaries if s.played >= MIN_GAMES_FOR_BADGE and s.wins > s.losses
    ]
    punching_bag = (
        max(
            pb_candidates,
            key=lambda s: (
                s.win_rate if s.win_rate is not None else 0.0,
                s.wins - s.losses,
                s.played,
            ),
        )
        if pb_candidates
        else None
    )

    return MyRivalriesOut(
        nemesis=nemesis,
        punching_bag=punching_bag,
        opponents=summaries[:12],
    )
