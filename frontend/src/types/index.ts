export interface User {
  id: number
  username: string
  email?: string  // omitted by the API for non-self/non-admin viewers (privacy)
  role: 'admin' | 'treasurer' | 'user'
  avatar_url: string | null
  phone?: string | null  // optional contact for settling shared costs; self/admin only
  clothing_size: string | null
  is_meal_prep_volunteer: boolean
  is_tournament_organizer: boolean
  profile_complete: boolean
  is_active: boolean
  deleted_at?: string | null  // set by admin full-deletion; distinct from is_active — see backend/router_users.py
  created_at: string
  discord_username?: string | null  // set when a Discord account is linked (self/admin only)
  steam_username?: string | null  // set when a Steam account is linked (self/admin only) — link-only, see md/2.features/Steam_Link.md
  riot_id?: string | null  // "GameName#TAG", typed on the profile (self/admin only) — see backend/riot_id.py
  has_password?: boolean  // false for Discord-only accounts; gates the unlink action
  last_seen?: string | null  // last presence heartbeat (server UTC)
  is_online?: boolean  // computed server-side: heartbeat within the online window
}

// One row of the admin-only deleted-accounts history (Settings). Not a User —
// a deleted row's own username/email are scrubbed, so this surfaces
// deleted_username (captured before scrubbing) instead. See backend/schemas.py.
export interface DeletedUser {
  id: number
  deleted_username: string | null
  deleted_at: string
}

export interface Expense {
  id: number
  description: string
  amount: number
  category: string
  date: string
  created_by: number
  paid_by?: number | null
  event_id: number | null
  created_at: string
  creator: User
  payer?: User | null
}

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
  /** Round-robin BO1 only. */
  allow_draws: boolean
  organizer_id: number
  event_id: number | null
  organizer: User
  teams: Team[]
  matches: Match[]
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

export interface LanEvent {
  id: number
  title: string
  description: string | null
  location: string | null
  start_date: string
  end_date: string
  capacity: number | null
  cover_image_url: string | null
  rsvp_count: number
  my_rsvp: 'in' | 'out' | null
  my_arrival_date: string | null
  my_departure_date: string | null
  // From the event's first day: a member can't change their own stay any
  // more, only a treasurer or an admin can (it moves everyone's share).
  attendance_locked: boolean
  attendees: EventAttendee[]
  created_by: number
  created_at: string
  creator: User
}

export interface EventAttendee {
  user_id: number
  username: string
  avatar_url: string | null
  arrival_date: string | null
  departure_date: string | null
}

export interface EventInvite {
  id: number
  event_id: number
  code: string
  event_title: string
  capacity: number | null
  rsvp_count: number
  seats_left: number | null
  created_by: number
  created_at: string
}

export interface EventInviteValidation {
  valid: boolean
  full: boolean | null
  event_id: number | null
  event_title: string | null
  event_start: string | null
  event_end: string | null
}

export interface ProRataShare {
  user_id: number
  username: string
  avatar_url: string | null
  nights: number
  arrival_date?: string
  departure_date?: string
  percentage: number
  amount: number
  // Deleted account: can only be taken out of the split, not given new dates.
  deleted?: boolean
}

export interface SettlementLine {
  from_user_id: number
  from_username: string
  to_user_id: number
  to_username: string
  to_phone?: string | null  // only present for the debtor (viewer) of this line
  amount: number
  // true = a payment the debtor recorded (amount = what was sent); false =
  // still owed. A paid line no longer counts as debt.
  paid: boolean
  payment_id?: number | null
  // The debtor can't log in any more: the treasurer records their payment.
  from_inactive?: boolean
  // Still-owed line that differs from the frozen plan because of a transfer
  // outside it (Trésorerie 2.0): a debtor sent elsewhere, money to pass on, or
  // an overpayment to give back.
  label?: 'redirected' | 'pass_on' | 'give_back' | null
  // Recorded transfer (paid line): when, the note, who entered it.
  transfer_id?: number | null
  transferred_on?: string | null
  note?: string | null
  recorded_by_user_id?: number | null
  recorded_by_username?: string | null
  on_behalf?: boolean
}

export interface TransferInput {
  from_user_id: number
  to_user_id: number
  amount: number
  transferred_on: string
  note?: string
}

export interface ProRataResult {
  total_expenses: number
  event_id: number | null
  event_title: string | null
  event_start: string | null
  event_end: string | null
  total_nights: number
  total_person_nights: number
  shares: ProRataShare[]
  settlements: SettlementLine[]
  // Frozen plan: lines only move for the people a transfer concerns.
  plan?: { frozen: boolean; frozen_on: string | null }
}

export interface LiveStream {
  id: number
  channel_name: string
  title: string | null
  is_active: boolean
  stream_type: 'channel' | 'clip'
  clip_slug: string | null
  created_by: number
  created_at: string
  creator: User
}

export interface LiveStatus {
  is_live: boolean
  game: string
  viewers: number
  title: string
}

export interface MediaReactionCount {
  emoji: string
  count: number
  mine: boolean
  /** Who reacted, oldest first — feeds the hover/long-press tooltip. Empty on
   *  the public recap share, where reactor names are deliberately dropped. */
  users: string[]
}

export interface MediaItem {
  id: number
  filename: string
  original_name: string
  file_type: 'image' | 'video'
  mime_type: string
  file_size: number
  url: string
  thumbnail_url: string | null
  caption: string | null
  event_id: number | null
  uploaded_by: number
  created_at: string
  uploader: User
  reactions: MediaReactionCount[]
  reaction_total: number
}

// ── Recap ─────────────────────────────────────────────────────────────────────

export interface BadgeAward {
  // A code, not a label — the strings live in i18n under badges.<code>.label/.desc
  code: string
  user_id: number
  username: string
  avatar_url: string | null
  value: number | null
}

// Crew XP — derived on read server-side (backend/xp.py). Codes, not labels:
// sources are i18n `xp.source.<code>`, titles `xp.title.<title>`.
export interface XpLine {
  code: string
  count: number
  xp: number
}

export interface XpSummary {
  user_id: number
  total: number
  level: number
  level_floor: number
  next_level_at: number
  title: string
  breakdown: XpLine[]
}

/** One objective of the month's contract; `code` is an i18n key
 *  (`quests.objective.<code>`), `progress` is capped at `target`. */
export interface QuestObjective {
  code: string
  target: number
  progress: number
  done: boolean
  /** rsvp_next: the LAN to answer. */
  event_title?: string | null
  /** minigame: the score a run needs to count, per game ("1:00"). */
  min_runs?: { game: string; score: string }[]
}

export interface QuestContract {
  /** "YYYY-MM" */
  month: string
  ends_on: string
  /** Today included. */
  days_left: number
  required: number
  xp: number
  done: boolean
  objectives: QuestObjective[]
}

// Hub "Customize" mode (lib/hubLayout.ts, /api/users/me/hub-layout).
export type HubBlockId =
  | 'contract' | 'stats' | 'roster' | 'chat' | 'activity'
  | 'xp' | 'minigames' | 'duels' | 'hallOfFame' | 'recentMedia' | 'shortcuts'
export type HubZone = 'full' | 'main' | 'side'
export interface HubBlockState {
  id: HubBlockId
  zone: HubZone
  hidden: boolean
}

export interface XpCrewEntry {
  user_id: number
  username: string
  avatar_url: string | null
  total: number
  level: number
  title: string
}

export interface RecapChampion {
  team_name: string
  color: string | null
  members: string[]
}

export interface RecapTournament {
  tournament_id: number
  game_name: string
  bracket_type: string
  match_count: number
  champion: RecapChampion | null
}

export interface RecapMoney {
  total_expenses: number
  currency: string
  per_person_avg: number
  settled_lines: number
  total_lines: number
}

export interface Recap {
  event: {
    id: number
    title: string
    start_date: string
    end_date: string
    cover_image_url: string | null
    nights: number
  }
  attendance: {
    attendee_count: number
    total_person_nights: number
    longest_stay: number
    first_arrival: string | null
    last_departure: string | null
  }
  tournaments: RecapTournament[]
  mvp: { user_id: number; username: string; avatar_url: string | null; wins: number } | null
  media: {
    total: number
    photo_count: number
    video_count: number
    top: MediaItem[]
  }
  // null when treasury is off — and ALWAYS null on a public share link.
  money: RecapMoney | null
  badges: BadgeAward[]
  /** Revealed trophies of this edition (empty when the feature is off). */
  trophies: RecapTrophy[]
  /** Attendees who said they have an item of the crew's merch (empty when off). */
  merch_owners?: { user_id: number; username: string; avatar_url: string | null }[]
  generated_at: string
  shared: boolean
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

export interface RecapShare {
  event_id: number
  token: string | null
}

// ── My Setup ──────────────────────────────────────────────────────────────────

/** The fixed component vocabulary. These are simultaneously the UserSetup column
 *  names and the i18n keys (`setup.field.<key>`) — mirrored from SETUP_FIELDS in
 *  backend/schemas.py. Keep the two in step; the label lives in the translation
 *  bundle, never in the database. */
export const SETUP_FIELDS = [
  'motherboard', 'cpu', 'cooler', 'graphics_card', 'ram', 'power_supply',
  'fans', 'storage', 'pc_case', 'display', 'keyboard', 'mouse', 'headset', 'mic',
] as const
export type SetupFieldKey = typeof SETUP_FIELDS[number]

export const MAX_SETUP_PHOTOS = 5
export const MAX_SETUP_CUSTOM_FIELDS = 10

export type SetupComponents = Record<SetupFieldKey, string | null>

export interface SetupCustomField {
  id: number
  label: string
  value: string | null
}

export interface SetupPhoto {
  id: number
  url: string
  caption: string | null
}

export interface Setup {
  user_id: number
  username: string
  avatar_url: string | null
  components: SetupComponents
  custom_fields: SetupCustomField[]
  photos: SetupPhoto[]
  has_content: boolean
  reactions: MediaReactionCount[]
  reaction_total: number
}

/** The public view. Deliberately has no user_id, role, or presence fields —
 *  see SetupSharedOut in backend/schemas.py. */
export interface SharedSetup {
  username: string
  avatar_url: string | null
  components: SetupComponents
  custom_fields: SetupCustomField[]
  photos: SetupPhoto[]
}

export interface SetupShare {
  token: string | null
}

export interface ActivityLogEntry {
  id: number
  user_id: number
  action: string
  entity_type: string | null
  entity_id: number | null
  description: string
  created_at: string
  user: User
  /** Hydrated only when entity_type is "media" — lets the Hub feed show a
   *  thumbnail and open it in the same Lightbox as the gallery. */
  media: MediaItem | null
  reactions: MediaReactionCount[]
  reaction_total: number
}

export interface AuditLogEntry {
  id: number
  admin_id: number
  action: string
  details: string | null
  created_at: string
  admin: User
}

export interface AppSetting {
  key: string
  value: string | null
}

export interface Sponsor {
  id: number
  event_id: number
  name: string
  banner_url: string | null
  banner_type: 'image' | 'video' | null
  link_url: string | null
  sort_order: number
  created_at: string
}

export interface Prize {
  id: number
  event_id: number
  title: string
  description: string | null
  photo_url: string | null
  sort_order: number
  created_at: string
}

// ── Planning ("Calendar View") ──────────────────────────────────────────────
// Times are naive local ISO strings ("2026-11-14T23:00:00", the instance's
// local time, no offset): see lib/planningTime.ts.

export interface ScheduleBlock {
  id: number
  event_id: number
  game: string
  status: 'proposed' | 'locked'
  // The proposed slot; equals the locked slot while locked. Null on a
  // pre-1.6.0 proposal that never got a time ("to place").
  proposed_start: string | null
  proposed_end: string | null
  locked_start: string | null
  locked_end: string | null
  color: string | null   // palette key; null = derived from the game name
  created_by: number
  created_by_username: string | null
  created_at: string
  // Answers to the current proposed slot, from members still "in".
  yes_count: number
  no_count: number
  my_response: boolean | null
  yes_users: string[]
  can_edit: boolean      // move, resize, rename, recolor, delete
  can_lock: boolean      // lock, unlock
}

export interface PlanningEvent {
  event_id: number
  event_start: string    // ISO date
  event_end: string      // ISO date
  can_propose: boolean   // effective toggle (event override or global default)
  can_vote: boolean
  my_arrival_date: string | null
  my_departure_date: string | null
  is_attending: boolean  // do I have an "in" RSVP? (gates answering)
  // A planning day runs from start_hour to end_hour the next morning (10, 4).
  planning_day_start_hour: number
  planning_day_end_hour: number
  blocks: ScheduleBlock[]
}

export interface Announcement {
  id: number
  message: string
  level: 'info' | 'alert'
  event_id: number | null
  created_by: number
  created_at: string
  expires_at: string | null
}

export type ClothingSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL'

// ── Kiosk / Big Screen ─────────────────────────────────────────────────────────

export interface KioskTeamSide {
  name: string | null
  color: string | null
  score: number
}

export interface KioskMatch {
  tournament: string
  round: string
  status: 'in_progress' | 'pending'
  team_a: KioskTeamSide
  team_b: KioskTeamSide
}

export interface KioskStanding {
  rank: number
  team_name: string
  color: string | null
  wins: number
  losses: number
  draws: number
  points: number
  played: number
}

export interface KioskAttendee {
  username: string
  avatar_url: string | null
  online: boolean
  /** The avatar frame they wear (backend cosmetics.py); null: none. */
  frame?: FrameKey | null
}

export interface KioskChampion {
  tournament_id: number
  game_name: string
  team_name: string
  color: string | null
  members: string[]
  decided_at: string | null
}

/** One #LoveWall item. Reactions are counts only — who reacted never reaches
 *  the shared screen. `love_pick` marks the most-reacted item in scope. */
export interface KioskMedia {
  id: number
  url: string
  caption: string | null
  file_type: 'image' | 'video'
  thumbnail_url: string | null
  uploader: string | null
  uploader_avatar_url: string | null
  created_at: string | null
  reactions: { emoji: string; count: number }[]
  reaction_total: number
  love_pick: boolean
}

export interface KioskSummary {
  server_time: string
  event: {
    id: number
    title: string
    location: string | null
    start_date: string
    end_date: string
    cover_image_url: string | null
  } | null
  countdown: { label: string; target: string } | null
  matches: KioskMatch[]
  standings: KioskStanding[]
  arrivals: { expected: number; online: number; attendees: KioskAttendee[] }
  up_next: { game: string; locked_start: string; locked_end: string }[]
  media: KioskMedia[]
  media_total: number
  media_reactions_total: number
  /** Whether a post made while the display runs interrupts it with a drop. */
  live_drop: boolean
  announcements: { id: number; message: string; level: 'info' | 'alert'; created_at: string }[]
  gear: {
    pledged_count: number
    open_request_count: number
    bringing: { name: string; by: string | null }[]
    needs: string[]
  } | null
  champion: KioskChampion | null
  wifi: WifiConfig | null
  join_url: string | null
  trophies: KioskTrophy[]
  /** Open trophy votes of the current event: turnout only, never names. */
  trophy_vote: KioskTrophyVote | null
  /** The crew's game servers (permanent + current event's), never with a password. */
  servers: KioskServer[]
  /** The crew's merch, when its kiosk scene is switched on: no price, no link. */
  merch?: KioskMerchItem[]
}

export interface KioskMerchItem {
  name: string
  photo_url: string
  owners: { username: string; avatar_url: string | null }[]
  owners_total: number
}

export interface KioskServer {
  game: string
  name: string | null
  address: string
  port: number
}

/** A game server typed in by an admin (backend router_servers.py). `event_id`
 *  null = permanent, shown on every LAN's page. The password is for signed-in
 *  members only — the kiosk never gets it. */
export interface GameServer {
  id: number
  game_id: number
  game_name: string
  name: string | null
  address: string
  port: number
  password: string | null
  steam_join: boolean
  event_id: number | null
  event_title: string | null
}

export interface GameServerInput {
  game_name: string
  name: string | null
  address: string
  port: number
  password: string | null
  steam_join: boolean
  event_id: number | null
}

/** An item of the crew's merch showcase (backend router_merch.py). The price
 *  is indicative ("from"), in cents of the instance currency: the real one is
 *  on the shop, where members order. LPM takes no order. */
export interface MerchItem {
  id: number
  name: string
  description: string | null
  price_cents: number | null
  link_url: string
  /** The shop's host name, for "Order on shop.example.com". */
  link_host: string
  sort_order: number
  featured: boolean
  /** In order: the first is the front, the second the back. */
  photos: { id: number; url: string }[]
  /** Active members who declared they own one. */
  owners: { id: number; username: string; avatar_url: string | null }[]
  /** Whether the member asking owns one. */
  owned: boolean
  owned_size: string | null
  owned_color: string | null
}

export interface MerchItemInput {
  name: string
  description: string | null
  price_cents: number | null
  link_url: string
  sort_order: number
  featured: boolean
}

export interface KioskTrophyVote {
  eligible: number
  done: number
  trophies: { edition_id: number; name: string; emoji: string | null; image_url: string | null; voters: number }[]
}

/** Guest WiFi. `security` is the WIFI: QR payload's T: value. */
export interface WifiConfig {
  ssid: string
  password: string | null
  security: 'WPA' | 'WEP' | 'nopass'
  hidden: boolean
}

export interface KioskAdmin {
  enabled: boolean
  token: string | null
}

// ── Gear / BYO ("who's bringing what") ─────────────────────────────────────────

export interface GearItem {
  id: number
  event_id: number
  name: string
  category: string | null
  quantity: number
  note: string | null
  is_request: boolean
  pledged_by: number | null
  pledged_username: string | null
  pledged_avatar_url: string | null
  created_by: number
  created_at: string
}

export interface GearEvent {
  event_id: number
  items: GearItem[]
  pledged_count: number
  open_request_count: number
}

export interface GearSuggestion {
  name: string
  category: string | null
  quantity: number
  times_brought: number
  last_event_title: string | null
}

// ── Event checklist (private packing list) ─────────────────────────────────────
// Fixed vocabulary — these names are BOTH the ChecklistItems keys and the i18n
// keys (`checklist.field.<key>`), mirrored from CHECKLIST_FIXED_FIELDS in
// backend/schemas.py. Keep the two in step; the label lives in the translation
// bundle, never in the database.
export const CHECKLIST_FIXED_FIELDS = [
  'computer', 'screen', 'screen_psu', 'keyboard_mouse', 'cables',
  'mousepad', 'headset', 'vanity', 'backpack',
] as const
export type ChecklistFieldKey = typeof CHECKLIST_FIXED_FIELDS[number]

export const MAX_CHECKLIST_CUSTOM_FIELDS = 10

export type ChecklistItems = Record<ChecklistFieldKey, boolean>

export interface ChecklistCustomField {
  id: number
  label: string
  checked: boolean
}

export interface Checklist {
  event_id: number
  items: ChecklistItems
  custom_fields: ChecklistCustomField[]
  started: boolean
  progress_checked: number
  progress_total: number
}

export interface ChecklistSuggestion {
  source_event_id: number
  source_event_title: string
  items: ChecklistItems
  custom_fields: ChecklistCustomField[]
}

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

// ── Groceries ("courses") ────────────────────────────────────────────────────

export interface GroceryItem {
  id: number
  event_id: number
  category: string | null
  name: string
  quantity: string | null
  assigned_to: number | null
  assigned_username: string | null
  assigned_avatar_url: string | null
  is_bought: boolean
  created_by: number
  created_at: string
}

export interface GroceryEvent {
  event_id: number
  items: GroceryItem[]
  bought_count: number
  total_count: number
}

export interface GroceryImportResult {
  imported: number
  unmatched_usernames: string[]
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

export const CLOTHING_SIZES: ClothingSize[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']

// ── Craving Chat (per-event pre-LAN hype chat) ──────────────────────────────

export interface ChatReaction {
  emoji: string
  count: number
  mine: boolean
  users?: string[]
}

export interface ChatMessageReplyPreview {
  id: number
  username: string
  content: string
  /** Lot 3: a picture, shown as "Photo" when the caption is empty. */
  has_image?: boolean
}

/** Lot 3 / v3: a quick poll's choice, with its count and voter usernames. */
export interface ChatPollOption {
  id: number
  label: string
  count: number
  voters?: string[]
}

export interface ChatPoll {
  options: ChatPollOption[]
  total: number
  my_option_id: number | null
  expires_at?: string | null
  closed?: boolean
}

export interface ChatLinkPreview {
  url: string
  title: string | null
  description: string | null
  image_url: string | null
  site_name: string | null
}

export interface ChatMessage {
  id: number
  event_id: number
  user_id: number
  username: string
  avatar_url: string | null
  is_admin: boolean
  content: string
  created_at: string
  edited_at: string | null
  is_mine: boolean
  reply_to: ChatMessageReplyPreview | null
  reactions: ChatReaction[]
  link_preview: ChatLinkPreview | null
  mentions: ChatMention[]
  /** Lot 3: a photo (WebP) or a GIF; the content is then its caption, maybe empty. */
  image_url?: string | null
  /** Lot 3: a poll, whose question is the content. */
  poll?: ChatPoll | null
}

export interface ChatMention {
  user_id: number
  username: string
}

/** A LAN of the chat thread: where its separator goes (backend router_chat.py). */
export interface ChatLan {
  id: number
  title: string
  start_date: string
  end_date: string
}

/** Someone who can be @-mentioned in the chat: every active member. */
export interface ChatMember {
  user_id: number
  username: string
  avatar_url: string | null
}

/** GET /chat/messages: a page of the continuous thread, oldest first. */
export interface ChatThread {
  messages: ChatMessage[]
  has_more: boolean
  lans: ChatLan[]
  members: ChatMember[]
  /** False until the crew has a LAN: a message belongs to one. */
  can_write: boolean
  /** Lot 2: where I had read up to (the "New messages" line), and how many
   *  members have read my latest message (a count, never names). */
  last_read_id: number
  seen_by: { message_id: number; count: number } | null
}

/** GET /chat/unread (lot 2): the badge, and my notification choice. */
export interface ChatUnread {
  count: number
  notify_all: boolean
}

export interface PinnedMessage {
  id: number
  user_id: number
  username: string
  avatar_url: string | null
  content: string
  created_at: string
  has_image?: boolean
}

export const EXPENSE_CATEGORIES = [
  'general',
  'food',
  'drinks',
  'equipment',
  'accommodation',
  'transport',
  'games',
  'prizes',
]


// ── Cards & boosters (backend/cards.py) ──────────────────────────────────────

export type CardRarity = 'common' | 'epic'
export type BoosterSource = 'attendance' | 'trophy' | 'xp_level' | 'purchase' | 'souvenir' | 'daily'

export type SouvenirFrame = 'white' | 'blue' | 'black' | 'red' | 'green' | 'gold' | 'artifact'
export type SouvenirFoil = 'none' | 'holo' | 'gold' | 'rainbow'
export type SouvenirFilter = 'none' | 'vintage' | 'noir' | 'vivid' | 'warm' | 'cold'

/** A Souvenir card's look (backend schemas.SouvenirDesign, lib/souvenirDesign.ts):
 *  named values, #rrggbb text colours (null = the frame's own ink), short texts. */
export interface SouvenirDesign {
  frame: SouvenirFrame
  foil: SouvenirFoil
  filter: SouvenirFilter
  zoom: number
  type_line?: string | null
  flavor?: string | null
  stat?: string | null
  title_color?: string | null
  type_color?: string | null
  flavor_color?: string | null
  stat_color?: string | null
}

/** The trophy a Souvenir card was made from, while its edition is revealed. */
export interface SouvenirTrophy {
  name: string
  emoji: string | null
  winners: string[]
}

/** What a card shows. `kind` "member" (or absent): a member as printed on a
 *  card of one edition (LAN) — `image_url` is null when they had no photo, or
 *  their account was deleted (`departed`). `kind` "souvenir": a card of the
 *  LAN's Souvenir deck — no member; `number` / `edition_size` are its place in
 *  the deck, `image_url` is null once it's withdrawn. */
export interface CardFace {
  kind?: 'member' | 'souvenir'
  user_id: number | null
  username: string | null
  image_url: string | null
  xp_level: number | null
  event_id: number
  event_title: string
  year: number | null
  number: number | null
  edition_size: number
  trophies: string[]
  departed: boolean
  // Souvenirs only.
  caption?: string | null
  emoji?: string | null
  focus_x?: number | null
  focus_y?: number | null
  withdrawn?: boolean
  trophy?: SouvenirTrophy | null
  design?: Partial<SouvenirDesign> | null
}

export interface CardItem {
  id: number
  /** With `rarity`, the card's type: identical duplicates share it. */
  face_id: number
  rarity: CardRarity
  kind: 'pulled' | 'signature'
  slot: number
  source_type: BoosterSource | 'signature'
  /** Opened, or received by a trade. */
  obtained_at: string | null
  /** Set when it came by a trade. */
  acquired_at?: string | null
  /** Who it was traded from (collection only). */
  acquired_from?: string | null
  face: CardFace
}

/** A booster before it's opened: never its content. */
export interface Booster {
  id: number
  source_type: BoosterSource
  /** Players (the crew's faces) or the LAN's Souvenir deck. */
  kind?: 'members' | 'souvenirs'
  event_id: number
  event_title: string
  size: number
  epic_rate: number
  granted_at: string | null
  opened_at: string | null
}

export interface CardsMe {
  boosters: Booster[]
  xp_balance: number | null
  booster_price: number
  purchases_per_week: number
  /** Purchases left this rolling week; null when XP is off. */
  purchases_left: number | null
  /** When the next purchase frees up, once the weekly limit is reached. */
  next_purchase_at: string | null
  /** Trade offers waiting for my answer; null when trading is off. */
  trades_pending?: number | null
  /** Today's daily booster (backend cards.daily_status); null when it has nothing to draw from
   *  (no locked Souvenir deck, and no LAN with someone else in it). */
  daily?: DailyBooster | null
  /** Recycling duplicates (backend cards.recycle_status); null when it's off. */
  recycle?: RecycleStatus | null
}

/** Spendable XP per recycled common duplicate, how many pay per calendar month, how many still pay this one. */
export interface RecycleStatus {
  xp_per_card: number
  per_month: number
  paid_left: number
}

/** Avatar frames (backend cosmetics.py): the Souvenir foils. */
export type FrameKey = 'holo' | 'gold' | 'rainbow'
/** A name colour, unlocked by owning a frame (cosmetics.NAME_COLORS, lib/nameColors.ts). */
export type NameColorKey = 'gold' | 'coral' | 'rose' | 'lilac' | 'sky' | 'cyan' | 'mint' | 'lime'

/** GET /cosmetics/me: spendable balance (null when XP is off), the frames, what I wear. */
export interface CosmeticsShop {
  balance: number | null
  frames: { key: FrameKey; price: number; owned: boolean }[]
  frame: FrameKey | null
  name_color: NameColorKey | null
}

/** What a member wears (GET /cosmetics/crew, by user id). */
export interface CosmeticStyle {
  frame: FrameKey | null
  name_color: NameColorKey | null
}

export interface RecycleResult {
  recycled: number
  /** Spendable XP it brought: 0 once this month's paid recycles are used. */
  xp: number
  me: CardsMe
}

/** "earned": granted today; "waiting": nothing done with the crew yet today;
 *  "complete": every locked deck and the latest LAN's Players collected, Epics included.
 *  A daily booster is Souvenirs or Players (`kind`), drawn where the member misses the most. */
export interface DailyBooster {
  status: 'earned' | 'waiting' | 'complete'
  size: number
}

export interface BoosterOpening {
  booster: Booster
  cards: CardItem[] // slot order: an Epic is always last
  new_member_ids: number[]
  /** Souvenir cards the owner had no copy of before this booster. */
  new_face_ids?: number[]
}

export interface CollectionMember {
  user_id: number
  username: string
  image_url: string | null
  departed: boolean
  count: number
  epic_count: number
  cards: CardItem[]
}

/** One card type in a collection, for trading: copies held, how many can be
 *  given (all but one, never the signature), listed in the market or not, and
 *  the card ids an offer can use. */
export interface CardTypeInfo {
  face_id: number
  rarity: CardRarity
  count: number
  tradable: number
  listed: boolean
  card_ids: number[]
}

/** One number of a Souvenir deck in an album. Not held: the number alone (and
 *  whether it was withdrawn) — an album never gives the deck away. */
export interface AlbumSlot {
  number: number | null
  withdrawn: boolean
  count: number
  epic_count: number
  cards: CardItem[]
}

/** A member's album of one locked Souvenir deck. */
export interface CardAlbum {
  deck_id: number
  event_id: number
  event_title: string
  year: number | null
  size: number
  /** Numbers held. */
  collected: number
  slots: AlbumSlot[]
}

export interface CardCollection {
  owner_id: number
  members: CollectionMember[]
  collected: number
  crew_size: number
  /** Players and Souvenirs. */
  total_cards: number
  epic_cards: number
  types?: CardTypeInfo[]
  decks?: CardAlbum[]
}

// ── Souvenir decks (backend/souvenirs.py) ────────────────────────────────────

/** A locked deck, for the purchase picker. */
export interface SouvenirDeckSummary {
  id: number
  event_id: number
  event_title: string
  year: number | null
  size: number
  locked_at: string | null
}

/** A card in the deck's editor: what members will see, plus its sources and a
 *  preview (the photo, or the winner's avatar, until the lock copies it). */
export interface SouvenirEditorCard extends CardFace {
  face_id: number
  media_id: number | null
  event_trophy_id: number | null
  preview_url: string | null
  /** The grid's light image: a draft photo card's gallery thumbnail, else null. */
  thumbnail_url: string | null
}

/** A member's pending request to withdraw a card. */
export interface SouvenirRequest {
  id: number
  face_id: number
  event_id: number
  number: number | null
  caption: string | null
  requester: TradeMember
  reason: string | null
  created_at: string | null
}

/** A deck in its editor (admins only, draft or locked). */
export interface SouvenirDeck {
  id: number
  event_id: number
  event_title: string
  status: 'draft' | 'locked'
  locked_at: string | null
  min_cards: number
  max_cards: number
  cards: SouvenirEditorCard[]
  requests: SouvenirRequest[]
}

export interface SouvenirPhoto {
  media_id: number
  url: string
  thumbnail_url: string | null
  caption: string | null
  uploader: string | null
  reactions: number
  in_deck: boolean
}

export interface SouvenirTrophySuggestion {
  event_trophy_id: number
  name: string
  emoji: string | null
  winners: TradeMember[]
  in_deck: boolean
}

/** What a card can be made from: the LAN's photos (most reacted first) and its
 *  revealed trophies. */
export interface SouvenirSuggestions {
  photos: SouvenirPhoto[]
  trophies: SouvenirTrophySuggestion[]
}

/** A new card (a photo, a trophy, or both) or a card's change. Look fields
 *  (caption, emote, framing, design) always; position and photo in a draft only. */
export interface SouvenirCardInput {
  media_id?: number | null
  event_trophy_id?: number | null
  caption?: string | null
  emoji?: string | null
  focus_x?: number | null
  focus_y?: number | null
  position?: number
  design?: SouvenirDesign | null
}

// ── Card trades (backend/card_trades.py) ─────────────────────────────────────

export interface TradeMember {
  id: number
  username: string
  avatar_url: string | null
}

export type TradeStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'

/** An offer. `give` is the proposer's side, `take` the recipient's. */
export interface CardTrade {
  id: number
  status: TradeStatus
  /** Cancelled only: withdrawn by its author, or a card moved since. */
  closed_reason: 'proposer' | 'unavailable' | null
  note: string | null
  created_at: string | null
  decided_at: string | null
  expires_at: string
  listing_id: number | null
  proposer: TradeMember
  recipient: TradeMember
  give: CardItem[]
  take: CardItem[]
}

export interface CardTrades {
  received: CardTrade[]
  sent: CardTrade[]
  history: CardTrade[]
}

/** A duplicate up for trade; `card` is the copy an offer asks for. */
export interface CardListing {
  id: number
  owner: TradeMember
  card: CardItem
  note: string | null
  created_at: string | null
  mine: boolean
  /** How many of this type the viewer holds (0 = missing). */
  viewer_count: number
}

export interface TradeSuggestion {
  member: TradeMember
  they_give: CardItem[]
  i_give: CardItem[]
}

/** Settings → Backup → cloud copy (backend/router_cloud_backup.py). The rclone
 *  remote and the encryption password are write-only: never in here. */
export interface CloudBackupStatus {
  last_run_at: string | null
  last_ok_at: string | null
  ok: boolean | null
  error: string | null
  trigger: string | null
  db_bytes: number
  files: number
  bytes: number
  duration_s: number | null
}

export interface CloudBackupConfig {
  enabled: boolean
  configured: boolean
  remote_name: string | null
  remote_type: string | null
  password_set: boolean
  path: string
  keep_days: number
  running: boolean
  rclone_version: string | null
  status: CloudBackupStatus | null
}

export interface CloudBackupUpdate {
  enabled?: boolean
  remote?: string
  password?: string
  path?: string
  keep_days?: number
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
export interface PushPublicKey {
  /** The instance's VAPID public key, base64url — what the browser subscribes with. */
  public_key: string | null
  enabled: boolean
}

/** POST /api/push/subscriptions: the browser's PushSubscription.toJSON(), plus
 *  whether this device also wants the crew announcements. */
export interface PushSubscriptionInput {
  endpoint: string
  keys: { p256dh: string; auth: string }
  announcements?: boolean
}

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
