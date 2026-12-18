import type { BadgeAward, FrameKey } from './cards'
import type { User } from './core'

export interface TeamMember {
  id: number
  player_name: string
  user_id: number | null
}

export interface Team {
  id: number
  team_name: string
  score: number
  color: string | null
  seed: number | null
  members: TeamMember[]
}

/** 1, 3 or 5: a match is won by the first side to `best_of // 2 + 1` games. */
export type BestOf = 1 | 3 | 5

/** One game of a match as the server stores it. winner_team_id null = a draw
 *  (round-robin BO1 with draws allowed only). points_* are the optional
 *  free score of that game (kills, goals…): display only, they decide nothing. */
export interface MatchGame {
  game_number: number
  winner_team_id: number | null
  points_a: number | null
  points_b: number | null
}

/** One game as it is entered: who won it, by side, plus the optional points.
 *  The body of PUT …/result and POST …/report is `{ games: GameInput[] }`,
 *  and a player's pending declaration comes back in this shape. */
export interface GameInput {
  winner: 'a' | 'b' | 'draw'
  points_a?: number | null
  points_b?: number | null
}

export interface Match {
  id: number
  round: string
  round_number: number
  match_number: number
  team_a_id: number | null
  team_b_id: number | null
  /** Games won once the match has games; a legacy match (no games) keeps
   *  whatever was typed there, kills included. */
  score_a: number
  score_b: number
  winner_id: number | null
  status: 'pending' | 'in_progress' | 'completed'
  team_a: Team | null
  team_b: Team | null
  /** Copied from the tournament when the bracket was generated (the final
   *  gets final_best_of); 1 for every match from before 1.6.0. */
  best_of: number
  /** In order. Empty for a match not played yet and for a legacy match. */
  games: MatchGame[]
  /** A player's pending declaration, game by game (null = none). */
  reported_games: GameInput[] | null
  reported_score_a: number | null   // pending self-service report (null = none)
  reported_score_b: number | null
  reported_by: number | null
  notified_ready_at?: string | null
  stage?: string
  group_index?: number | null
}

export interface TournamentFfaResult {
  id: number
  round_number: number
  team_id: number
  placement: number | null
  points: number
}

export interface Tournament {
  id: number
  game_name: string
  /** Shared-catalog game; null for a legacy tournament not yet attached. */
  game_id: number | null
  bracket_type: string
  event_type: 'team' | 'individual'
  status: string
  max_team_size: number
  /** Locked, like bracket_type, once the bracket is generated. */
  best_of: number
  /** Elimination only; null = the final is played like every other match. */
  final_best_of: number | null
  /** Round-robin / Swiss / Groups BO1 only. */
  allow_draws: boolean
  third_place_match?: boolean
  group_count?: number | null
  swiss_rounds?: number | null
  ffa_rounds?: number | null
  allow_bracket_reset?: boolean
  organizer_id: number
  event_id: number | null
  organizer: User
  teams: Team[]
  matches: Match[]
  ffa_results?: TournamentFfaResult[]
  created_at: string
}

export interface RoundRobinStanding {
  team_id: number
  team_name: string
  color: string | null
  seed: number | null
  wins: number
  losses: number
  draws: number
  points: number
  played: number
  /** Summed over the matches that have games (0 for legacy ones). */
  games_won: number
  games_lost: number
  buchholz?: number
  group_index?: number | null
}

export interface HallOfFameEntry {
  user_id: number
  username: string
  avatar_url: string | null
  wins: number
  participations: number
}

// ── Per-game stats (derived server-side from completed matches) ──────────────

/** A catalog game for the tournament picker, with the hints it's ordered by. */
export interface TournamentGame {
  id: number
  name: string
  genre: string | null
  default_max_players: number | null
  is_custom: boolean
  tournament_count: number
  owner_count: number
  planned: boolean
}

export interface GameStatsSummary {
  game_id: number
  name: string
  genre: string | null
  tournaments: number
  matches: number
  players: number
  leader: { user_id: number; username: string; avatar_url: string | null; wins: number } | null
}

export interface PlayerGameStatsLine {
  user_id: number
  username: string
  avatar_url: string | null
  played: number
  wins: number
  losses: number
  draws: number
  /** null below 3 matches played — too few to rank on. */
  win_rate: number | null
  tournaments: number
  titles: number
}

export interface GameStatsDetail {
  game_id: number
  name: string
  genre: string | null
  tournaments: number
  matches: number
  players: PlayerGameStatsLine[]
}

export interface UserGameStatsLine {
  game_id: number
  name: string
  played: number
  wins: number
  losses: number
  draws: number
  win_rate: number | null
  tournaments: number
  titles: number
}

export interface UnlinkedTournament {
  id: number
  game_name: string
  event_id: number | null
  status: string
  created_at: string
}
// ── Trophies ──────────────────────────────────────────────────────────────────
// Crew-defined honours. Name/description/citation are free text in the crew's
// own words — unlike BadgeAward, which is an i18n code.

export interface TrophyBrief {
  id: number
  name: string
  emoji: string | null
  image_url: string | null
  description: string | null
}

/** A cabinet entry (admin). */
export interface Trophy extends TrophyBrief {
  sort_order: number
  archived_at: string | null
  awarded_count: number
  last_award: { username: string; event_title: string } | null
}

export type TrophyMode = 'vote' | 'direct'
export type TrophyStatus = 'draft' | 'voting' | 'closed' | 'revealed'

export interface TrophyWinner {
  user_id: number
  username: string
  avatar_url: string | null
  citation: string | null
  /** Admins only. */
  vote_count: number | null
}

/** One trophy in play at one event. Members get no winners before the reveal
 *  and never a tally; `my_vote` is only ever the viewer's own ballot. */
export interface TrophyEdition {
  id: number
  event_id: number
  trophy: TrophyBrief
  mode: TrophyMode
  status: TrophyStatus
  revealed_at: string | null
  winners: TrophyWinner[]
  voters_count: number
  eligible_count: number
  my_vote: number | null
  tally: { user_id: number; username: string; avatar_url: string | null; votes: number }[] | null
}

export interface TrophyNominee {
  user_id: number
  username: string
  avatar_url: string | null
}

/** The viewer's open trophy votes (GET /trophies/ballot) — the vote modal's
 *  data. `nudge_id` changes when an admin sends a reminder. */
export interface TrophyBallot {
  event_id: number
  event_title: string
  editions: TrophyEdition[]
  nominees: TrophyNominee[]
  nudge_id: number | null
}

/** What a trophy-night action (open/close every vote, nudge) did. */
export interface TrophyBulkResult {
  changed: number
  notified: number
  editions: TrophyEdition[]
}

export interface UserTrophy {
  edition_id: number
  trophy: TrophyBrief
  event_id: number
  event_title: string
  event_start_date: string
  citation: string | null
  revealed_at: string | null
}

export interface RecapTrophy {
  trophy: TrophyBrief
  winners: { user_id: number; username: string; avatar_url: string | null; citation: string | null }[]
}

export interface KioskTrophy {
  edition_id: number
  name: string
  emoji: string | null
  image_url: string | null
  winners: { username: string; avatar_url: string | null; citation: string | null; frame?: FrameKey | null }[]
  revealed_at: string | null
}
// ── Tournament XP Predictions (1.7.0) ─────────────────────────────────────────

export type PredictionStatus = 'pending' | 'won' | 'lost' | 'refunded'

export interface MatchPredictionSelf {
  predicted_team_id: number
  wager_xp: number
  status: PredictionStatus
  payout_xp: number
  net_xp: number
}

export interface MatchPredictionSummary {
  match_id: number
  total_xp: number
  count: number
  team_a_xp: number
  team_b_xp: number
  team_a_pct: number
  team_b_pct: number
  is_open: boolean
  viewer_is_participant: boolean
  my_prediction: MatchPredictionSelf | null
}

export interface TournamentPredictionsOut {
  tournament_id: number
  xp_balance: number
  min_wager: number
  max_wager: number
  presets: number[]
  matches: MatchPredictionSummary[]
}

export interface RivalrySourceLine {
  source: 'tournaments' | 'duels' | 'tracked' | string
  wins: number
  losses: number
  draws: number
  played: number
}

export interface RivalrySummary {
  viewer_id: number
  opponent_id: number
  opponent_username: string
  opponent_avatar_url: string | null
  wins: number
  losses: number
  draws: number
  played: number
  win_rate: number | null
  label: 'nemesis' | 'punching_bag' | 'even' | null
  by_source: RivalrySourceLine[]
}

export interface MyRivalriesOut {
  nemesis: RivalrySummary | null
  punching_bag: RivalrySummary | null
  opponents: RivalrySummary[]
}

export interface WeeklyChallenge {
  week_key: string
  challenge_key: string
  current: number
  target: number
  completed: boolean
  completed_at: string | null
  days_remaining: number
}
