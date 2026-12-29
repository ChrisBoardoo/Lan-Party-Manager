import type { FrameKey } from './cards'
import type { User, UserLiveStatus } from './core'
import type { FloorplanMarker, FloorplanSeatBooking, FloorplanTable } from './logistics'
import type { KioskTrophy } from './tournaments'

export interface EventLiveSlot {
  id: number
  game: string
  start: string
  end: string
  color: string | null
}

export interface EventLiveSummary {
  event_id: number
  event_title: string
  is_live: boolean
  server_time: string
  now_slots: EventLiveSlot[]
  next_slots: EventLiveSlot[]
  active_tournaments: {
    id: number
    game_name: string
    bracket_type: string
    status: string
    pending_matches: number
  }[]
  upcoming_meals: {
    id: number
    slot: string
    title: string
    chef_username: string | null
  }[]
  my_seat_number: number | null
  checked_in_count?: number
  crew_statuses: {
    user_id: number
    username: string
    avatar_url: string | null
    live_status: UserLiveStatus
    live_status_note: string | null
  }[]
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
// ── Kiosk / Big Screen ─────────────────────────────────────────────────────────

export interface KioskTeamSide {
  name: string | null
  color: string | null
  score: number
}

export interface KioskMatchPredictions {
  total_xp: number
  count: number
  team_a_pct: number
  team_b_pct: number
}

export interface KioskMatch {
  tournament: string
  round: string
  status: 'in_progress' | 'pending'
  team_a: KioskTeamSide
  team_b: KioskTeamSide
  predictions?: KioskMatchPredictions | null
  seats_a?: number[]
  seats_b?: number[]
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

export interface KioskFlashEvent {
  id: string
  media_id: number
  image_url: string
  thumbnail_url?: string | null
  caption?: string | null
  triggered_by: string
  triggered_at: string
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
  /** Latest soundboard jingle triggered by a member (fresh < 60 s). */
  soundboard_event?: KioskSoundEvent | null
  /** Latest Flash LAN photo dropped onto the Kiosk (fresh < 60 s). */
  flash_event?: KioskFlashEvent | null
  /** Latest Day-D physical seat check-in welcome banner (fresh < 25 s). */
  checkin_event?: KioskCheckinEvent | null
  /** Ambient 3D venue floorplan snapshot for the projector scene (when configured). */
  floorplan?: KioskFloorplan | null
  /** Discrete "LAN Party Manager" corner sign-off (default ON, admin opt-out). */
  show_signature?: boolean
  crew_name?: string | null
  crew_tagline?: string | null
}

export interface KioskFloorplan {
  room_width_m: number
  room_depth_m: number
  room_height_m: number
  seat_width_m: number
  tables: FloorplanTable[]
  markers: FloorplanMarker[]
  total_seats: number
  checked_in_count: number
  seats: FloorplanSeatBooking[]
}

export interface KioskCheckinEvent {
  id: string
  username: string
  seat_number: number
  checked_in_at: string
}

export interface KioskSoundEvent {
  id: string
  sound_id: 'airhorn' | 'victory' | 'dinner' | 'letsgo' | 'gg' | 'ready'
  triggered_by: string
  triggered_at: string
}

export interface SoundboardStatus {
  sounds: ('airhorn' | 'victory' | 'dinner' | 'letsgo' | 'gg' | 'ready')[]
  cooldown_s: number
  remaining_s: number
  last: KioskSoundEvent | null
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

// ── Collaborative LAN Bingo (1.8.0-rc2 Jalon 4) ───────────────────────────────

export interface BingoPreset {
  key: string
  label: string
}

export interface BingoCell {
  id: number
  event_id: number
  grid_size: 3 | 4
  position: number
  label: string
  status: 'open' | 'pending' | 'validated'
  claimed_by: number | null
  claimed_by_username: string | null
  claimed_by_avatar: string | null
  claimed_note: string | null
  claimed_at: string | null
  media_id: number | null
  media_url: string | null
  thumbnail_url: string | null
  validated_at: string | null
  votes_count: number
  votes_required: number
  viewer_voted: boolean
}

export interface EventBingoGrid {
  event_id: number
  grid_size: 3 | 4
  cells: BingoCell[]
  completed_lines: number[][]
  full_bingo: boolean
  stats: {
    validated: number
    pending: number
    open: number
    total: number
  }
}
