import type { User } from './core'

// ── Mini-games ────────────────────────────────────────────────────────────────

/** One entry of the backend registry (`minigames_registry.GAMES`), fetched rather
 *  than duplicated here — with up to 8 games planned, two catalogues that can
 *  disagree is exactly the bug to avoid. */
export interface MiniGameInfo {
  slug: string
  /** What `score` counts. Drives formatting — see formatMiniGameScore(). */
  metric: string
  max_score: number
  higher_is_better: boolean
  detail_fields: string[]
}

export interface MiniGameScore {
  id: number
  game: string
  score: number
  /** Per-game extra stats, shown beside the score but never ranked on. */
  details: Record<string, number>
  created_at: string
  user: User
}

export interface MiniGameSubmitResult {
  accepted: boolean
  personal_best: boolean
  rank: number | null
  score: MiniGameScore | null
}

// ── Games (library / wishlist / finder) ─────────────────────────────────────────

export interface Game {
  id: number
  name: string
  genre: string | null
  default_max_players: number | null
  is_custom: boolean
}

// A library/session-result row already has its effective max player count
// resolved server-side (override if the member set one, else the catalog default).
export interface GameLibraryEntry {
  game_id: number
  name: string
  genre: string | null
  max_players: number | null
  is_custom: boolean
  is_favorite: boolean  // own library only — always false on other members' rows (finder)
}

export interface GameWishlistEntry {
  game_id: number
  name: string
  genre: string | null
}

// The profile library's filter bar, saved on the account (PUT /games/me/filters).
export interface GameLibraryFilters {
  sort: 'asc' | 'desc' | null
  min_players: number | null
  max_players: number | null
  playable_only: boolean
  favorites_only: boolean
}

export interface GameMe {
  library: GameLibraryEntry[]
  wishlist: GameWishlistEntry[]
  filters: GameLibraryFilters
}

export interface GameMatch {
  user_id: number
  username: string
  avatar_url: string | null
  shared_count: number
  shared_games: GameLibraryEntry[]
}
export interface GameSessionMember {
  user_id: number
  username: string
}

// A game the whole group owns but one member (groups of 3 or more, since
// 1.6.0-rc5): `missing` says who lacks it.
export interface GameSessionNear extends GameLibraryEntry {
  missing: GameSessionMember[]
}

export interface GameSessionResult {
  games: GameLibraryEntry[]
  near: GameSessionNear[]
}

// `games_visible: false` means the linked Steam account's game list is
// private — distinct from a successful import that simply found nothing new.
export interface GameImportResult {
  games_visible: boolean
  imported: number
  already_owned: number
  added_custom: number
}

// ── League of Legends stats (/api/lol — see backend/router_lol.py) ──────────
// Games captured by the members' desktop apps, during a LAN or not.

export type LolCategory = 'custom' | 'aram' | 'aram_chaos' | 'matchmade'

export interface LolPlayerLine {
  user_id: number
  username: string
  avatar_url: string | null
  games: number
  wins: number
  losses: number
  win_rate: number | null  // null below 3 games, like tournament stats
  kills: number
  deaths: number
  assists: number
  damage: number
  kda: number  // (K + A) / max(D, 1)
  avg_kills: number
  avg_deaths: number
  avg_assists: number
  avg_damage: number
}

export interface LolRecord {
  kind: 'kills' | 'assists' | 'damage'
  value: number
  user_id: number
  username: string
  avatar_url: string | null
  champion: string | null
  match_id: number
}

export interface LolStats {
  game_id: number | null  // the catalog's League of Legends row
  matches: number
  players: LolPlayerLine[]
  records: LolRecord[]
}

export interface LolMatchPlayer {
  user_id: number | null
  username: string | null  // null = a custom-game player nobody has claimed yet
  riot_id: string
  champion: string | null
  team_id: number | null
  win: boolean
  kills: number
  deaths: number
  assists: number
  damage: number
}

export interface LolMatch {
  id: number
  event_id: number | null  // null: played outside any LAN, counts in Global only
  category: LolCategory
  game_mode: string | null
  duration_s: number | null
  played_at: string
  submitted_by: string | null
  players: LolMatchPlayer[]
}

// ── Game time (detected by the desktop app, backend/router_gametime.py) ──────

export interface GametimeGameLine {
  game_key: string
  game_name: string
  game_id: number | null
  seconds: number
  players: number
}

export interface GametimeMemberLine {
  user_id: number
  username: string
  avatar_url: string | null
  seconds: number
  games: { game_key: string; game_name: string; seconds: number }[]
}

export interface GametimeHeatCell {
  day: string   // YYYY-MM-DD, in the instance's timezone
  hour: number  // 0–23, same timezone
  seconds: number
}

export interface GametimeNowPlaying {
  user_id: number
  username: string
  avatar_url: string | null
  game_name: string
  since: string
}

export interface GametimeEvent {
  event_id: number
  total_seconds: number
  games: GametimeGameLine[]
  members: GametimeMemberLine[]
  heatmap: GametimeHeatCell[]
  now_playing: GametimeNowPlaying[]
  longest: { user_id: number; username: string; game_name: string; seconds: number } | null
}
/** Tracked games beyond LoL (backend/router_tracking.py, 1.6.0). */
export interface TrackedStatField {
  key: string
  kind: 'int' | 'float'
  total: boolean
  record: boolean
}

export interface TrackedGameInfo {
  key: string
  name: string
  enabled: boolean
  identity: 'steam' | 'account'
  regions: string[]
  categories: string[]
  stats: TrackedStatField[]
  sort: string
  catalog_game_id: number | null
}

/** What the game's labels hook says about a pick (a ship): its display name,
 *  and for World of Warships its tier, class and nation. null when the
 *  server doesn't know the pick (yet). */
export interface PickInfo {
  label: string
  tier?: number
  class?: string
  nation?: string
}

export interface TrackingTopPick {
  /** The game's own id for it (a ship's numeric id, as text). */
  pick: string
  games: number
  info: PickInfo | null
}

export interface TrackingBoard {
  user_id: number
  username: string
  avatar_url: string | null
  games: number
  wins: number
  losses: number
  draws: number
  win_rate: number | null
  totals: Record<string, number>
  averages: Record<string, number>
  /** The member's most played picks, at most 3, the most recent first on a tie. */
  top_picks: TrackingTopPick[]
}

export interface TrackingRecord {
  stat: string
  value: number
  user_id: number
  username: string
  avatar_url: string | null
  match_id: number
}

export interface TrackingStats {
  game_key: string
  matches: number
  players: TrackingBoard[]
  records: TrackingRecord[]
}

export interface TrackingMatchPlayer {
  user_id: number | null
  username: string | null
  player_name: string
  team: number | null
  result: 'win' | 'loss' | 'draw' | null
  stats: Record<string, number>
  pick: string | null
  pick_info: PickInfo | null
}

export interface TrackingMatch {
  id: number
  event_id: number | null
  category: string | null
  mode: string | null
  map: string | null
  duration_s: number | null
  private: boolean
  played_at: string | null
  submitted_by: string | null
  players: TrackingMatchPlayer[]
}

export interface GameAccountInfo {
  game_key: string
  account_name: string
  region: string | null
}

/** GET /api/tracking/wargaming (admin): the World of Warships ship names'
 *  source (backend/wargaming.py). The key itself never comes back. */
export interface WargamingStatus {
  configured: boolean
  realm: string
  realms: string[]
  ships_known: number
  last_refresh_at: string | null
  /** Wargaming's error code (INVALID_APPLICATION_ID…) or ours (UNREACHABLE…). */
  last_error: string | null
  refreshing: boolean
}

export interface WargamingUpdate {
  /** Empty or absent: keep the key there is. */
  application_id?: string
  realm?: string
  clear?: boolean
}

/** GET /api/push/public-key (backend/router_push.py). `enabled` is the admin's
 *  push_enabled switch; every other /api/push route answers 404 while it's off. */
// ── Duels: chess between two members (backend duels.py, router_duels.py) ─────

export interface DuelMove {
  ply: number
  uci: string
  san: string
  created_at: string
}

/** A line of the players' chat. Always written by one of the two players. */
export interface DuelMessage {
  id: number
  user_id: number
  content: string
  created_at: string
}

export type DuelStatus = 'pending' | 'expired' | 'active' | 'finished' | 'declined' | 'cancelled'
export type DuelSide = 'white' | 'black'

export interface Duel {
  id: number
  game: string
  status: DuelStatus
  challenger: User
  opponent: User
  white: User | null
  black: User | null
  result: DuelSide | 'draw' | null
  end_reason: string | null
  move_days: number
  /** The position; the server is the only referee, the client just draws it. */
  fen: string | null
  ply: number
  /** Goes up with every change: what a poll sends back to get a 204. */
  rev: number
  turn: DuelSide | null
  in_check: boolean
  draw_offered_by: number | null
  pieces_lost: { white: number; black: number }
  created_at: string
  expires_at: string
  started_at: string | null
  last_move_at: string | null
  finished_at: string | null
  move_deadline: string | null
  closes_at: string | null
  /** Only in the full view of one game. */
  moves: DuelMove[] | null
  /** Only in the full view of one game: the players' chat, oldest first. */
  messages: DuelMessage[] | null
  /** Only for the player whose turn it is (UCI: "e2e4", "e7e8q"). */
  legal_moves: string[]
  can_claim_timeout: boolean
  /** One of the two players, while the game is played and a day after it ends. */
  can_chat: boolean
}

export interface DuelRecord {
  wins: number
  draws: number
  losses: number
}

export interface DuelRules {
  max_incoming: number
  max_outgoing: number
  move_days: number[]
  default_move_days: number
  challenge_days: number
  abandon_days: number
  win_xp: number
  win_xp_per_month: number
  xp_min_ply: number
}

export interface DuelsOverview {
  active: Duel | null
  incoming: Duel[]
  outgoing: Duel[]
  live: Duel[]
  record: DuelRecord
  rules: DuelRules
}

export interface DuelLeaderboardEntry {
  user: User
  /** 1 a win, ½ a draw. */
  points: number
  games: number
  wins: number
  draws: number
  losses: number
}

export interface DuelMember {
  user: User
  in_game: boolean
  waiting: number
  can_challenge: boolean
  reason: 'playing_you' | 'challenge_waiting' | 'you_have_one_waiting' | 'queue_full' | null
}

export type DuelAction =
  | 'accept' | 'decline' | 'cancel' | 'resign'
  | 'draw-offer' | 'draw-accept' | 'draw-decline' | 'claim-timeout'

// ── Chess against the computer (backend bot_games.py, router_duel_bot.py) ────
// Only the Elo moves: no win/draw/loss tally, no XP, nothing in the duels' record.

export type BotResult = 'win' | 'draw' | 'loss'
/** How a game can end, as the browser reports it. The bot never resigns. */
export type BotEnd =
  | 'checkmate' | 'stalemate' | 'insufficient_material' | 'repetition' | 'fifty_moves' | 'move_limit'
  | 'resignation'

export interface BotGame {
  id: number
  bot_elo: number
  /** The member's colour. */
  color: DuelSide
  status: 'playing' | 'finished'
  /** The member's result. */
  result: BotResult | null
  /** "abandoned": another game was started while this one was open. */
  end_reason: BotEnd | 'abandoned' | null
  plies: number
  rating_before: number | null
  rating_after: number | null
  started_at: string
  finished_at: string | null
}

/** What a bot of the ladder is worth now, win, draw or loss (Elo points). */
export interface BotLevel {
  bot_elo: number
  win: number
  draw: number
  loss: number
}

export interface BotRating {
  rating: number
  /** The first games: the Elo still moves fast. */
  provisional: boolean
  /** The strongest bot beaten. */
  best_win: number | null
}

export interface BotMe extends BotRating {
  open_game: BotGame | null
  last_game: BotGame | null
  next_color: DuelSide
  /** The first bot of the ladder. */
  start: number
  levels: BotLevel[]
}

export interface BotStartResult {
  game: BotGame
  /** The game that was still open, now counted lost. */
  abandoned: BotGame | null
  rating: number
}

export interface BotFinishResult extends BotRating {
  game: BotGame
}

export interface BotLeaderboardEntry extends BotRating {
  user: User
}
