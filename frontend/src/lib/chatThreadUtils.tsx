import type { ReactNode } from 'react'
import ExternalLink from '../components/ui/ExternalLink'
import { parseUtc } from './formatDate'
import type { ChatLan, ChatMention, ChatMessage, ChatReaction } from '../types'

// WhatsApp-style per-sender name color (bubble background stays uniform —
// only the username label above each message is colorized) — crew feedback
// asked for this explicitly and said it's fine to step outside the app's
// normal orange-accent-only palette for it. Admins keep the real accent
// color instead of a hashed one, same idea as the [ADMIN] role tag elsewhere.
export const USER_COLORS = ['#34d399', '#60a5fa', '#a78bfa', '#f472b6', '#fbbf24', '#22d3ee', '#fb923c', '#4ade80']

// A quick-pick row alongside the free-text OS-picker input — covers the
// common cases in one click for anyone who doesn't know/want the Win+. /
// Ctrl+Cmd+Space shortcut, without giving up the free-text option entirely.
export const QUICK_REACTIONS = ['👍', '😀', '🤣', '😢', '😮', '❤️']

// Lot 3: what the backend takes (router_chat.post_image, schemas.ChatMessageCreate).
export const CHAT_IMAGE_MAX_BYTES = 12 * 1024 * 1024
export const CHAT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const POLL_MIN_OPTIONS = 2
export const POLL_MAX_OPTIONS = 6
export const POLL_OPTION_MAX_LEN = 60

export const EDIT_WINDOW_MS = 10 * 60 * 1000
export const DRAFT_STORAGE_KEY = 'lpm-chat-draft'
export const SPELL_LANG_STORAGE_KEY = 'lpm_chat_spell_lang'
export const SWIPE_MAX_PX = 64
export const PRESS_DELAY_MS = 120
export const DOUBLE_TAP_MS = 280
export const DOUBLE_TAP_POP_MS = 550
export const HIGHLIGHT_MS = 1600
export const LOAD_OLDER_TOP_PX = 120

export const POLL_DURATION_PRESETS: readonly { value: number | null; labelKey: string }[] = [
  { value: 15, labelKey: 'cravingChat.pollDuration15m' },
  { value: 60, labelKey: 'cravingChat.pollDuration1h' },
  { value: 1440, labelKey: 'cravingChat.pollDuration24h' },
  { value: null, labelKey: 'cravingChat.pollDurationNone' },
]

export const MAX_MENTION_SUGGESTIONS = 6
export const MAX_EMOTE_SUGGESTIONS = 8

export const TYPING_EXPIRE_MS = 4000
export const TYPING_SEND_THROTTLE_MS = 2000

/** Most messages the thread keeps in memory as it lives: the newest ones, so
 *  a chat open for days on the Hub doesn't hold every message pushed since it
 *  opened (Piste D, 1.6.0). Scrolling up loads older pages (backend
 *  router_chat.PAGE_SIZE each) and raises the cap, up to CHAT_MESSAGES_MAX. */
export const CHAT_MESSAGES_KEPT = 200
export const CHAT_MESSAGES_MAX = 1000

/** Two messages of the same member this close show the name once (lot 1, point 6). */
export const GROUP_GAP_MS = 5 * 60_000

/** Touch: a press this long opens a message's menu; a swipe this far right replies (point 2). */
export const LONG_PRESS_MS = 360
// How long after the finger that opened the menu lifts its items ignore a
// click (see menuAction).
export const MENU_GHOST_MS = 400
// Room the menu needs below the top of its bubble (four touch-sized items);
// with less, it opens upward (see opensUp).
export const MENU_ROOM_PX = 200
export const SWIPE_REPLY_PX = 60

export interface ChatOnlineMember {
  id: number
  username: string
  avatar_url: string | null
}

export type SpellLang = 'fr' | 'en'

export type ThreadRow = { kind: 'lan'; lan: ChatLan } | { kind: 'message'; message: ChatMessage }
export type ChatRow =
  | { kind: 'unread' }
  | { kind: 'lan'; lan: ChatLan }
  | { kind: 'day'; day: string }
  | { kind: 'message'; message: ChatMessage; grouped: boolean }

/** A quote of a message (reply, pin): its text, or "Photo" for a picture
 *  without a caption — with a camera in front when there's a picture. */
export function quoteText(content: string, hasImage: boolean | undefined, photo: string): string {
  if (!hasImage) return content
  return `📷 ${content || photo}`
}

// Trailing punctuation (".", ",", a closing paren someone typed after the
// link, …) is peeled off a matched URL so "check https://x.com/y." doesn't
// swallow the period into the href.
const URL_SRC = 'https?:\\/\\/[^\\s<]+'
const TRAILING_PUNCT_RE = /[.,!?;:'")\]]+$/

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// "<3" is the one shorthand kept outside the colon-code convention below —
// short enough (2 chars, no letters) that a discovery UI would be overkill,
// so it just converts on sight like before.
const RAW_EMOTES: [RegExp, string][] = [[/<3/g, '❤️']]

// Discord/Slack-style ":code:" shortcodes — discoverable in the composer by
// typing ":" (see EMOTE_SUGGESTIONS wiring below), matched case-insensitively
// here so ":xd:", ":Xd:" and ":XD:" all resolve without separate entries per
// case. Order is the same order suggestions appear in the autocomplete
// dropdown, so keep the most-used ones near the top.
export const EMOTE_CODES: { code: string; emoji: string }[] = [
  { code: 'smile', emoji: '🙂' },
  { code: 'lol', emoji: '😂' },
  { code: 'rofl', emoji: '🤣' },
  { code: 'xd', emoji: '😆' },
  { code: 'wink', emoji: '😉' },
  { code: 'love', emoji: '😍' },
  { code: 'cry', emoji: '😭' },
  { code: 'sad', emoji: '🙁' },
  { code: 'angry', emoji: '😠' },
  { code: 'fire', emoji: '🔥' },
  { code: 'clap', emoji: '👏' },
  { code: 'eyes', emoji: '👀' },
  { code: 'gg', emoji: '🎮' },
]

function replaceEmoticons(text: string): string {
  let result = RAW_EMOTES.reduce((acc, [re, emoji]) => acc.replace(re, emoji), text)
  for (const { code, emoji } of EMOTE_CODES) {
    result = result.replace(new RegExp(`:${code}:`, 'gi'), emoji)
  }
  return result
}

// One combined pass, not two independent ones: URLs and @mentions are split
// out of the same text with a single alternation so neither pass can eat
// into a match the other one would also have claimed. @mentions are only
// ever highlighted against `mentions` — the server-confirmed list this exact
// message actually resolved (see router_chat.py's _resolve_mentions) — never
// a blind client-side regex, so a stray "@notarealuser" never lights up.
// Case-insensitive throughout: the server matches mentions case-insensitively
// too (so "@crosswax" in the raw text still needs to highlight even though
// the resolved username is "CrossWax"), and it's a harmless bonus for URLs.
function highlightMatches(text: string, query: string): ReactNode {
  if (!query) return text
  const re = new RegExp(`(${escapeRegExp(query)})`, 'gi')
  const parts = text.split(re)
  if (parts.length === 1) return text
  return parts.map((chunk, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-accent/35 text-foreground px-0.5 rounded-[1px]">
        {chunk}
      </mark>
    ) : (
      chunk
    ),
  )
}

export function renderMessageContent(text: string, mentions: ChatMention[], highlightQuery?: string) {
  // Longest-first so a shorter mentioned username can't shadow a match that
  // should have consumed a longer one sharing the same prefix.
  const names = [...new Set(mentions.map((m) => m.username))].sort((a, b) => b.length - a.length)
  const mentionSrc = names.map((n) => `@${escapeRegExp(n)}(?=$|\\s|[.,!?;:])`).join('|')
  const combinedRe = new RegExp(`(${URL_SRC}${mentionSrc ? `|${mentionSrc}` : ''})`, 'gi')
  const query = highlightQuery?.trim() ?? ''

  return text.split(combinedRe).map((part, i) => {
    if (i % 2 === 0) {
      const converted = replaceEmoticons(part)
      return query ? <span key={i}>{highlightMatches(converted, query)}</span> : converted
    }
    if (/^https?:\/\//i.test(part)) {
      // ExternalLink, not a plain <a target="_blank">: inside the desktop
      // app's embedded iframe, target="_blank" has nowhere to open into
      // (Tauri spawns no window for it) and the click is a silent no-op —
      // see desktopapp/src-tauri/src/main.rs's open_external doc comment.
      // ExternalLink already handles both cases (real anchor in a browser
      // tab, routes through the shell's system-browser opener when embedded).
      const trailing = part.match(TRAILING_PUNCT_RE)?.[0] ?? ''
      const url = trailing ? part.slice(0, -trailing.length) : part
      return (
        <span key={i}>
          <ExternalLink href={url} className="underline decoration-white/50 hover:decoration-white break-all">
            {url}
          </ExternalLink>
          {trailing}
        </span>
      )
    }
    return (
      // A deliberate, one-off exception to md/13.uxui/UXUI.md's orange-accent-only
      // palette — explicitly asked for a distinct gold (#DBB844) so an
      // @mention reads as its own kind of highlight, not just "another
      // accent-colored thing" competing visually with the rest of the UI.
      <span key={i} className="font-bold text-[#DBB844] bg-[#DBB844]/15 rounded-sm px-0.5">
        {part}
      </span>
    )
  })
}

export function colorForUser(userId: number, isAdmin: boolean): string {
  if (isAdmin) return '#FF3D00'
  let hash = 0
  for (let i = 0; i < String(userId).length; i++) hash = (hash * 31 + userId) | 0
  return USER_COLORS[Math.abs(hash) % USER_COLORS.length]
}

export function formatPollRemaining(expiresAt: string, nowMs: number): string | null {
  const ms = parseUtc(expiresAt).getTime() - nowMs
  if (ms <= 0) return null
  if (ms >= 86_400_000) {
    const days = Math.floor(ms / 86_400_000)
    const hours = Math.floor((ms % 86_400_000) / 3_600_000)
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (ms >= 3_600_000) {
    const hours = Math.floor(ms / 3_600_000)
    const mins = Math.floor((ms % 3_600_000) / 60_000)
    return mins > 0 ? `${hours}h ${String(mins).padStart(2, '0')}m` : `${hours}h`
  }
  if (ms >= 60_000) {
    return `${Math.ceil(ms / 60_000)} min`
  }
  return `${Math.max(1, Math.ceil(ms / 1000))} s`
}

export function normalizeSpellLang(raw: string | undefined | null): SpellLang {
  return raw?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

export function readStoredSpellLang(fallback: string | undefined): SpellLang {
  try {
    const stored = localStorage.getItem(SPELL_LANG_STORAGE_KEY)
    if (stored === 'fr' || stored === 'en') return stored
  } catch {
    // Private mode / quota: ignore
  }
  return normalizeSpellLang(fallback)
}

export function writeStoredSpellLang(lang: SpellLang) {
  try {
    localStorage.setItem(SPELL_LANG_STORAGE_KEY, lang)
  } catch {
    // Private mode / quota: ignore
  }
}

export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
}

export function formatClockTime(iso: string): string {
  const d = parseUtc(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function readStoredDraft(): string {
  try { return sessionStorage.getItem(DRAFT_STORAGE_KEY) ?? '' } catch { return '' }
}

export function writeStoredDraft(value: string) {
  try {
    if (value) sessionStorage.setItem(DRAFT_STORAGE_KEY, value)
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Private mode / quota: ignore
  }
}

/** Merges messages into the list by id, in id order, keeping the newest
 *  CHAT_MESSAGES_KEPT. A message I send can
 *  arrive twice — in the POST's response and on the socket's next tick, which
 *  pushes the sender's own messages too — so appending blindly showed it
 *  twice, and React, given two children with the same key, then left one copy
 *  stale. `keepExisting`: don't overwrite a copy already in the list (the
 *  POST's response can be older than what the socket pushed). */
export function mergeMessages(
  prev: ChatMessage[], incoming: ChatMessage[], keepExisting = false, keep = CHAT_MESSAGES_KEPT,
): ChatMessage[] {
  const byId = new Map(prev.map((m) => [m.id, m]))
  for (const m of incoming) {
    if (!keepExisting || !byId.has(m.id)) byId.set(m.id, m)
  }
  return Array.from(byId.values()).sort((a, b) => a.id - b.id).slice(-keep)
}

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A message's local day, YYYY-MM-DD: compared with a LAN's start_date. */
function localDay(iso: string): string {
  return isoDay(parseUtc(iso))
}

/** Optimistic WhatsApp-style reaction toggle/replace (one reaction per member
 *  per message) so taps feel instantaneous on mobile and desktop before the
 *  server confirms. */
export function applyOptimisticReaction(
  reactions: ChatReaction[],
  emoji: string,
  username?: string,
): ChatReaction[] {
  const existingMine = reactions.find((r) => r.mine)
  const removingSame = existingMine?.emoji === emoji
  const next: ChatReaction[] = []

  for (const r of reactions) {
    if (r.mine) {
      const nextCount = r.count - 1
      if (nextCount > 0) {
        next.push({
          ...r,
          count: nextCount,
          mine: false,
          users: username && r.users ? r.users.filter((u) => u !== username) : r.users,
        })
      }
    } else {
      next.push(r)
    }
  }

  if (removingSame) return next

  const idx = next.findIndex((r) => r.emoji === emoji)
  if (idx >= 0) {
    const target = next[idx]
    const nextUsers = username
      ? Array.from(new Set([...(target.users ?? []), username])).sort((a, b) => a.localeCompare(b))
      : target.users
    next[idx] = { ...target, count: target.count + 1, mine: true, users: nextUsers }
  } else {
    next.push({ emoji, count: 1, mine: true, users: username ? [username] : [] })
  }
  return next
}

/** The thread with a separator where each LAN starts: before the first message
 *  of its first day or later. At the very top only when the whole thread is
 *  loaded (`complete`): above a page, the LAN may have started earlier. */
export function withLanSeparators(messages: ChatMessage[], lans: ChatLan[], complete: boolean): ThreadRow[] {
  const rows: ThreadRow[] = []
  let previous: string | null = complete ? '' : null
  for (const message of messages) {
    const day = localDay(message.created_at)
    if (previous !== null) {
      for (const lan of lans) {
        if (previous < lan.start_date && lan.start_date <= day) rows.push({ kind: 'lan', lan })
      }
    }
    rows.push({ kind: 'message', message })
    previous = day
  }
  return rows
}

/** What the thread shows: the LAN separators, a day separator ("Today",
 *  "Yesterday", a date) when the day changes, and each message marked
 *  `grouped` when it follows one of the same member's within GROUP_GAP_MS on
 *  the same day — its name isn't repeated (lot 1, point 6). */
export function threadRows(
  messages: ChatMessage[], lans: ChatLan[], complete: boolean, unreadAfter = 0,
): ChatRow[] {
  const rows: ChatRow[] = []
  let prev: ChatMessage | null = null
  // Lot 2: a "New messages" line before the first one of others past where I
  // had read (never for someone who has read nothing yet: all would be new).
  let unreadMarked = unreadAfter <= 0
  for (const row of withLanSeparators(messages, lans, complete)) {
    if (row.kind === 'lan') {
      rows.push(row)
      prev = null
      continue
    }
    const m = row.message
    const day = localDay(m.created_at)
    const newDay = !prev || localDay(prev.created_at) !== day
    if (newDay) rows.push({ kind: 'day', day })
    if (!unreadMarked && m.id > unreadAfter && !m.is_mine) {
      rows.push({ kind: 'unread' })
      unreadMarked = true
    }
    const grouped = !!prev && !newDay && prev.user_id === m.user_id
      && parseUtc(m.created_at).getTime() - parseUtc(prev.created_at).getTime() < GROUP_GAP_MS
    rows.push({ kind: 'message', message: m, grouped })
    prev = m
  }
  return rows
}
