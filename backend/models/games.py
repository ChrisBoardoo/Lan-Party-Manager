from sqlalchemy import JSON, Column, Integer, String, Boolean, DateTime, ForeignKey, Index, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class MiniGameRun(Base):
    """An opened, not-yet-submitted mini-game run.

    Exists only so a submitted score can be tied to a server-issued token with a known
    start time — without it, `score` is just a number a client asserted. `submitted_at`
    makes the token single-use, so replaying the same request can't duplicate a row.
    """

    __tablename__ = "minigame_runs"

    id = Column(Integer, primary_key=True, index=True)
    token = Column(String, unique=True, index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game = Column(String, nullable=False)
    started_at = Column(DateTime, server_default=func.now())
    submitted_at = Column(DateTime, nullable=True)

    user = relationship("User")


class MiniGameScore(Base):
    """One finished, accepted run.

    `score` is deliberately generic: what it counts is defined per game in
    `minigames_registry.py`, because the planned games don't share a metric. `details`
    is that game's extra stats as a JSON object (kills/wave/level for NeonSurvivor) —
    displayed beside the score, never ranked on. Keeping them out of columns is what
    lets a new game ship without a migration.
    """

    __tablename__ = "minigame_scores"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game = Column(String, nullable=False, index=True)
    # Only solo runs are ever stored; the column exists so a future team-based game
    # can share this table instead of needing its own.
    mode = Column(String, nullable=False, default="solo")
    score = Column(Integer, nullable=False)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    user = relationship("User")

    # The leaderboard query is always "this game, best first".
    __table_args__ = (Index("ix_minigame_scores_game_score", "game", "score"),)

class Game(Base):
    """One entry in the shared game catalog — seeded at install time from a curated
    list (`games_catalog_seed.json`, ~100 LAN-friendly titles) and grown by members
    adding a game the seed doesn't have. `is_custom` distinguishes the two, but both
    live in the same table/namespace on purpose: a member-added game is looked up by
    name (case-insensitive) before creating a new row, so two members typing the same
    title land on the same `Game` and "games in common" matching works on it too —
    the whole point of a *shared* catalog instead of per-user free text like GearItem.

    `default_max_players` is the catalog's own number (from the seed, or unset for a
    custom addition); a member can override it for their own copy via
    `UserGameLibrary.max_players_override` (e.g. they only own 2 controllers for a
    4-player game). `notes` carries the seed's "style/points forts" blurb — stored but
    not surfaced in the UI yet."""
    __tablename__ = "games"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    genre = Column(String, nullable=True)
    default_max_players = Column(Integer, nullable=True)
    notes = Column(String, nullable=True)
    is_custom = Column(Boolean, default=False)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    creator = relationship("User", foreign_keys=[created_by])


class UserGameLibrary(Base):
    """A game a member owns/can host for the LAN. `max_players_override` is optional —
    when unset, the effective max is `Game.default_max_players`. `is_favorite` is the
    member's own "we play this at LANs" star, private to their library."""
    __tablename__ = "user_game_library"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    max_players_override = Column(Integer, nullable=True)
    is_favorite = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "game_id", name="uq_game_library_user_game"),)

    user = relationship("User", back_populates="game_library")
    game = relationship("Game")


class UserGameWishlist(Base):
    """A game a member wants to play at the LAN — doesn't need to own it. Kept
    separate from the library (rather than a boolean flag on one table) since the
    two lists are managed and displayed independently, and a game can be in both
    (e.g. wanting more copies/controllers for a game you already own)."""
    __tablename__ = "user_game_wishlist"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "game_id", name="uq_game_wishlist_user_game"),)

    user = relationship("User", back_populates="game_wishlist")
    game = relationship("Game")


class GameServer(Base):
    """A game server the crew plays on, typed in by an admin (Settings › Game
    servers, `servers_enabled`, default OFF): which game, and where to connect.
    Members read it on a LAN's page; the kiosk shows it without its password.

    `event_id` NULL = a permanent server, shown on every LAN's page; set = only
    that LAN's (deleted with it, router_events._DELETED). LPM never contacts the
    server itself: the instance usually can't reach the venue's network, and an
    admin-typed address probed from the backend would need its own security
    review. Generic on purpose — a crew's own server manager (CSM…) would be an
    add-on later, never a requirement."""
    __tablename__ = "game_servers"

    id = Column(Integer, primary_key=True, index=True)
    game_id = Column(Integer, ForeignKey("games.id"), nullable=False, index=True)
    name = Column(String, nullable=True)  # "CS2 compé", when one game has two servers
    address = Column(String, nullable=False)  # IPv4, IPv6 or a host name; no scheme, no port
    port = Column(Integer, nullable=False)
    # The game server's own password, shown to signed-in members (never on the
    # kiosk). Stored like wifi_password: it's handed out, not a credential of LPM.
    password = Column(String, nullable=True)
    # Offer a "Join" link (steam://connect/…) — the admin knows which games
    # Steam can connect to; the catalog doesn't say.
    steam_join = Column(Boolean, nullable=False, default=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    created_at = Column(DateTime, server_default=func.now())

    game = relationship("Game")
    event = relationship("LanEvent")

# ── League of Legends LAN stats ──────────────────────────────────────────────
# Every LoL game that ends during a LAN — fun customs, ARAM, tournament
# matches alike — sent by a member's desktop app from the League Client's own
# end-of-game block (see lol_capture.py for the shape, router_lol.py for the
# rules). Stored, unlike tournament stats: a finished game is a fact nothing
# else in the app could re-derive. Aggregates are still computed on read.

class LolMatch(Base):
    """One captured game. `riot_game_id` is Riot's own id, unique, so the same
    game sent by several members' apps is kept once. `event_id` is the LAN it
    was played during, or NULL for a game played outside any LAN (0032)."""
    __tablename__ = "lol_matches"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    riot_game_id = Column(String, nullable=False, unique=True, index=True)
    game_mode = Column(String, nullable=True)   # Riot's own: CLASSIC, ARAM, ...
    queue_type = Column(String, nullable=True)
    is_custom = Column(Boolean, default=False, nullable=False)
    duration_s = Column(Integer, nullable=True)
    submitted_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    event = relationship("LanEvent", back_populates="lol_matches")
    submitter = relationship("User", foreign_keys=[submitted_by])
    players = relationship("LolMatchPlayer", back_populates="match", cascade="all, delete-orphan")
    submitters = relationship("LolMatchSubmitter", cascade="all, delete-orphan")


class LolMatchPlayer(Base):
    """One player's line in a captured game. `user_id` is resolved from the
    Riot ID at capture time, and back-filled when a member sets their Riot ID
    later (router_users.update_user) — so it's NULL only for a custom-game
    player nobody has claimed yet. Players of a matchmade game who aren't crew
    members are never stored at all."""
    __tablename__ = "lol_match_players"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("lol_matches.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    riot_id = Column(String, nullable=False)
    riot_id_key = Column(String, nullable=False, index=True)
    champion = Column(String, nullable=True)
    team_id = Column(Integer, nullable=True)
    win = Column(Boolean, default=False, nullable=False)
    kills = Column(Integer, default=0, nullable=False)
    deaths = Column(Integer, default=0, nullable=False)
    assists = Column(Integer, default=0, nullable=False)
    damage = Column(Integer, default=0, nullable=False)  # to champions

    __table_args__ = (UniqueConstraint("match_id", "riot_id_key", name="uq_lol_match_player"),)

    match = relationship("LolMatch", back_populates="players")
    user = relationship("User")


class LolMatchSubmitter(Base):
    """Which members' apps sent a given game (0038). The game is kept once
    (riot_game_id is unique), so `submitted_by` only names the first sender;
    this keeps every one of them. The monthly contract (quests._lol_squad)
    counts a game for a member only when their own app sent it — a block
    typed by hand can't fill someone else's objective (D-3 of the 2026-10-20
    review). Stats stay declarative, as router_lol documents."""
    __tablename__ = "lol_match_submitters"

    match_id = Column(Integer, ForeignKey("lol_matches.id"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, server_default=func.now())


# ── Game tracking beyond LoL (see tracked_games.py, router_tracking.py) ──────
# The generic model of 1.6.0 (roadmap item 1.1): one set of tables for every
# tracked game, the game-specific part living in the registry. LoL keeps its
# own tables above (decided 2026-11-02).

class CapturedMatch(Base):
    """One captured match of a tracked game. (game_key, external_id) is the
    game's own id for it, unique, so the same match sent by several members'
    apps is kept once. `event_id` is the LAN it was played during, NULL outside
    any LAN. `private`: a custom / private match, whose unlinked players are
    kept (they may link their account later)."""
    __tablename__ = "captured_matches"

    id = Column(Integer, primary_key=True, index=True)
    game_key = Column(String, nullable=False, index=True)
    external_id = Column(String, nullable=False)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    category = Column(String, nullable=True)
    mode = Column(String, nullable=True)
    map = Column(String, nullable=True)
    duration_s = Column(Integer, nullable=True)
    private = Column(Boolean, default=False, nullable=False)
    submitted_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    # A game without a match id of its own (World of Warships, 0049): what the
    # players' copies have in common, hashed, and the game's own start time in
    # the first sender's clock (naive) — only to recognise the same match sent
    # again by another member whose clock differs by a few seconds.
    fingerprint = Column(String, nullable=True)
    source_started_at = Column(DateTime, nullable=True)

    __table_args__ = (
        UniqueConstraint("game_key", "external_id", name="uq_captured_match"),
        Index("ix_captured_matches_fingerprint", "game_key", "fingerprint"),
    )

    players = relationship("CapturedMatchPlayer", back_populates="match", cascade="all, delete-orphan")
    submitters = relationship("CapturedMatchSubmitter", cascade="all, delete-orphan")


class CapturedMatchPlayer(Base):
    """One player's line. `player_key` is the game's identity, normalized
    (a SteamID64, "eu:nickname"…); `user_id` the member it resolves to at
    capture time, back-filled when a member links that identity later.
    `result` is "win", "loss", "draw" or NULL when the source doesn't say.
    `stats` holds only the keys the registry declares for the game, bounded.
    `pick` is what they played as, in the game's own words (a ship's id), or
    NULL (0049)."""
    __tablename__ = "captured_match_players"

    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("captured_matches.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    player_key = Column(String, nullable=False, index=True)
    player_name = Column(String, nullable=False)
    team = Column(Integer, nullable=True)
    result = Column(String, nullable=True)
    stats = Column(JSON, nullable=False, default=dict)
    pick = Column(String, nullable=True)

    __table_args__ = (UniqueConstraint("match_id", "player_key", name="uq_captured_match_player"),)

    match = relationship("CapturedMatch", back_populates="players")


class CapturedMatchSubmitter(Base):
    """Which members' apps sent a match — every one of them, not only the
    first (same reason as LolMatchSubmitter: a member's own app is what a
    future objective may trust)."""
    __tablename__ = "captured_match_submitters"

    match_id = Column(Integer, ForeignKey("captured_matches.id"), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    created_at = Column(DateTime, server_default=func.now())


class GameAccount(Base):
    """A member's in-game identity for a tracked game that isn't on Steam
    (World of Warships: nickname + server). `account_key` is normalized
    ("eu:nickname"), unique per game: one account, one member."""
    __tablename__ = "game_accounts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    game_key = Column(String, nullable=False)
    account_key = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    region = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("game_key", "account_key", name="uq_game_account"),
        UniqueConstraint("user_id", "game_key", name="uq_game_account_user"),
    )


class GameSession(Base):
    """One stretch of a member playing one game, built from the heartbeats
    their desktop app sends while the game runs (0041, router_gametime.py).
    Time is the server's own clock: `started_at` is the first heartbeat,
    `last_seen_at` the latest, so a session lasts last_seen_at − started_at and
    sending heartbeats faster can't make it longer. `event_id` is the LAN it
    was played during, NULL outside any LAN (only when the member's app is set
    to count outside LANs too). `visible` is the member's "show what I'm
    playing" choice, sent with every heartbeat."""
    __tablename__ = "game_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    event_id = Column(Integer, ForeignKey("lan_events.id"), nullable=True, index=True)
    # The catalog row of the same name, when there is one — looked up, never
    # created: detection must not fill the shared catalog with whatever runs.
    game_id = Column(Integer, ForeignKey("games.id"), nullable=True)
    game_key = Column(String, nullable=False)    # the app's own id: "steam:730", "exe:cs2"
    game_name = Column(String, nullable=False)
    visible = Column(Boolean, default=True, nullable=False)
    started_at = Column(DateTime, nullable=False)
    last_seen_at = Column(DateTime, nullable=False, index=True)

    event = relationship("LanEvent", back_populates="game_sessions")
    user = relationship("User")

# ── Duels ────────────────────────────────────────────────────────────────────
# Two members, one board, a move at a time (duels.py, router_duels.py; 1.6.0
# piste E). Chess is the only game; `game` is there so another turn-based
# two-player game shares the challenge, the queue and the deadlines.

class Duel(Base):
    """A challenge, then the game it becomes once accepted.

    status: pending | active | finished | declined | cancelled. A pending
    challenge past `expires_at` reads as "expired" (computed on read, like a
    card trade). A member has one active duel at most; that is checked under
    the write lock when a challenge is accepted, not by the schema (the member
    is in one of two columns).

    result (finished only): white | black | draw. end_reason: checkmate |
    stalemate | insufficient_material | repetition | fifty_moves | move_limit |
    agreement | resignation | timeout | abandoned | left.

    `fen` is the position after `ply` half-moves; the moves themselves are in
    duel_moves. `rev` goes up with every change of state, so a client that
    polls says which one it has and gets nothing back when that is still it.
    """
    __tablename__ = "duels"

    id = Column(Integer, primary_key=True, index=True)
    game = Column(String, nullable=False, default="chess", server_default="chess")
    challenger_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    opponent_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    white_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    black_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    status = Column(String, nullable=False, default="pending", server_default="pending", index=True)
    result = Column(String, nullable=True)
    end_reason = Column(String, nullable=True)
    # Days each player has for a move, chosen with the challenge.
    move_days = Column(Integer, nullable=False, default=3, server_default="3")
    fen = Column(String, nullable=True)
    ply = Column(Integer, nullable=False, default=0, server_default="0")
    rev = Column(Integer, nullable=False, default=0, server_default="0")
    draw_offered_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    # The half-move whose "your time is running out" reminder already went:
    # one reminder per move (duels.send_reminders).
    reminded_ply = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    expires_at = Column(DateTime, nullable=False)
    started_at = Column(DateTime, nullable=True)
    last_move_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    challenger = relationship("User", foreign_keys=[challenger_id])
    opponent = relationship("User", foreign_keys=[opponent_id])
    white = relationship("User", foreign_keys=[white_id])
    black = relationship("User", foreign_keys=[black_id])
    moves = relationship("DuelMove", back_populates="duel", order_by="DuelMove.ply")
    messages = relationship("DuelMessage", back_populates="duel", order_by="DuelMessage.id")


class DuelMove(Base):
    """One half-move. A row each rather than a text column on the duel: the
    daily booster needs the day of every move (cards.active_days), and the
    unique (duel_id, ply) is what settles two requests playing the same move."""
    __tablename__ = "duel_moves"
    __table_args__ = (UniqueConstraint("duel_id", "ply", name="uq_duel_moves_duel_ply"),)

    id = Column(Integer, primary_key=True, index=True)
    duel_id = Column(Integer, ForeignKey("duels.id"), nullable=False, index=True)
    ply = Column(Integer, nullable=False)  # 1 is White's first move
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    uci = Column(String, nullable=False)
    san = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    duel = relationship("Duel", back_populates="moves")


class DuelMessage(Base):
    """A line the two players write each other during a game (decided
    2026-11-24): short, a bounded number per game (duels.CHAT_MAX_*), kept with
    the game. The crew watching reads them and writes none."""
    __tablename__ = "duel_messages"

    id = Column(Integer, primary_key=True, index=True)
    duel_id = Column(Integer, ForeignKey("duels.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    content = Column(String, nullable=False)
    created_at = Column(DateTime, server_default=func.now())

    duel = relationship("Duel", back_populates="messages")
    user = relationship("User")


# ── Chess against the computer ───────────────────────────────────────────────
# The bot plays in the member's browser; the server keeps the games and the
# member's Elo against it (bot_games.py; 1.6.0 lot E.6). Only the Elo moves:
# no win/draw/loss tally, no XP, nothing in the crew's feed.

class BotGame(Base):
    """One game against the bot. status: playing | finished. result (finished
    only), the member's: win | draw | loss. end_reason: checkmate | stalemate |
    insufficient_material | repetition | fifty_moves | move_limit | resignation
    | abandoned (another game was started while this one was open).

    `moves` are the game's UCI moves, space-separated, as replayed by the
    server at the end (NULL for an abandoned game, whose moves it never got).
    A member keeps their last bot_games.HISTORY_KEEP finished games."""
    __tablename__ = "bot_games"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    bot_elo = Column(Integer, nullable=False)
    color = Column(String, nullable=False)  # white | black: the member's
    status = Column(String, nullable=False, default="playing", server_default="playing")
    result = Column(String, nullable=True)
    end_reason = Column(String, nullable=True)
    plies = Column(Integer, nullable=False, default=0, server_default="0")
    moves = Column(Text, nullable=True)
    rating_before = Column(Integer, nullable=True)
    rating_after = Column(Integer, nullable=True)
    started_at = Column(DateTime, nullable=False)
    finished_at = Column(DateTime, nullable=True)


class BotRating(Base):
    """A member's Elo against the bot. `games` only sets K (bot_games.k_factor);
    `best_win` is the strongest bot they beat, a maximum and not a count."""
    __tablename__ = "bot_ratings"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    rating = Column(Integer, nullable=False, default=600, server_default="600")
    games = Column(Integer, nullable=False, default=0, server_default="0")
    best_win = Column(Integer, nullable=True)
    updated_at = Column(DateTime, nullable=True)

    user = relationship("User")
