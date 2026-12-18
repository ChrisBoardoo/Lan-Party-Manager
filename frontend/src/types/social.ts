import type { User } from './core'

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
  /** 1.8.0: an interactive WAN Warmup session card embedded in the message. */
  warmup?: WarmUpSession | null
}

// ── WAN Warmups (express online between-LAN gaming sessions) ────────────────

export type WarmUpRsvpStatus = 'in' | 'late' | 'out'

export interface WarmUpRsvp {
  user_id: number
  username: string
  avatar_url: string | null
  status: WarmUpRsvpStatus
  updated_at?: string | null
}

export interface WarmUpSession {
  id: number
  created_by: number
  creator_username: string
  creator_avatar_url: string | null
  event_id: number | null
  chat_message_id: number | null
  game_name: string
  note: string | null
  starts_at: string
  expires_at: string
  max_players: number | null
  status: 'open' | 'cancelled'
  in_count: number
  late_count: number
  my_status: WarmUpRsvpStatus | null
  rsvps: WarmUpRsvp[]
  recap_posted_at?: string | null
  created_at?: string | null
}

export interface WarmUpActiveResponse {
  sessions: WarmUpSession[]
  pre_lan_count: number
  next_lan_title: string | null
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
