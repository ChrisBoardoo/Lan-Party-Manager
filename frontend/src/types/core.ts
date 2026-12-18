import type { MediaItem, MediaReactionCount } from './social'

export type UserLiveStatus = 'gaming' | 'available' | 'eating' | 'napping'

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
  is_architect?: boolean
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
  login_streak?: number
  best_login_streak?: number
  live_status?: UserLiveStatus | null
  live_status_note?: string | null
  live_status_until?: string | null
  last_nudge_email_at?: string | null
  weekly_digest_opt_in?: boolean
}

export interface NudgePreview {
  user_id: number
  username: string
  email: string
  days_inactive: number
  last_nudge_email_at: string | null
  cooldown_active: boolean
  smtp_configured: boolean
  subject: string
  plain_body: string
  html_body: string
  highlights: string[]
}

export interface UpdateCheckResult {
  current_version: string
  latest_version: string | null
  update_available: boolean
  release_url: string
  status: 'ok' | 'offline'
}

export interface AchievementItem {
  code: string
  category: 'onboarding' | 'social' | 'lan' | 'gaming' | 'cards' | 'night' | string
  xp: number
  repeatable: boolean
  max_tier: number
  secret: boolean
  requires_feature: string | null
  unlocked: boolean
  tier: number
  times_earned: number
  xp_awarded: number
  progress: number
  target: number
  unlocked_at: string | null
  last_unlocked_at: string | null
}

export interface AchievementSummary {
  user_id: number
  username: string
  unlocked_count: number
  total_count: number
  login_streak: number
  best_login_streak: number
  items: AchievementItem[]
}

// One row of the admin-only deleted-accounts history (Settings). Not a User —
// a deleted row's own username/email are scrubbed, so this surfaces
// deleted_username (captured before scrubbing) instead. See backend/schemas.py.
export interface DeletedUser {
  id: number
  deleted_username: string | null
  deleted_at: string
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
  achievement?: {
    code: string
    times_earned: number
    tier: number
    xp_delta: number
  } | null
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
export type ClothingSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL'
export const CLOTHING_SIZES: ClothingSize[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']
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
