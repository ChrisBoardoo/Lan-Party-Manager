from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class Tournament(Base):
    __tablename__ = "tournaments"

    id = Column(Integer, primary_key=True, index=True)
    # Display snapshot, copied from Game.name whenever game_id is set — the
    # kiosk, recap, bracket and activity feed all read this directly.
    game_name = Column(String, nullable=False)
    # The shared catalog entry per-game stats group by. NULL = a legacy
    # tournament the 0028 backfill couldn't match; an admin attaches it from
    # the Arena stats tab. ORM-level FK only (see 0028_tournament_game_id.py).
    game_id = Column(Integer, ForeignKey("games.id"), nullable=True, index=True)
    bracket_type = Column(String, default="single_elimination")
    event_type = Column(String, default="team")  # "team" | "individual"
    organizer_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True)
    status = Column(String, default="pending")
    max_team_size = Column(Integer, default=2)
    # Best-of format (1, 3 or 5), copied onto each match when the brackets are
    # generated (Match.best_of): changing it later can't rewrite matches already
    # played. `final_best_of` is the final's own format in a knockout, NULL =
    # same as `best_of`. `allow_draws` only in a round robin played best-of-1.
    # All three locked once the brackets exist, like bracket_type (0046).
    best_of = Column(Integer, nullable=False, default=1, server_default="1")
    final_best_of = Column(Integer, nullable=True)
    allow_draws = Column(Boolean, nullable=False, default=False, server_default="0")
    third_place_match = Column(Boolean, nullable=False, default=False, server_default="0")
    group_count = Column(Integer, nullable=True)
    swiss_rounds = Column(Integer, nullable=True)
    ffa_rounds = Column(Integer, nullable=True)
    allow_bracket_reset = Column(Boolean, nullable=False, default=True, server_default="1")
    created_at = Column(DateTime, server_default=func.now())

    organizer = relationship("User", back_populates="tournaments")
    event = relationship("LanEvent", foreign_keys=[event_id])
    game = relationship("Game", foreign_keys=[game_id])
    teams = relationship("Team", back_populates="tournament", cascade="all, delete-orphan")
    matches = relationship("Match", back_populates="tournament", cascade="all, delete-orphan")
    ffa_results = relationship(
        "TournamentFfaResult",
        back_populates="tournament",
        order_by="TournamentFfaResult.round_number, TournamentFfaResult.placement",
        cascade="all, delete-orphan",
    )


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False)
    team_name = Column(String, nullable=False)
    score = Column(Integer, default=0)
    color = Column(String, nullable=True)
    seed = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    tournament = relationship("Tournament", back_populates="teams")
    members = relationship("TeamMember", back_populates="team", cascade="all, delete-orphan")
    matches_as_a = relationship("Match", foreign_keys="Match.team_a_id", back_populates="team_a")
    matches_as_b = relationship("Match", foreign_keys="Match.team_b_id", back_populates="team_b")


class TeamMember(Base):
    __tablename__ = "team_members"

    id = Column(Integer, primary_key=True, index=True)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False)
    player_name = Column(String, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    team = relationship("Team", back_populates="members")
    user = relationship("User", back_populates="team_memberships")


class Match(Base):
    __tablename__ = "matches"

    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False)
    round = Column(String, nullable=False)
    round_number = Column(Integer, default=1)
    match_number = Column(Integer, default=1)
    team_a_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    team_b_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    # Games won since 1.6.0 (0046): a match with rows in match_games is decided
    # by them, and the score only counts them. A match decided before keeps the
    # score it was given — often kills, which is how a LoL match was once won
    # with 10 kills against 11 — and has no games: that's how to tell them apart.
    score_a = Column(Integer, default=0)
    score_b = Column(Integer, default=0)
    winner_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    status = Column(String, default="pending")  # "pending", "in_progress", "completed"
    played_at = Column(DateTime, nullable=True)
    # Copied from the tournament when the brackets are generated (the final gets
    # Tournament.final_best_of). Decided once a side wins best_of // 2 + 1 games.
    best_of = Column(Integer, nullable=False, default=1, server_default="1")
    # Self-service score reporting: a participant submits a proposed result that
    # an organizer confirms. `reported_games` is the declaration, JSON in the
    # shape PUT …/result takes ([{winner, points_a, points_b}]), and
    # reported_score_a/b the games it gives each side. They stay set (report
    # pending) until confirm applies them like a result, or a reject clears
    # them. The live score/winner/advancement is never touched until then.
    reported_score_a = Column(Integer, nullable=True)
    reported_score_b = Column(Integer, nullable=True)
    reported_games = Column(Text, nullable=True)
    reported_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    reported_at = Column(DateTime, nullable=True)
    notified_ready_at = Column(DateTime, nullable=True)
    stage = Column(String(20), nullable=False, default="main", server_default="main")
    group_index = Column(Integer, nullable=True)
    next_winner_match_id = Column(Integer, ForeignKey("matches.id"), nullable=True)
    next_winner_slot = Column(String(1), nullable=True)
    next_loser_match_id = Column(Integer, ForeignKey("matches.id"), nullable=True)
    next_loser_slot = Column(String(1), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    tournament = relationship("Tournament", back_populates="matches")
    team_a = relationship("Team", foreign_keys=[team_a_id], back_populates="matches_as_a")
    team_b = relationship("Team", foreign_keys=[team_b_id], back_populates="matches_as_b")
    games = relationship(
        "MatchGame", back_populates="match", order_by="MatchGame.game_number", cascade="all, delete-orphan"
    )
    predictions = relationship(
        "MatchPrediction", back_populates="match", cascade="all, delete-orphan"
    )


class MatchGame(Base):
    """One game of a match (0046): who won it, and an optional free score —
    kills, goals — shown next to it, with no effect on the bracket. NULL
    winner = a draw (round robin, best-of-1, draws allowed)."""
    __tablename__ = "match_games"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("matches.id"), nullable=False, index=True)
    game_number = Column(Integer, nullable=False)
    winner_team_id = Column(Integer, ForeignKey("teams.id"), nullable=True)
    points_a = Column(Integer, nullable=True)
    points_b = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    match = relationship("Match", back_populates="games")
    # Not read anywhere: it tells the unit of work a game goes before its team,
    # so deleting a tournament (teams and matches by cascade) deletes the games
    # first under the enforced foreign keys.
    winner_team = relationship("Team", foreign_keys=[winner_team_id])

    __table_args__ = (UniqueConstraint("match_id", "game_number", name="uq_match_game"),)


class TournamentFfaResult(Base):
    """Per-round rank & points entry for `ffa_points` (Grand Prix / BR) tournaments."""
    __tablename__ = "tournament_ffa_results"

    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False, index=True)
    round_number = Column(Integer, nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False, index=True)
    placement = Column(Integer, nullable=True)
    points = Column(Integer, nullable=False, default=0, server_default="0")

    tournament = relationship("Tournament", back_populates="ffa_results")
    team = relationship("Team")

    __table_args__ = (
        UniqueConstraint("tournament_id", "round_number", "team_id", name="uq_ffa_tournament_round_team"),
    )

# ── Trophies ─────────────────────────────────────────────────────────────────
# Crew-defined honours awarded per event. Deliberately NOT badges.py: badges are
# facts derivable from other data, recomputed on read and labelled by i18n code.
# A trophy is a human decision (a vote, or an admin's pick) — not derivable from
# anything — so it is stored, and its name/description are free text written by
# the crew in their own language, like an event title.

class Trophy(Base):
    """A trophy definition in the instance's "trophy cabinet". Reusable across
    editions: the same "Golden Rage-Quit" awarded every year builds a lineage of
    winners. Archived (never deleted) once someone has won it."""
    __tablename__ = "trophies"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    emoji = Column(String, nullable=True)
    image_url = Column(String, nullable=True)
    description = Column(Text, nullable=True)
    sort_order = Column(Integer, default=0)
    archived_at = Column(DateTime, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    editions = relationship("EventTrophy", back_populates="trophy", cascade="all, delete-orphan")


class EventTrophy(Base):
    """One trophy put in play at one event — an "edition".

    mode:   "vote" (attendees elect the winner) | "direct" (an admin picks)
    status: "draft" (admins only) → "voting" (vote mode) → "closed" (tally in,
            winners proposed, still hidden) → "revealed" (public, permanent).
            Direct mode goes draft → revealed."""
    __tablename__ = "event_trophies"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=False, index=True)
    trophy_id = Column(Integer, ForeignKey("trophies.id"), nullable=False, index=True)
    mode = Column(String, nullable=False, default="vote")
    status = Column(String, nullable=False, default="draft")
    revealed_at = Column(DateTime, nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_id", "trophy_id", name="uq_event_trophy"),)

    event = relationship("LanEvent", back_populates="trophy_editions")
    trophy = relationship("Trophy", back_populates="editions")
    winners = relationship("EventTrophyWinner", back_populates="edition", cascade="all, delete-orphan")
    votes = relationship("TrophyVote", back_populates="edition", cascade="all, delete-orphan")


class EventTrophyWinner(Base):
    """A winner of one edition. Several rows = co-winners (a tied vote, or an
    admin naming a duo). `vote_count` is set when the winner came from a vote."""
    __tablename__ = "event_trophy_winners"

    id = Column(Integer, primary_key=True, index=True)
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    citation = Column(String, nullable=True)
    vote_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("event_trophy_id", "user_id", name="uq_event_trophy_winner"),)

    edition = relationship("EventTrophy", back_populates="winners")
    user = relationship("User")


class TrophyVote(Base):
    """One attendee's ballot for one edition — one vote each, changeable until
    the vote closes. Secret: the API never exposes voter → nominee to anyone
    but the voter themself."""
    __tablename__ = "trophy_votes"

    id = Column(Integer, primary_key=True, index=True)
    event_trophy_id = Column(Integer, ForeignKey("event_trophies.id"), nullable=False, index=True)
    voter_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    nominee_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("event_trophy_id", "voter_id", name="uq_trophy_vote"),)

    edition = relationship("EventTrophy", back_populates="votes")

# ── Tournament XP predictions & Event meals (1.7.0) ──────────────────────────

class MatchPrediction(Base):
    """One member's XP wager on an open tournament match. Payouts are computed
    on read from the match's final winner, never stored, so a corrected score
    always settles cleanly."""
    __tablename__ = "match_predictions"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("matches.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    predicted_team_id = Column(Integer, ForeignKey("teams.id"), nullable=False)
    wager_xp = Column(Integer, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    match = relationship("Match", back_populates="predictions")
    user = relationship("User")
    predicted_team = relationship("Team", foreign_keys=[predicted_team_id])

    __table_args__ = (UniqueConstraint("match_id", "user_id", name="uq_match_prediction_user"),)
