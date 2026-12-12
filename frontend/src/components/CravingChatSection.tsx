import {
  useEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type ReactNode, type TouchEvent as ReactTouchEvent,
} from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Send, Smile, ChevronDown, X, CornerUpLeft, Pencil, Trash2, Pin, PinOff, Search, Clock, Check, ArrowDown, Bell, BellOff,
  ImagePlus, Vote, Plus, ArrowLeft, Copy, WifiOff, Zap,
} from 'lucide-react'
import { CHAT_READ_EVENT } from '../hooks/useChatUnread'
import { chatApi } from '../lib/api'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { apiErrorMessage } from '../lib/apiError'
import { useCravingChat } from '../hooks/useCravingChat'
import { useAuth } from '../contexts/AuthContext'
import type { ChatLan, ChatMember, ChatMention, ChatMessage, ChatReaction, GameServer, PinnedMessage } from '../types'
import { formatDate, parseUtc } from '../lib/formatDate'
import { connectString } from '../lib/servers'
import { consumePendingShare } from '../lib/shareTarget'
import ExternalLink from './ui/ExternalLink'
import { FramedAvatar, StyledName } from './ui/Framed'
import ChatEmojiPicker, { CHAT_EMOJI_GRID } from './chat/ChatEmojiPicker'
import ChatActionSheet from './chat/ChatActionSheet'
import ChatPhotoLightbox, { type ChatPhotoItem } from './chat/ChatPhotoLightbox'
import ChatQuickActions from './chat/ChatQuickActions'
import ChatMatrixTicker from './chat/ChatMatrixTicker'

// WhatsApp-style per-sender name color (bubble background stays uniform —
// only the username label above each message is colorized) — crew feedback
// asked for this explicitly and said it's fine to step outside the app's
// normal orange-accent-only palette for it. Admins keep the real accent
// color instead of a hashed one, same idea as the [ADMIN] role tag elsewhere.
const USER_COLORS = ['#34d399', '#60a5fa', '#a78bfa', '#f472b6', '#fbbf24', '#22d3ee', '#fb923c', '#4ade80']

// A quick-pick row alongside the free-text OS-picker input — covers the
// common cases in one click for anyone who doesn't know/want the Win+. /
// Ctrl+Cmd+Space shortcut, without giving up the free-text option entirely.
const QUICK_REACTIONS = ['👍', '😀', '🤣', '😢', '😮', '❤️']

// Lot 3: what the backend takes (router_chat.post_image, schemas.ChatMessageCreate).
export const CHAT_IMAGE_MAX_BYTES = 12 * 1024 * 1024
export const CHAT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const POLL_MIN_OPTIONS = 2
export const POLL_MAX_OPTIONS = 6
export const POLL_OPTION_MAX_LEN = 60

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
const EMOTE_CODES: { code: string; emoji: string }[] = [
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
export function renderMessageContent(text: string, mentions: ChatMention[]) {
  // Longest-first so a shorter mentioned username can't shadow a match that
  // should have consumed a longer one sharing the same prefix.
  const names = [...new Set(mentions.map((m) => m.username))].sort((a, b) => b.length - a.length)
  const mentionSrc = names.map((n) => `@${escapeRegExp(n)}(?=$|\\s|[.,!?;:])`).join('|')
  const combinedRe = new RegExp(`(${URL_SRC}${mentionSrc ? `|${mentionSrc}` : ''})`, 'gi')

  return text.split(combinedRe).map((part, i) => {
    if (i % 2 === 0) return replaceEmoticons(part)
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

const EDIT_WINDOW_MS = 10 * 60 * 1000

// A minimal "WhatsApp Web"-style room: one bubble list, newest at the
// bottom, own messages right-aligned, everyone else's left-aligned. Reply
// (with a quoted blockquote), a 10-minute self-edit window, and a single
// free-text emoji reaction per person (typed via the OS's own emoji picker —
// Win+. / Ctrl+Cmd+Space work in any plain text input) round out what crew
// feedback asked for after the first live test — see md/2.features/Craving_chat_v2.md.
// Self-contained (own fetch, own error handling) so a closed/disabled room
// never takes the rest of the Hub down — same convention as
// GroceriesSection/GearSection.
interface Props {
  /** Tailwind height class(es) for the message-list box. Defaults to the
   *  compact size used inline on the Hub; CravingChatPage.tsx (the
   *  standalone page) passes a taller, viewport-relative one instead — kept
   *  as a prop rather than two copies of this component so both stay in
   *  sync automatically. */
  heightClassName?: string
  /** 'page' enables the compact native-style mobile header with back button
   *  and collapsible search when rendered fullscreen on CravingChatPage. */
  mode?: 'inline' | 'page'
  /** Back action shown in the compact mobile header when mode === 'page'. */
  onBack?: () => void
  /** Optional compact subtitle (e.g. next LAN countdown) in the mobile page header. */
  subtitle?: ReactNode
  /** Active/upcoming LAN id used by LAN quick actions (game servers). Falls back to the latest LAN in the thread. */
  activeEventId?: number | null
  /** Show the chess challenge quick action when minigames + duels are enabled. */
  duelsEnabled?: boolean
  /** Show game-server quick share when game servers are enabled. */
  serversEnabled?: boolean
}

const DRAFT_STORAGE_KEY = 'lpm-chat-draft'
const SPELL_LANG_STORAGE_KEY = 'lpm_chat_spell_lang'
const SWIPE_MAX_PX = 64
const DOUBLE_TAP_MS = 280
const HIGHLIGHT_MS = 1600
const LOAD_OLDER_TOP_PX = 120

const POLL_DURATION_PRESETS: readonly { value: number | null; labelKey: string }[] = [
  { value: 15, labelKey: 'cravingChat.pollDuration15m' },
  { value: 60, labelKey: 'cravingChat.pollDuration1h' },
  { value: 1440, labelKey: 'cravingChat.pollDuration24h' },
  { value: null, labelKey: 'cravingChat.pollDurationNone' },
]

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

type SpellLang = 'fr' | 'en'

function normalizeSpellLang(raw: string | undefined | null): SpellLang {
  return raw?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

function readStoredSpellLang(fallback: string | undefined): SpellLang {
  try {
    const stored = localStorage.getItem(SPELL_LANG_STORAGE_KEY)
    if (stored === 'fr' || stored === 'en') return stored
  } catch {
    // Private mode / quota: ignore
  }
  return normalizeSpellLang(fallback)
}

function writeStoredSpellLang(lang: SpellLang) {
  try {
    localStorage.setItem(SPELL_LANG_STORAGE_KEY, lang)
  } catch {
    // Private mode / quota: ignore
  }
}

function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
}

function formatClockTime(iso: string): string {
  const d = parseUtc(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function readStoredDraft(): string {
  try { return sessionStorage.getItem(DRAFT_STORAGE_KEY) ?? '' } catch { return '' }
}

function writeStoredDraft(value: string) {
  try {
    if (value) sessionStorage.setItem(DRAFT_STORAGE_KEY, value)
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Private mode / quota: ignore
  }
}

const MAX_MENTION_SUGGESTIONS = 6
const MAX_EMOTE_SUGGESTIONS = 8

const TYPING_EXPIRE_MS = 4000
const TYPING_SEND_THROTTLE_MS = 2000

/** Most messages the thread keeps in memory as it lives: the newest ones, so
 *  a chat open for days on the Hub doesn't hold every message pushed since it
 *  opened (Piste D, 1.6.0). Scrolling up loads older pages (backend
 *  router_chat.PAGE_SIZE each) and raises the cap, up to CHAT_MESSAGES_MAX. */
export const CHAT_MESSAGES_KEPT = 200
export const CHAT_MESSAGES_MAX = 1000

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

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A message's local day, YYYY-MM-DD: compared with a LAN's start_date. */
function localDay(iso: string): string {
  return isoDay(parseUtc(iso))
}

/** Two messages of the same member this close show the name once (lot 1, point 6). */
const GROUP_GAP_MS = 5 * 60_000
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

/** Touch: a press this long opens a message's menu; a swipe this far right replies (point 2). */
const LONG_PRESS_MS = 360
// How long after the finger that opened the menu lifts its items ignore a
// click (see menuAction).
const MENU_GHOST_MS = 400
// Room the menu needs below the top of its bubble (four touch-sized items);
// with less, it opens upward (see opensUp).
const MENU_ROOM_PX = 200
const SWIPE_REPLY_PX = 60

export type ThreadRow = { kind: 'lan'; lan: ChatLan } | { kind: 'message'; message: ChatMessage }
export type ChatRow =
  | { kind: 'unread' }
  | { kind: 'lan'; lan: ChatLan }
  | { kind: 'day'; day: string }
  | { kind: 'message'; message: ChatMessage; grouped: boolean }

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

export default function CravingChatSection({
  heightClassName = 'h-[460px]',
  mode = 'inline',
  onBack,
  subtitle,
  activeEventId,
  duelsEnabled = true,
  serversEnabled = false,
}: Props) {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const isAdmin = user?.role === 'admin'
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState(() => readStoredDraft())
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const [closed, setClosed] = useState(false)
  // The continuous thread (backend router_chat.py): the members to @-mention,
  // the LANs to mark, older pages on demand, and no writing before a first LAN.
  const [members, setMembers] = useState<ChatMember[]>([])
  const [lans, setLans] = useState<ChatLan[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [keep, setKeep] = useState(CHAT_MESSAGES_KEPT)
  const [canWrite, setCanWrite] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  // Lot 1, point 3: a message shows at once with a clock, then ✓ once the
  // server has it, or "Not sent · Retry" (the 2026-10-19 double post came from
  // a send that showed nothing while it was slow).
  const [pending, setPending] = useState<{ key: number; content: string; replyToId: number | null; failed: boolean }[]>([])
  const pendingKey = useRef(0)
  // Point 6: the thread follows new messages only when the reader is at the
  // bottom; scrolled up, a "↓ N new messages" button waits instead.
  const [atBottom, setAtBottom] = useState(true)
  const [seenUpTo, setSeenUpTo] = useState(0)
  // Point 2: long press and swipe on a bubble (phones have no hover).
  // `opened`: this press has opened the menu; menuReleasedAt: when the finger
  // that opened it lifted (see menuAction).
  const touch = useRef<{ x: number; y: number; timer: number; opened: boolean; swiping: boolean; vibrated: boolean } | null>(null)
  const menuReleasedAt = useRef(0)
  const lastTap = useRef<{ id: number; at: number } | null>(null)
  const [swipeState, setSwipeState] = useState<{ id: number; dx: number } | null>(null)
  const [pressingId, setPressingId] = useState<number | null>(null)
  const [highlightedId, setHighlightedId] = useState<number | null>(null)
  const highlightTimer = useRef<number | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [quickActionsOpen, setQuickActionsOpen] = useState(false)
  const [spellLang, setSpellLang] = useState<SpellLang>(() => readStoredSpellLang(i18n.resolvedLanguage ?? i18n.language))
  const [photoViewerId, setPhotoViewerId] = useState<number | null>(null)
  // Lot 2: where I had read up to when the thread opened, who read my latest
  // message, my notification choice; what's been marked read so far.
  const [readAtOpen, setReadAtOpen] = useState(0)
  const [seenBy, setSeenBy] = useState<{ message_id: number; count: number } | null>(null)
  const [notifyAll, setNotifyAll] = useState(false)
  const markedRead = useRef(0)
  const [openMenuId, setOpenMenuId] = useState<number | null>(null)
  const [reactingId, setReactingId] = useState<number | null>(null)
  const [reactingExpanded, setReactingExpanded] = useState(false)
  const [popoverUp, setPopoverUp] = useState(false)
  // The menu and the reaction row close on a tap anywhere else, or Escape. On
  // a phone nothing closed them before (rc2 acceptance): a menu opened by
  // mistake had to be answered with one of its actions.
  useEffect(() => {
    if (openMenuId === null && reactingId === null) return
    const close = () => {
      setOpenMenuId(null)
      setReactingId(null)
      setReactingExpanded(false)
    }
    const onPointerDown = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('[data-chat-popover]'))) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenuId, reactingId])
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [pinned, setPinned] = useState<PinnedMessage | null>(null)
  // user_id -> username, for everyone currently shown as "typing…". Entries
  // expire on their own (see the timer below) since the backend only ever
  // relays a "typing" ping, never an explicit "stopped".
  const [typingUsers, setTypingUsers] = useState<Record<number, string>>({})
  const typingTimers = useRef<Record<number, number>>({})
  const lastTypingSentAt = useRef(0)
  // Fragment typed after an in-progress "@" (e.g. "Cr" while typing
  // "@CrossWax") — null when the composer isn't mid-mention. Kept separate
  // from `draft` itself since it's derived from cursor position, not just
  // the text content.
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  // Same idea as mentionQuery, but for an in-progress ":fragment" — the hint
  // dropdown opens the instant ":" is typed (fragment === "") so the
  // available commands are discoverable, then narrows as letters follow.
  const [emoteQuery, setEmoteQuery] = useState<string | null>(null)
  const [emoteIndex, setEmoteIndex] = useState(0)
  // Client-side only, over whatever's already loaded (HISTORY_LIMIT = 200
  // messages server-side) — a short-lived, small-history room has no need
  // for a real backend search engine (see md/2.features/craving_chat_suggestions.md).
  const [searchQuery, setSearchQuery] = useState('')
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  // Lot 3: a picture waiting to go (the draft is its caption), or the choices
  // of the poll being written (the draft is its question).
  const [image, setImage] = useState<{ file: File; url: string } | null>(null)
  const [pollOptions, setPollOptions] = useState<string[] | null>(null)
  const [pollDurationMinutes, setPollDurationMinutes] = useState<number | null>(null)
  const [expandedPollVoters, setExpandedPollVoters] = useState<Record<number, boolean>>({})
  const [pollClock, setPollClock] = useState(() => Date.now())
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  const filledOptions = (pollOptions ?? []).map((o) => o.trim()).filter(Boolean)

  // Tick live poll countdowns only while at least one timed poll is still open.
  const hasActiveTimedPoll = useMemo(
    () => messages.some((m) => m.poll?.expires_at && !m.poll.closed && parseUtc(m.poll.expires_at).getTime() > pollClock),
    [messages, pollClock],
  )
  useEffect(() => {
    if (!hasActiveTimedPoll) return
    const id = window.setInterval(() => setPollClock(Date.now()), 10_000)
    return () => window.clearInterval(id)
  }, [hasActiveTimedPoll])

  const mentionMatches =
    mentionQuery === null
      ? []
      : members
          .filter((a) => a.user_id !== user?.id && a.username.toLowerCase().startsWith(mentionQuery.toLowerCase()))
          .slice(0, MAX_MENTION_SUGGESTIONS)

  const emoteMatches =
    emoteQuery === null
      ? []
      : EMOTE_CODES.filter((em) => em.code.startsWith(emoteQuery.toLowerCase())).slice(0, MAX_EMOTE_SUGGESTIONS)

  const normalizedSearch = searchQuery.trim().toLowerCase()
  const displayedMessages = normalizedSearch
    ? messages.filter(
        (m) => m.content.toLowerCase().includes(normalizedSearch) || m.username.toLowerCase().includes(normalizedSearch)
      )
    : messages

  const chatPhotos: ChatPhotoItem[] = useMemo(
    () =>
      displayedMessages
        .filter((m): m is ChatMessage & { image_url: string } => !!m.image_url)
        .map((m) => ({ id: m.id, url: m.image_url, username: m.username, caption: m.content })),
    [displayedMessages],
  )
  const photoViewerIndex = photoViewerId != null ? chatPhotos.findIndex((p) => p.id === photoViewerId) : -1

  // Auto-grow the textarea composer (1 to 5 lines), then scroll inside it.
  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`
  }, [draft])

  useEffect(() => () => {
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
  }, [])

  // The thread's newest page, the pin, the members and the LANs, once.
  useEffect(() => {
    let stale = false
    chatApi.getThread()
      .then((thread) => {
        if (stale) return
        setMessages(thread.messages)
        setMembers(thread.members)
        setLans(thread.lans)
        setHasMore(thread.has_more)
        setCanWrite(thread.can_write)
        setReadAtOpen(thread.last_read_id)
        setSeenBy(thread.seen_by)
      })
      .catch(() => { if (!stale) setClosed(true) })
      .finally(() => { if (!stale) setLoading(false) })
    chatApi.getPinned().then((p) => { if (!stale) setPinned(p) }).catch(() => {})
    chatApi.getUnread().then((u) => { if (!stale) setNotifyAll(u.notify_all) }).catch(() => { if (!stale) setNotifyAll(false) })
    return () => { stale = true }
  }, [])

  // Scrolling up: the page before the oldest loaded message, kept on screen
  // where it was (the list grows above it). The cap grows with what's loaded.
  const loadOlder = async () => {
    const oldest = messages[0]?.id
    if (!oldest || loadingOlder) return
    setLoadingOlder(true)
    const list = listRef.current
    const fromBottom = list ? list.scrollHeight - list.scrollTop : 0
    try {
      const page = await chatApi.getThread(oldest)
      const nextKeep = Math.min(CHAT_MESSAGES_MAX, keep + page.messages.length)
      setKeep(nextKeep)
      setMessages((prev) => mergeMessages(prev, page.messages, true, nextKeep))
      setHasMore(page.has_more && nextKeep < CHAT_MESSAGES_MAX)
      requestAnimationFrame(() => {
        if (list) list.scrollTop = list.scrollHeight - fromBottom
      })
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setLoadingOlder(false)
    }
  }

  // Clears every pending "typing" expiry timer on unmount/room switch —
  // otherwise a timer could fire setTypingUsers on an event room the user
  // has already navigated away from.
  useEffect(() => () => {
    Object.values(typingTimers.current).forEach((id) => window.clearTimeout(id))
  }, [])

  const { sendTyping, status: socketStatus } = useCravingChat(!closed, {
    // Unlike the activity feed (only ever gets new rows), a chat message can
    // change in place — an edit or a reaction — with no new id appearing, so
    // this upserts by id instead of only appending.
    onMessages: (incoming) => setMessages((prev) => mergeMessages(prev, incoming, false, keep)),
    onTyping: ({ user_id, username }) => {
      if (user_id === user?.id) return
      setTypingUsers((prev) => ({ ...prev, [user_id]: username }))
      if (typingTimers.current[user_id]) window.clearTimeout(typingTimers.current[user_id])
      typingTimers.current[user_id] = window.setTimeout(() => {
        setTypingUsers((prev) => {
          if (!(user_id in prev)) return prev
          const next = { ...prev }
          delete next[user_id]
          return next
        })
      }, TYPING_EXPIRE_MS)
    },
    // Point 7: deleted by their author, gone from every open chat.
    onDeleted: (ids) => {
      setMessages((prev) => prev.filter((m) => !ids.includes(m.id)))
      setPinned((pin) => (pin && ids.includes(pin.id) ? null : pin))
    },
    onPinned: setPinned,
  })

  // Scroll strictly inside the chat list container — never `scrollIntoView()`,
  // which scrolls ancestor containers including `window` (on mobile, the Hub's
  // inline chat sits below the fold and yanked the whole page down on load).
  const scrollListToBottom = () => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }

  // Down to the newest message when one arrives — by its id, not the length:
  // a page of older messages makes the list longer without anything new at
  // the bottom, and once the cap is reached a new message no longer does.
  const lastMessageId = messages[messages.length - 1]?.id
  const lastMine = !!messages[messages.length - 1]?.is_mine
  // My own message brings me down once, when it arrives — not again each time
  // `atBottom` changes: scrolling up after posting snapped straight back.
  const followedId = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (lastMessageId === undefined) return
    const arrived = followedId.current !== lastMessageId
    followedId.current = lastMessageId
    if (atBottom || (lastMine && arrived)) {
      scrollListToBottom()
      setSeenUpTo(lastMessageId)
    }
  }, [lastMessageId, lastMine, atBottom])
  const unseen = atBottom ? 0 : messages.filter((m) => m.id > seenUpTo && !m.is_mine).length

  // Lot 2: at the bottom of a visible thread, read up to its newest message —
  // a second later, once, so a burst of messages is one request. The Navbar
  // badge follows through CHAT_READ_EVENT.
  useEffect(() => {
    if (!atBottom || lastMessageId === undefined || lastMessageId <= markedRead.current) return
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== 'visible') return
      markedRead.current = lastMessageId
      chatApi.markRead(lastMessageId)
        .then((u) => window.dispatchEvent(new CustomEvent(CHAT_READ_EVENT, { detail: u.count })))
        .catch(() => { markedRead.current = 0 })  // tried again on the next message
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [atBottom, lastMessageId])

  const toggleNotify = async () => {
    try {
      const u = await chatApi.setNotify(!notifyAll)
      setNotifyAll(u.notify_all)
      push(u.notify_all ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const onListScroll = () => {
    const list = listRef.current
    if (!list) return
    const bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    if (bottom !== atBottom) setAtBottom(bottom)
    // Auto-load older messages when approaching the top of the thread.
    if (list.scrollTop < LOAD_OLDER_TOP_PX && hasMore && !loadingOlder && !normalizedSearch) {
      void loadOlder()
    }
  }

  /** Jump smoothly to a message inside the list container (never scrolls `window`)
   *  and flash it briefly with the accent outline. */
  const jumpToMessage = (targetId: number) => {
    const list = listRef.current
    if (!list) return
    const el = list.querySelector(`[data-msg-id="${targetId}"]`) as HTMLElement | null
    if (!el) return
    const listRect = list.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const nextTop = list.scrollTop + (elRect.top - listRect.top) - list.clientHeight / 2 + elRect.height / 2
    const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (typeof list.scrollTo === 'function') {
      list.scrollTo({ top: Math.max(0, nextTop), behavior: reduced ? 'auto' : 'smooth' })
    } else {
      list.scrollTop = Math.max(0, nextTop)
    }
    setHighlightedId(targetId)
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS)
  }

  const copyMessageText = async (m: ChatMessage) => {
    setOpenMenuId(null)
    if (!m.content.trim()) return
    try {
      await navigator.clipboard.writeText(m.content)
      push(t('common.copied'))
    } catch {
      push(t('errors.generic'), 'error')
    }
  }

  const sendNew = async (item: { key: number; content: string; replyToId: number | null; failed: boolean }) => {
    setPending((prev) => [...prev.filter((x) => x.key !== item.key), { ...item, failed: false }])
    try {
      const msg = await chatApi.postMessage(item.content, item.replyToId)
      setPending((prev) => prev.filter((x) => x.key !== item.key))
      setMessages((prev) => mergeMessages(prev, [msg], true, keep))
    } catch {
      setPending((prev) => prev.map((x) => (x.key === item.key ? { ...x, failed: true } : x)))
    }
  }

  // The menu and the reaction row open upward when their bubble sits too close
  // to the list's bottom edge: the list scrolls and cut them, which hid Pin and
  // Delete under the latest messages, the ones pressed most (rc2 acceptance).
  const opensUp = (bubble: Element | null) => {
    const list = listRef.current
    if (!bubble || !list) return false
    return list.getBoundingClientRect().bottom - bubble.getBoundingClientRect().top < MENU_ROOM_PX
  }

  const openMenu = (id: number, bubble: Element | null) => {
    setPopoverUp(opensUp(bubble))
    setOpenMenuId(id)
    setReactingId(null)
  }

  const touchHandlers = (m: ChatMessage) => ({
    onTouchStart: (e: ReactTouchEvent) => {
      const point = e.touches[0]
      const bubble = e.currentTarget
      const start = { x: point.clientX, y: point.clientY, timer: 0, opened: false, swiping: false, vibrated: false }
      setPressingId(m.id)
      start.timer = window.setTimeout(() => {
        start.opened = true
        setPressingId(null)
        navigator.vibrate?.(15)
        openMenu(m.id, bubble)
      }, LONG_PRESS_MS)
      touch.current = start
    },
    onTouchMove: (e: ReactTouchEvent) => {
      const start = touch.current
      const point = e.touches[0]
      if (!start) return
      const dx = point.clientX - start.x
      const dy = point.clientY - start.y
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        window.clearTimeout(start.timer)
        setPressingId(null)
      }
      if (!start.opened && dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        start.swiping = true
        const clamped = Math.min(SWIPE_MAX_PX, dx)
        setSwipeState({ id: m.id, dx: clamped })
        if (clamped >= SWIPE_REPLY_PX && !start.vibrated) {
          start.vibrated = true
          navigator.vibrate?.(12)
        }
      } else if (start.swiping && dx <= 10) {
        setSwipeState(null)
      }
    },
    onTouchEnd: (e: ReactTouchEvent) => {
      const start = touch.current
      touch.current = null
      setSwipeState(null)
      setPressingId(null)
      if (!start) return
      window.clearTimeout(start.timer)
      if (start.opened) {
        // The lift would click whatever the menu just put under the finger.
        e.preventDefault()
        menuReleasedAt.current = Date.now()
        return
      }
      const point = e.changedTouches[0]
      const dx = point.clientX - start.x
      const dy = point.clientY - start.y
      if (dx > SWIPE_REPLY_PX && Math.abs(dy) < 40) {
        startReply(m)
        return
      }
      // Double-tap on any bubble -> quick 👍 reaction (WhatsApp/Telegram style).
      if (
        Math.abs(dx) < 10
        && Math.abs(dy) < 10
        && !(e.target instanceof Element && e.target.closest('a, button, input, textarea'))
      ) {
        const now = Date.now()
        if (lastTap.current && lastTap.current.id === m.id && now - lastTap.current.at < DOUBLE_TAP_MS) {
          lastTap.current = null
          navigator.vibrate?.(10)
          void pickReaction(m.id, '👍')
        } else {
          lastTap.current = { id: m.id, at: now }
        }
      }
    },
    onTouchCancel: () => {
      if (touch.current) window.clearTimeout(touch.current.timer)
      touch.current = null
      setSwipeState(null)
      setPressingId(null)
    },
    // Android turns a long press into a context menu: ours instead.
    onContextMenu: (e: ReactMouseEvent) => {
      if (isCoarsePointer()) {
        e.preventDefault()
        if (touch.current) touch.current.opened = true
        openMenu(m.id, e.currentTarget)
      }
    },
  })

  // A menu item ignores a click that comes right after the finger that opened
  // the menu lifted: that click is the lift itself, landing on the item that
  // appeared under the finger (a message got pinned that way during the rc2
  // acceptance). touchend's preventDefault already stops it where browsers
  // follow the spec; this is for those that don't.
  const menuAction = (fn: () => void) => () => {
    if (Date.now() - menuReleasedAt.current < MENU_GHOST_MS) return
    fn()
  }

  const dayLabel = (day: string) => {
    if (day === isoDay(new Date())) return t('cravingChat.today')
    if (day === isoDay(new Date(Date.now() - 86_400_000))) return t('cravingChat.yesterday')
    return formatDate(day)
  }

  const applyUpdate = (updated: ChatMessage) => {
    setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
  }

  // Lot 3: a picture to send — the right type and size, checked here so a
  // 12 MB mistake doesn't travel first.
  const pickImage = (file: File | undefined) => {
    if (!file) return
    if (!CHAT_IMAGE_TYPES.includes(file.type)) {
      push(t('cravingChat.imageType'), 'error')
      return
    }
    if (file.size > CHAT_IMAGE_MAX_BYTES) {
      push(t('cravingChat.imageTooBig'), 'error')
      return
    }
    setImage({ file, url: URL.createObjectURL(file) })
    setPollOptions(null)
    setEditingId(null)
    composerRef.current?.focus()
  }

  const togglePoll = () => {
    setPollOptions((prev) => (prev ? null : ['', '']))
    setImage(null)
    setEditingId(null)
    composerRef.current?.focus()
  }

  const pickImageRef = useRef(pickImage)
  pickImageRef.current = pickImage

  // Consume a pending Android PWA Web Share Target payload (?shared=1).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('shared') !== '1') return
    params.delete('shared')
    const query = params.toString()
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    window.history.replaceState(null, '', cleanUrl)

    let cancelled = false
    void consumePendingShare().then((payload) => {
      if (!payload || cancelled) return
      if (payload.file) pickImageRef.current(payload.file)
      if (payload.text) {
        setDraft((prev) => {
          const next = prev ? `${prev} ${payload.text}` : payload.text!
          writeStoredDraft(next)
          return next
        })
      }
      requestAnimationFrame(() => composerRef.current?.focus())
    })
    return () => { cancelled = true }
  }, [])

  const toggleSpellLang = () => {
    setSpellLang((prev) => {
      const next: SpellLang = prev === 'fr' ? 'en' : 'fr'
      writeStoredSpellLang(next)
      return next
    })
    composerRef.current?.focus()
  }

  const startExpressPoll = () => {
    setImage(null)
    setEditingId(null)
    setReplyingTo(null)
    setEmojiPickerOpen(false)
    setPollOptions([
      t('cravingChat.quickPollYes'),
      t('cravingChat.quickPollLater'),
      t('cravingChat.quickPollNo'),
    ])
    setPollDurationMinutes(60)
    const question = t('cravingChat.quickPollQuestion')
    setDraft(question)
    writeStoredDraft(question)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  const insertQuickDraft = (text: string) => {
    setEditingId(null)
    setPollOptions(null)
    setEmojiPickerOpen(false)
    setDraft(text)
    writeStoredDraft(text)
    requestAnimationFrame(() => {
      const input = composerRef.current
      if (!input) return
      input.focus()
      input.setSelectionRange(text.length, text.length)
    })
  }

  const insertChessChallenge = () => {
    const url = typeof window !== 'undefined' ? `${window.location.origin}/minigames` : '/minigames'
    insertQuickDraft(t('cravingChat.quickChessDraft', { url }))
  }

  const insertServerShare = (server: GameServer) => {
    const label = server.name ? `${server.game_name} · ${server.name}` : server.game_name
    const pwHint = server.password ? ` ${t('cravingChat.quickServerHasPassword')}` : ''
    insertQuickDraft(`🖥️ ${label} — ${connectString(server)}${pwHint}`)
  }

  const resolvedEventId = activeEventId ?? lans[lans.length - 1]?.id ?? null

  const vote = async (messageId: number, optionId: number) => {
    try {
      applyUpdate(await chatApi.vote(messageId, optionId))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // A picture or a poll: no "sending" bubble, the composer waits (its button
  // shows it) and keeps everything if the server says no.
  const sendAttachment = async (content: string) => {
    try {
      const msg = image
        ? await chatApi.postImage(image.file, content, replyingTo?.id ?? null)
        : pollDurationMinutes != null
          ? await chatApi.postMessage(content, replyingTo?.id ?? null, filledOptions, pollDurationMinutes)
          : await chatApi.postMessage(content, replyingTo?.id ?? null, filledOptions)
      setMessages((prev) => mergeMessages(prev, [msg], true, keep))
      setImage(null)
      setPollOptions(null)
      setPollDurationMinutes(null)
      setReplyingTo(null)
      setDraft('')
      writeStoredDraft('')
      setEmojiPickerOpen(false)
      setMentionQuery(null)
      setEmoteQuery(null)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const send = async () => {
    const content = draft.trim()
    // The button is disabled while sending, Enter isn't: without this, Enter
    // again while a slow POST is in flight posted the same message twice.
    if (sendingRef.current) return
    if (pollOptions ? !content || filledOptions.length < POLL_MIN_OPTIONS : !content && !image) return
    sendingRef.current = true
    setSending(true)
    if (image || pollOptions) {
      try {
        await sendAttachment(content)
      } finally {
        sendingRef.current = false
        setSending(false)
      }
      return
    }
    try {
      if (editingId != null) {
        applyUpdate(await chatApi.editMessage(editingId, content))
        setEditingId(null)
      } else {
        // Shown at once with a clock, then ✓ (point 3): nothing to wait for here.
        void sendNew({ key: ++pendingKey.current, content, replyToId: replyingTo?.id ?? null, failed: false })
        setReplyingTo(null)
      }
      setDraft('')
      writeStoredDraft('')
      setEmojiPickerOpen(false)
      setMentionQuery(null)
      setEmoteQuery(null)
    } catch (e) {
      // The draft stays in the box: nothing was sent (a 403 after the room
      // closed, the Pi rebooting). Before 1.4.1 this failed without a word.
      push(apiErrorMessage(e, t), 'error')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const remove = async (messageId: number) => {
    setOpenMenuId(null)
    if (!(await confirm({ message: t('cravingChat.deleteConfirm'), destructive: true }))) return
    try {
      await chatApi.deleteMessage(messageId)
      setMessages((prev) => prev.filter((m) => m.id !== messageId))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const startReply = (m: ChatMessage) => {
    setReplyingTo(m)
    setEditingId(null)
    setOpenMenuId(null)
    composerRef.current?.focus()
  }

  const startEdit = (m: ChatMessage) => {
    setImage(null)
    setPollOptions(null)
    setEditingId(m.id)
    setDraft(m.content)
    setReplyingTo(null)
    setOpenMenuId(null)
    setMentionQuery(null)
    setEmoteQuery(null)
    composerRef.current?.focus()
  }

  const cancelComposerMode = () => {
    setReplyingTo(null)
    setEditingId(null)
    setImage(null)
    setPollOptions(null)
    setDraft('')
    writeStoredDraft('')
    setEmojiPickerOpen(false)
    setMentionQuery(null)
    setEmoteQuery(null)
  }

  const pickReaction = async (messageId: number, emoji: string) => {
    setReactingId(null)
    setReactingExpanded(false)
    let previous: ChatMessage | undefined
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== messageId) return msg
        previous = msg
        return { ...msg, reactions: applyOptimisticReaction(msg.reactions, emoji, user?.username) }
      }),
    )
    try {
      applyUpdate(await chatApi.react(messageId, emoji))
    } catch (e) {
      if (previous) applyUpdate(previous)
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const canEdit = (m: ChatMessage) => m.is_mine && Date.now() - parseUtc(m.created_at).getTime() < EDIT_WINDOW_MS

  const togglePin = async (m: ChatMessage) => {
    setOpenMenuId(null)
    try {
      if (pinned?.id === m.id) {
        await chatApi.unpin()
        setPinned(null)
      } else {
        // One pinned message for the whole thread: pinning another replaces it.
        if (pinned && !(await confirm(t('cravingChat.pinReplaceConfirm')))) return
        setPinned(await chatApi.pin(m.id))
      }
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // Recomputes the in-progress "@fragment" and ":fragment" (if any) from the
  // text *before* the cursor on every keystroke — not just "does the draft
  // contain an @ or : somewhere", so a finished "@CrossWax hey" or ":gg:
  // well played" earlier in the message doesn't reopen a dropdown while
  // typing further along. The two can never both match at once (the tail
  // can't simultaneously end in "@…" and ":…"), so only one dropdown is ever
  // live. Letters-only fragment for ":" — "12:30" or "https:" never matches
  // since a digit or "/" right after the colon breaks the pattern.
  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value
    setDraft(value)
    if (editingId == null) writeStoredDraft(value)
    const cursor = e.target.selectionStart ?? value.length
    const uptoCursor = value.slice(0, cursor)
    const mentionMatch = uptoCursor.match(/(?:^|\s)@(\S*)$/)
    setMentionQuery(mentionMatch ? mentionMatch[1] : null)
    setMentionIndex(0)
    const emoteMatch = uptoCursor.match(/(?:^|\s):([a-zA-Z]*)$/)
    setEmoteQuery(emoteMatch ? emoteMatch[1] : null)
    setEmoteIndex(0)

    // Throttled, not per-keystroke — the backend relays this to every other
    // connected client immediately, so there's no reason to spam the socket
    // faster than the "typing…" indicator's own expiry needs to be refreshed.
    if (value.trim() && Date.now() - lastTypingSentAt.current > TYPING_SEND_THROTTLE_MS) {
      lastTypingSentAt.current = Date.now()
      sendTyping()
    }
  }

  const insertEmoji = (emoji: string) => {
    const input = composerRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? start
    const next = draft.slice(0, start) + emoji + draft.slice(end)
    setDraft(next)
    if (editingId == null) writeStoredDraft(next)
    const caretPos = start + emoji.length
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(caretPos, caretPos)
    })
  }

  const insertMention = (attendee: ChatMember) => {
    const input = composerRef.current
    const cursor = input?.selectionStart ?? draft.length
    const uptoCursor = draft.slice(0, cursor)
    const atIndex = uptoCursor.lastIndexOf('@')
    if (atIndex === -1) { setMentionQuery(null); return }
    const insertion = `@${attendee.username} `
    const next = draft.slice(0, atIndex) + insertion + draft.slice(cursor)
    setDraft(next)
    setMentionQuery(null)
    const caretPos = atIndex + insertion.length
    // The input re-renders with the new value before this runs, so the
    // selection can be restored to right after the inserted "@username ".
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(caretPos, caretPos)
    })
  }

  // Inserts the raw ":code: " text, not the emoji itself — same convention
  // as insertMention storing "@username": the composer (and an edit
  // re-opened later) shows the shortcode you typed, and replaceEmoticons
  // turns it into the emoji at render time, whether it got there via this
  // picker or by typing the whole code out by hand.
  const insertEmote = (emote: { code: string; emoji: string }) => {
    const input = composerRef.current
    const cursor = input?.selectionStart ?? draft.length
    const uptoCursor = draft.slice(0, cursor)
    const colonIndex = uptoCursor.lastIndexOf(':')
    if (colonIndex === -1) { setEmoteQuery(null); return }
    const insertion = `:${emote.code}: `
    const next = draft.slice(0, colonIndex) + insertion + draft.slice(cursor)
    setDraft(next)
    setEmoteQuery(null)
    const caretPos = colonIndex + insertion.length
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(caretPos, caretPos)
    })
  }

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionMatches.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIndex((i) => (i + 1) % mentionMatches.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIndex((i) => (i - 1 + mentionMatches.length) % mentionMatches.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(mentionMatches[mentionIndex]); return }
      if (e.key === 'Escape') { e.preventDefault(); setMentionQuery(null); return }
    }
    if (emoteQuery !== null && emoteMatches.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setEmoteIndex((i) => (i + 1) % emoteMatches.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setEmoteIndex((i) => (i - 1 + emoteMatches.length) % emoteMatches.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertEmote(emoteMatches[emoteIndex]); return }
      if (e.key === 'Escape') { e.preventDefault(); setEmoteQuery(null); return }
    }
    // Desktop: Enter sends, Shift+Enter inserts a newline.
    // Touch: Enter inserts a newline naturally, tap Send to post.
    if (e.key === 'Enter' && !e.shiftKey && !isCoarsePointer()) {
      e.preventDefault()
      send()
    }
  }

  const activeMenuMessage = openMenuId !== null ? messages.find((m) => m.id === openMenuId) ?? null : null
  const isMobilePage = mode === 'page' && !!onBack
  const typingCount = Object.keys(typingUsers).length
  const typingText = typingCount > 0
    ? t('cravingChat.typing', { count: typingCount, username: Object.values(typingUsers)[0] })
    : null

  if (loading) {
    return (
      <div className={`${isMobilePage ? 'border-0 flex-1 flex items-center justify-center' : 'border border-border p-8 text-center'} bg-card`}>
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      </div>
    )
  }

  if (closed) {
    return (
      <div className="border border-border bg-card p-6 text-center">
        <p className="font-mono-label text-muted-foreground text-xs">{t('cravingChat.closed')}</p>
      </div>
    )
  }

  const rows = threadRows(displayedMessages, normalizedSearch ? [] : lans, !hasMore, normalizedSearch ? 0 : readAtOpen)

  return (
    <div className={`${isMobilePage ? 'border-0' : 'border border-border'} bg-card flex flex-col ${heightClassName}`}>
      {isMobilePage ? (
        <>
          <div className="border-b border-border px-1.5 py-1 flex items-center gap-1 flex-shrink-0 bg-background/95">
            <button
              type="button"
              onClick={onBack}
              aria-label={t('common.back')}
              title={t('common.back')}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground active:text-foreground flex-shrink-0"
            >
              <ArrowLeft size={20} strokeWidth={1.75} />
            </button>
            <div className="min-w-0 flex-1 pr-1">
              <h1 className="text-sm font-black tracking-tight text-foreground truncate leading-tight">
                {t('cravingChat.blockTitle')}
              </h1>
              <div className="text-[10px] font-mono-label text-muted-foreground truncate leading-tight mt-0.5">
                {socketStatus === 'reconnecting' ? (
                  <span className="inline-flex items-center gap-1 text-accent">
                    <WifiOff size={10} strokeWidth={2} /> {t('cravingChat.reconnecting')}
                  </span>
                ) : typingText ? (
                  <span className="text-accent animate-pulse">{typingText}</span>
                ) : (
                  subtitle
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (searchOpen) {
                  setSearchOpen(false)
                  setSearchQuery('')
                } else {
                  setSearchOpen(true)
                  requestAnimationFrame(() => searchInputRef.current?.focus())
                }
              }}
              aria-label={t('cravingChat.openSearch')}
              aria-expanded={searchOpen || !!searchQuery}
              title={t('cravingChat.openSearch')}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center flex-shrink-0 ${
                searchOpen || searchQuery ? 'text-accent' : 'text-muted-foreground active:text-foreground'
              }`}
            >
              <Search size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={toggleNotify}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center flex-shrink-0 ${
                notifyAll ? 'text-accent' : 'text-muted-foreground active:text-foreground'
              }`}
              title={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
              aria-label={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
              aria-pressed={notifyAll}
            >
              {notifyAll ? <Bell size={18} strokeWidth={1.75} /> : <BellOff size={18} strokeWidth={1.75} />}
            </button>
          </div>
          {(searchOpen || searchQuery) && (
            <div className="border-b border-border px-3 py-1.5 flex items-center gap-2 flex-shrink-0 bg-muted/40">
              <Search size={14} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('cravingChat.searchPlaceholder')}
                aria-label={t('cravingChat.searchPlaceholder')}
                className="flex-1 min-w-0 bg-transparent text-base text-foreground placeholder:text-muted-foreground outline-none"
              />
              {searchQuery && (
                <span className="font-mono-label text-muted-foreground text-[10px] flex-shrink-0">
                  {t('cravingChat.searchResults', { count: displayedMessages.length })}
                </span>
              )}
              <button
                type="button"
                onClick={() => { setSearchQuery(''); setSearchOpen(false) }}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center text-muted-foreground active:text-foreground flex-shrink-0"
                title={t('cravingChat.searchClear')}
                aria-label={t('cravingChat.searchClear')}
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="border-b border-border px-3 py-1.5 flex items-center gap-2 flex-shrink-0">
          <Search size={12} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('cravingChat.searchPlaceholder')}
            aria-label={t('cravingChat.searchPlaceholder')}
            className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />
          {socketStatus === 'reconnecting' && (
            <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-accent flex-shrink-0">
              <WifiOff size={11} strokeWidth={1.75} /> {t('cravingChat.reconnecting')}
            </span>
          )}
          <button
            type="button"
            onClick={toggleSpellLang}
            className="font-mono-label text-[10px] px-1.5 py-0.5 border border-border text-muted-foreground hover:text-foreground hover:border-foreground flex-shrink-0 transition-colors"
            title={t('cravingChat.spellLangTitle', { lang: spellLang.toUpperCase() })}
            aria-label={t('cravingChat.spellLangTitle', { lang: spellLang.toUpperCase() })}
          >
            {spellLang.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={toggleNotify}
            className={`flex-shrink-0 ${notifyAll ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
            title={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
            aria-label={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
            aria-pressed={notifyAll}
          >
            {notifyAll ? <Bell size={12} strokeWidth={1.5} /> : <BellOff size={12} strokeWidth={1.5} />}
          </button>
          {searchQuery && (
            <>
              <span className="font-mono-label text-muted-foreground text-[10px] flex-shrink-0">
                {t('cravingChat.searchResults', { count: displayedMessages.length })}
              </span>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-muted-foreground hover:text-foreground flex-shrink-0"
                title={t('cravingChat.searchClear')}
                aria-label={t('cravingChat.searchClear')}
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </>
          )}
        </div>
      )}
      {pinned && (
        <div className="border-b border-border bg-accent/5 px-3 py-2 flex items-center gap-2 flex-shrink-0">
          <Pin size={12} strokeWidth={1.5} className="text-accent flex-shrink-0" />
          <button
            type="button"
            onClick={() => jumpToMessage(pinned.id)}
            title={t('cravingChat.jumpToMessage')}
            className="min-w-0 flex-1 text-left hover:opacity-90 transition-opacity"
          >
            <p className="font-mono-label text-accent text-[10px]">{t('cravingChat.pinnedLabel')}</p>
            <p className="text-xs text-foreground truncate">
              <span className="font-bold">{pinned.username}</span>: {quoteText(pinned.content, pinned.has_image, t('cravingChat.photo'))}
            </p>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={async () => {
                try {
                  await chatApi.unpin()
                  setPinned(null)
                } catch (e) {
                  push(apiErrorMessage(e, t), 'error')
                }
              }}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title={t('cravingChat.unpin')}
              aria-label={t('cravingChat.unpin')}
            >
              <X size={13} strokeWidth={1.5} />
            </button>
          )}
        </div>
      )}
      <div ref={listRef} onScroll={onListScroll} className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
        {hasMore && !normalizedSearch && (
          <div className="flex justify-center mb-3">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className="font-mono-label text-[10px] px-3 py-1.5 border border-border text-muted-foreground hover:text-foreground hover:border-foreground disabled:opacity-40"
            >
              {loadingOlder ? t('common.loading') : t('cravingChat.loadOlder')}
            </button>
          </div>
        )}
        {displayedMessages.length === 0 ? (
          <p className="font-mono-label text-muted-foreground text-xs text-center mt-8">
            {normalizedSearch ? t('cravingChat.searchEmpty') : t('cravingChat.empty')}
          </p>
        ) : (
          rows.map((row, idx) => {
            const topGap = idx === 0 ? '' : row.kind === 'message' && row.grouped ? 'mt-1' : 'mt-3'
            if (row.kind === 'unread') {
              return (
                <div key="unread" className={`${topGap} flex items-center gap-3`} role="separator">
                  <span className="h-px flex-1 bg-accent/60" />
                  <span className="font-mono-label text-[10px] text-accent">{t('cravingChat.newMessagesLine')}</span>
                  <span className="h-px flex-1 bg-accent/60" />
                </div>
              )
            }
            if (row.kind === 'day') {
              return (
                <div key={`day-${row.day}`} className={`${topGap} flex justify-center`} role="separator">
                  <span className="font-mono-label text-[10px] text-muted-foreground px-2 py-0.5 bg-muted">
                    {dayLabel(row.day)}
                  </span>
                </div>
              )
            }
            if (row.kind === 'lan') {
              return (
                <div key={`lan-${row.lan.id}`} className={`${topGap} flex items-center gap-3 py-1`} role="separator">
                  <span className="h-px flex-1 bg-border" />
                  <span className="font-mono-label text-[10px] text-accent text-center">
                    {row.lan.title} · {formatDate(row.lan.start_date)}
                  </span>
                  <span className="h-px flex-1 bg-border" />
                </div>
              )
            }
            const m = row.message
            // Popovers anchor toward the bubble's own side (right for mine,
            // left for others') so they grow inward, toward the center of
            // the chat, instead of always growing leftward off a right-1
            // anchor — which spilled off the chat box's edge for short
            // bubbles sitting close to either side.
            // Bubble width: 75% alone gave ~2000px single lines on a 3440px
            // ultrawide (the page has no max-w), hence the 40rem cap.
            const anchorSide = m.is_mine ? 'right-1' : 'left-1'
            const swipeDx = swipeState?.id === m.id ? swipeState.dx : 0
            const swipeReady = swipeDx >= SWIPE_REPLY_PX
            const isHighlighted = highlightedId === m.id
            return (
            <div
              key={m.id}
              data-msg-id={m.id}
              className={`${topGap} relative group flex ${m.is_mine ? 'justify-end' : 'justify-start'} transition-colors duration-300 ${
                isHighlighted ? 'bg-accent/15 ring-1 ring-accent' : ''
              }`}
            >
              {swipeDx > 8 && (
                <div
                  aria-hidden
                  style={{ opacity: Math.min(1, swipeDx / SWIPE_REPLY_PX) }}
                  className={`pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center border bg-card transition-colors ${
                    swipeReady ? 'border-accent text-accent' : 'border-border text-muted-foreground'
                  }`}
                >
                  <CornerUpLeft size={14} strokeWidth={1.75} />
                </div>
              )}
              <div
                style={swipeDx > 0 ? { transform: `translateX(${swipeDx}px)` } : undefined}
                className={`flex flex-col ${m.is_mine ? 'items-end' : 'items-start'} max-w-[min(84%,40rem)] sm:max-w-[min(75%,40rem)] ${
                  swipeDx === 0 ? 'transition-transform duration-150' : ''
                }`}
              >
              <div
                {...touchHandlers(m)}
                data-chat-bubble
                className={`relative w-full px-3 py-2 border touch-callout-none transition-transform duration-150 ${
                  pressingId === m.id ? 'scale-[0.98]' : ''
                } ${m.reactions.length > 0 ? 'pb-3' : ''} ${
                  m.is_mine
                    ? 'bg-emerald-800 border-emerald-700/60 text-white'
                    : 'bg-neutral-800 border-neutral-700/80 text-foreground'
                }`}
              >
                {/* Hover action toolbar — react (any message) + down-chevron menu. */}
                <div data-chat-popover className={`absolute -top-3 ${anchorSide} hidden [@media(hover:hover)]:group-hover:flex items-center gap-0.5 bg-card border border-border shadow-sm z-10`}>
                  <button
                    type="button"
                    onClick={(e) => {
                      setPopoverUp(opensUp(e.currentTarget.closest('[data-chat-bubble]')))
                      setReactingId(reactingId === m.id ? null : m.id)
                      setReactingExpanded(false)
                      setOpenMenuId(null)
                    }}
                    className="p-1 text-muted-foreground hover:text-accent"
                    title={t('cravingChat.reactButton')}
                    aria-label={t('cravingChat.reactButton')}
                  >
                    <Smile size={13} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      if (openMenuId === m.id) setOpenMenuId(null)
                      else openMenu(m.id, e.currentTarget.closest('[data-chat-bubble]'))
                    }}
                    className="p-1 text-muted-foreground hover:text-accent"
                    title={t('cravingChat.moreActions')}
                    aria-label={t('cravingChat.moreActions')}
                  >
                    <ChevronDown size={13} strokeWidth={1.5} />
                  </button>
                </div>

                {openMenuId === m.id && !isCoarsePointer() && (
                  <div
                    data-chat-popover
                    className={`absolute ${popoverUp ? 'bottom-4' : 'top-4'} ${anchorSide} min-w-[208px] bg-card border border-border shadow-md z-20 text-xs text-foreground`}
                  >
                    <div className="flex items-center justify-between gap-0.5 px-1.5 py-1.5 border-b border-border">
                      {QUICK_REACTIONS.map((emoji) => {
                        const mineActive = m.reactions.some((r) => r.mine && r.emoji === emoji)
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={menuAction(() => pickReaction(m.id, emoji))}
                            title={emoji}
                            aria-label={`${t('cravingChat.reactButton')} ${emoji}`}
                            className={`w-8 h-8 flex items-center justify-center text-base rounded-full border transition-colors ${
                              mineActive
                                ? 'border-accent bg-accent/20'
                                : 'border-transparent hover:border-border hover:bg-muted'
                            }`}
                          >
                            {emoji}
                          </button>
                        )
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null)
                          setReactingId(m.id)
                          setReactingExpanded(true)
                        }}
                        title={t('cravingChat.moreReactions')}
                        aria-label={t('cravingChat.moreReactions')}
                        className="w-7 h-7 flex items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
                      >
                        <Plus size={13} strokeWidth={2} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={menuAction(() => startReply(m))}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left"
                    >
                      <CornerUpLeft size={12} strokeWidth={1.5} /> {t('cravingChat.reply')}
                    </button>
                    {m.content.trim() && (
                      <button
                        type="button"
                        onClick={menuAction(() => copyMessageText(m))}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                      >
                        <Copy size={12} strokeWidth={1.5} /> {t('cravingChat.copyText')}
                      </button>
                    )}
                    {canEdit(m) && (
                      <button
                        type="button"
                        onClick={menuAction(() => startEdit(m))}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                      >
                        <Pencil size={12} strokeWidth={1.5} /> {t('cravingChat.edit')}
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={menuAction(() => togglePin(m))}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                      >
                        {pinned?.id === m.id ? (
                          <><PinOff size={12} strokeWidth={1.5} /> {t('cravingChat.unpin')}</>
                        ) : (
                          <><Pin size={12} strokeWidth={1.5} /> {t('cravingChat.pin')}</>
                        )}
                      </button>
                    )}
                    {m.is_mine && (
                      <button
                        type="button"
                        onClick={menuAction(() => remove(m.id))}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border text-red-400"
                      >
                        <Trash2 size={12} strokeWidth={1.5} /> {t('cravingChat.deleteButton')}
                      </button>
                    )}
                  </div>
                )}

                {reactingId === m.id && (
                  <div
                    data-chat-popover
                    className={`absolute ${popoverUp ? 'bottom-4' : 'top-4'} ${anchorSide} bg-card border border-border shadow-lg z-20 p-1.5 space-y-1.5 ${
                      reactingExpanded ? 'w-[min(18.5rem,calc(100vw-2rem))]' : 'w-max'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      {QUICK_REACTIONS.map((emoji) => {
                        const mineActive = m.reactions.some((r) => r.mine && r.emoji === emoji)
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => pickReaction(m.id, emoji)}
                            title={emoji}
                            aria-label={`${t('cravingChat.reactButton')} ${emoji}`}
                            className={`w-8 h-8 flex items-center justify-center text-base rounded-full border transition-colors ${
                              mineActive
                                ? 'border-accent bg-accent/20'
                                : 'border-transparent hover:border-border hover:bg-muted'
                            }`}
                          >
                            {emoji}
                          </button>
                        )
                      })}
                      <button
                        type="button"
                        onClick={() => setReactingExpanded((v) => !v)}
                        aria-expanded={reactingExpanded}
                        aria-label={t('cravingChat.moreReactions')}
                        title={t('cravingChat.moreReactions')}
                        className={`w-7 h-7 flex items-center justify-center rounded-full border transition-colors ${
                          reactingExpanded
                            ? 'border-accent bg-accent text-accent-foreground'
                            : 'border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <Plus size={13} strokeWidth={2} />
                      </button>
                    </div>
                    {reactingExpanded && (
                      <div className="grid grid-cols-9 gap-0.5 pt-1.5 border-t border-border">
                        {CHAT_EMOJI_GRID.map((emoji) => {
                          const mineActive = m.reactions.some((r) => r.mine && r.emoji === emoji)
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => pickReaction(m.id, emoji)}
                              title={emoji}
                              aria-label={`${t('cravingChat.reactButton')} ${emoji}`}
                              className={`h-7 flex items-center justify-center text-base rounded border transition-colors ${
                                mineActive
                                  ? 'border-accent bg-accent/20'
                                  : 'border-transparent hover:border-border hover:bg-muted'
                              }`}
                            >
                              {emoji}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* My own messages carry my name and frame too (rc2 acceptance:
                    the crew wants to see what it bought). */}
                {!row.grouped && (
                  <Link to={`/players/${m.user_id}`} className="flex items-center gap-1.5 mb-1 w-fit group/author">
                    {/* Circular avatar is a deliberate, one-off exception to
                        md/13.uxui/UXUI.md's "no rounded corners" rule — a group chat
                        reads as a WhatsApp-style group specifically because
                        of the round sender photos, and that association is
                        the whole point here. Nowhere else in the app should
                        copy this. */}
                    <FramedAvatar userId={m.user_id} round keepSpace>
                    <div className="w-5 h-5 rounded-full bg-muted border border-border overflow-hidden flex-shrink-0">
                      {m.avatar_url ? (
                        <img src={m.avatar_url} alt={m.username} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <span className="text-[8px] font-black text-muted-foreground">
                            {m.username[0].toUpperCase()}
                          </span>
                        </div>
                      )}
                    </div>
                    </FramedAvatar>
                    <p
                      className="text-xs font-bold group-hover/author:underline"
                      style={{ color: m.is_mine ? '#ffffff' : colorForUser(m.user_id, m.is_admin) }}
                    >
                      <StyledName userId={m.is_mine ? null : m.user_id}>{m.username}</StyledName>
                    </p>
                  </Link>
                )}

                {m.reply_to && (
                  <button
                    type="button"
                    onClick={() => jumpToMessage(m.reply_to!.id)}
                    title={t('cravingChat.jumpToMessage')}
                    className="block w-full text-left border-l-2 border-accent/70 pl-2 mb-1.5 opacity-80 hover:opacity-100 transition-opacity"
                  >
                    <p className="text-[10px] font-bold">{m.reply_to.username}</p>
                    <p className="text-xs truncate">{quoteText(m.reply_to.content, m.reply_to.has_image, t('cravingChat.photo'))}</p>
                  </button>
                )}

                {m.image_url && (
                  <button
                    type="button"
                    onClick={() => setPhotoViewerId(m.id)}
                    className="block mb-1 text-left cursor-zoom-in"
                  >
                    <img
                      src={m.image_url}
                      alt={m.content || t('cravingChat.photo')}
                      loading="lazy"
                      className="max-w-full max-h-72 object-contain"
                    />
                  </button>
                )}

                {m.content && (
                  <p className="text-sm whitespace-pre-wrap break-words">{renderMessageContent(m.content, m.mentions)}</p>
                )}

                {m.poll && (() => {
                  const poll = m.poll
                  const remaining = poll.expires_at ? formatPollRemaining(poll.expires_at, pollClock) : null
                  const isClosed = Boolean(poll.closed || (poll.expires_at && remaining === null))
                  const votersExpanded = !!expandedPollVoters[m.id]
                  const hasAnyVoters = poll.options.some((o) => (o.voters?.length ?? 0) > 0)
                  const needsExpand = poll.options.some((o) => (o.voters?.length ?? 0) > 3)
                  const maxCount = Math.max(0, ...poll.options.map((o) => o.count))
                  return (
                    <div className="mt-2 space-y-1.5 min-w-[13.5rem]">
                      {poll.options.map((o) => {
                        const share = poll.total ? Math.round((o.count / poll.total) * 100) : 0
                        const chosen = poll.my_option_id === o.id
                        const isWinner = isClosed && maxCount > 0 && o.count === maxCount
                        const voters = o.voters ?? []
                        const shownVoters = votersExpanded ? voters : voters.slice(0, 3)
                        const extraVoters = voters.length - shownVoters.length
                        return (
                          <div key={o.id}>
                            <button
                              type="button"
                              onClick={() => vote(m.id, o.id)}
                              disabled={isClosed}
                              aria-pressed={chosen}
                              className={`relative block w-full text-left text-xs border overflow-hidden bg-black/25 ${
                                isClosed ? 'cursor-default opacity-90' : 'hover:bg-black/35'
                              } ${
                                chosen || isWinner ? 'border-accent' : 'border-white/25'
                              }`}
                            >
                              <span
                                className={`absolute inset-y-0 left-0 transition-[width] duration-300 ${
                                  chosen || isWinner ? 'bg-accent/45' : 'bg-white/15'
                                }`}
                                style={{ width: `${share}%` }}
                                aria-hidden
                              />
                              <span className="relative flex items-center gap-2 px-2 py-1.5">
                                {chosen && <Check size={11} strokeWidth={2} className="flex-shrink-0" />}
                                <span className="flex-1 min-w-0 break-words font-medium">{o.label}</span>
                                <span className="font-mono text-[11px] tabular-nums flex-shrink-0">
                                  {poll.total > 0 ? `${share}% · ` : ''}{o.count}
                                </span>
                              </span>
                            </button>
                            {shownVoters.length > 0 && (
                              <p className={`text-[10px] mt-0.5 pl-1 leading-snug break-words ${m.is_mine ? 'text-white/80' : 'text-muted-foreground'}`}>
                                {shownVoters.join(', ')}{extraVoters > 0 ? ` +${extraVoters}` : ''}
                              </p>
                            )}
                          </div>
                        )
                      })}
                      <div className={`flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] ${m.is_mine ? 'text-white/80' : 'text-muted-foreground'}`}>
                        <span className="inline-flex items-center gap-2">
                          <span>{t('cravingChat.pollVotes', { count: poll.total })}</span>
                          {hasAnyVoters && needsExpand && (
                            <button
                              type="button"
                              onClick={() => setExpandedPollVoters((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                              className="underline hover:text-white transition-colors"
                            >
                              {votersExpanded
                                ? t('cravingChat.pollHideVoters')
                                : t('cravingChat.pollShowVoters', { count: poll.total })}
                            </button>
                          )}
                        </span>
                        {(poll.expires_at || isClosed) && (
                          <span className={`inline-flex items-center gap-1 font-mono-label text-[10px] ${isClosed ? 'opacity-80' : 'text-amber-300'}`}>
                            <Clock size={10} strokeWidth={1.75} aria-hidden />
                            {isClosed
                              ? t('cravingChat.pollEnded')
                              : t('cravingChat.pollTimeLeft', { time: remaining })}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })()}

                {m.link_preview && (
                  <ExternalLink
                    href={m.link_preview.url}
                    className="block w-full text-left mt-1.5 border border-white/15 bg-black/25 hover:bg-black/35 transition-colors overflow-hidden"
                  >
                    {m.link_preview.image_url && (
                      <img
                        src={m.link_preview.image_url}
                        alt=""
                        className="w-full max-h-40 object-cover"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    )}
                    <div className="px-2.5 py-2">
                      {m.link_preview.site_name && (
                        <p className="text-[10px] font-mono-label opacity-60 mb-0.5">{m.link_preview.site_name}</p>
                      )}
                      {m.link_preview.title && (
                        <p className="text-xs font-bold leading-snug">{m.link_preview.title}</p>
                      )}
                      {m.link_preview.description && (
                        <p className="text-[11px] opacity-70 leading-snug line-clamp-2 mt-0.5">{m.link_preview.description}</p>
                      )}
                    </div>
                  </ExternalLink>
                )}

                <div className="flex items-center justify-end gap-1.5 mt-1">
                  <span
                    title={`${formatDate(m.created_at)} · ${formatClockTime(m.created_at)}`}
                    className={`text-[10px] tabular-nums inline-flex items-center gap-1 ${
                      m.is_mine ? 'text-white/75' : 'text-muted-foreground'
                    }`}
                  >
                    {formatClockTime(m.created_at)}
                    {m.is_mine && <Check size={10} strokeWidth={2} aria-label={t('cravingChat.sent')} />}
                    {seenBy && m.id === seenBy.message_id && seenBy.count > 0 && (
                      <span>· {t('cravingChat.seenBy', { count: seenBy.count })}</span>
                    )}
                  </span>
                  {m.edited_at && (
                    <span className={`text-[10px] ${m.is_mine ? 'text-white/75' : 'text-muted-foreground'}`}>
                      · {t('cravingChat.editedTag')}
                    </span>
                  )}
                </div>
              </div>

              {/* Floating WhatsApp/Discord-style reaction pills anchored on the bubble's bottom edge */}
              {m.reactions.length > 0 && (
                <div
                  className={`flex flex-wrap items-center gap-1 -mt-2.5 px-1.5 relative z-[2] ${
                    m.is_mine ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {m.reactions.map((r) => {
                    const who = r.users && r.users.length > 0
                      ? t('cravingChat.reactedBy', { users: r.users.join(', ') })
                      : t('cravingChat.reactionCountOnly', { count: r.count })
                    return (
                      <div key={r.emoji} className="relative group/pill">
                        <button
                          type="button"
                          onClick={() => void pickReaction(m.id, r.emoji)}
                          title={`${r.emoji} ${who}`}
                          aria-label={`${r.emoji} ${r.count} — ${who}`}
                          aria-pressed={r.mine}
                          className={`lpm-react-pop inline-flex items-center gap-1 rounded-full px-2 py-0.5 min-h-[26px] text-xs border shadow-sm transition-transform active:scale-90 ${
                            r.mine
                              ? 'bg-card border-accent text-accent ring-1 ring-accent/40'
                              : 'bg-card/95 border-border text-foreground hover:border-foreground/50'
                          }`}
                        >
                          <span className="text-sm leading-none">{r.emoji}</span>
                          <span className="font-mono text-[11px] tabular-nums">{r.count}</span>
                        </button>
                        {/* Discord-style hover tooltip showing who reacted */}
                        <div
                          role="tooltip"
                          className={`pointer-events-none hidden [@media(hover:hover)]:group-hover/pill:flex items-center gap-1.5 absolute bottom-full mb-1.5 ${
                            m.is_mine ? 'right-0' : 'left-0'
                          } z-30 px-2.5 py-1 bg-background border border-border shadow-lg whitespace-nowrap text-[11px] text-foreground`}
                        >
                          <span className="text-sm leading-none">{r.emoji}</span>
                          <span className="max-w-[200px] truncate">{who}</span>
                        </div>
                      </div>
                    )
                  })}
                  <button
                    type="button"
                    data-chat-popover
                    onClick={(e) => {
                      if (isCoarsePointer()) {
                        openMenu(m.id, e.currentTarget.closest('[data-msg-id]')?.querySelector('[data-chat-bubble]') ?? null)
                      } else {
                        setPopoverUp(opensUp(e.currentTarget.closest('[data-msg-id]')?.querySelector('[data-chat-bubble]') ?? null))
                        setReactingId(reactingId === m.id ? null : m.id)
                        setReactingExpanded(false)
                        setOpenMenuId(null)
                      }
                    }}
                    title={t('cravingChat.moreReactions')}
                    aria-label={t('cravingChat.moreReactions')}
                    className="inline-flex items-center justify-center rounded-full w-[26px] h-[26px] bg-card/90 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Plus size={12} strokeWidth={2} />
                  </button>
                </div>
              )}
              </div>
            </div>
          )})
        )}
        {pending.map((item) => (
          <div key={`pending-${item.key}`} className="mt-2 flex justify-end">
            <div className={`max-w-[min(84%,40rem)] sm:max-w-[min(75%,40rem)] px-3 py-2 text-white border ${
              item.failed ? 'bg-red-900/80 border-red-500/40' : 'bg-emerald-800/70 border-emerald-700/40'
            }`}>
              <p className="text-sm whitespace-pre-wrap break-words">{item.content}</p>
              <p className="mt-1 flex items-center justify-end gap-2 text-[10px] text-white/80">
                {item.failed ? (
                  <>
                    <span>{t('cravingChat.failed')}</span>
                    <button type="button" onClick={() => void sendNew(item)} className="underline text-foreground">
                      {t('cravingChat.retry')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPending((prev) => prev.filter((x) => x.key !== item.key))}
                      title={t('cravingChat.discard')}
                      aria-label={t('cravingChat.discard')}
                    >
                      <X size={10} />
                    </button>
                  </>
                ) : (
                  <>
                    <Clock size={10} aria-hidden /> {t('cravingChat.sending')}
                  </>
                )}
              </p>
            </div>
          </div>
        ))}
        {(!atBottom || unseen > 0) && (
          <div className={`sticky bottom-1 flex ${unseen > 0 ? 'justify-center' : 'justify-end'} pointer-events-none`}>
            {unseen > 0 ? (
              <button
                type="button"
                onClick={() => { scrollListToBottom(); setAtBottom(true); if (lastMessageId !== undefined) setSeenUpTo(lastMessageId) }}
                className="pointer-events-auto font-mono-label text-[10px] px-3 py-1.5 bg-accent text-accent-foreground shadow flex items-center gap-1"
              >
                <ArrowDown size={11} /> {t('cravingChat.newMessages', { count: unseen })}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { scrollListToBottom(); setAtBottom(true); if (lastMessageId !== undefined) setSeenUpTo(lastMessageId) }}
                aria-label={t('cravingChat.scrollToBottom')}
                title={t('cravingChat.scrollToBottom')}
                className="pointer-events-auto w-9 h-9 flex items-center justify-center bg-card/95 border border-border text-muted-foreground hover:text-accent hover:border-accent shadow-md transition-colors"
              >
                <ArrowDown size={16} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
      </div>

      {typingText && !isMobilePage && (
        <div className="px-3 pt-1.5 flex-shrink-0">
          <p className="font-mono-label text-muted-foreground text-[10px] animate-pulse">
            {typingText}
          </p>
        </div>
      )}

      {(replyingTo || editingId != null) && (
        <div className="border-t border-border px-3 py-2 flex items-center justify-between gap-2 bg-muted/50 flex-shrink-0">
          <div className="min-w-0 text-xs text-muted-foreground">
            {editingId != null ? (
              <span className="font-mono-label">{t('cravingChat.editingLabel')}</span>
            ) : (
              <>
                <span className="font-mono-label">{t('cravingChat.replyingLabel')}</span>{' '}
                <span className="truncate">
                  {replyingTo?.username}: {replyingTo && quoteText(replyingTo.content, !!replyingTo.image_url, t('cravingChat.photo'))}
                </span>
              </>
            )}
          </div>
          <button type="button" onClick={cancelComposerMode} className="text-muted-foreground hover:text-foreground flex-shrink-0">
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {image && (
        <div className="border-t border-border px-3 py-2 flex items-center gap-3 bg-muted/50 flex-shrink-0">
          <img src={image.url} alt="" className="h-14 w-14 object-cover border border-border flex-shrink-0" />
          <p className="flex-1 min-w-0 text-xs text-muted-foreground truncate">
            {sending ? t('cravingChat.sending') : image.file.name}
          </p>
          <button
            type="button"
            onClick={() => setImage(null)}
            disabled={sending}
            className="text-muted-foreground hover:text-foreground flex-shrink-0"
            title={t('cravingChat.removeImage')}
            aria-label={t('cravingChat.removeImage')}
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {pollOptions && (
        <div className="border-t border-border px-3 py-2 space-y-1.5 bg-muted/50 flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono-label text-[10px] text-muted-foreground">{t('cravingChat.pollLabel')}</p>
            <button
              type="button"
              onClick={() => setPollOptions(null)}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title={t('cravingChat.pollCancel')}
              aria-label={t('cravingChat.pollCancel')}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
          {pollOptions.map((option, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={option}
                onChange={(e) => setPollOptions((prev) => prev && prev.map((o, j) => (j === i ? e.target.value : o)))}
                placeholder={t('cravingChat.pollOption', { n: i + 1 })}
                aria-label={t('cravingChat.pollOption', { n: i + 1 })}
                maxLength={POLL_OPTION_MAX_LEN}
                className="flex-1 min-w-0 bg-muted border border-border px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
              />
              {pollOptions.length > POLL_MIN_OPTIONS && (
                <button
                  type="button"
                  onClick={() => setPollOptions((prev) => prev && prev.filter((_, j) => j !== i))}
                  className="text-muted-foreground hover:text-foreground flex-shrink-0"
                  title={t('cravingChat.pollRemoveOption')}
                  aria-label={t('cravingChat.pollRemoveOption')}
                >
                  <X size={12} strokeWidth={1.5} />
                </button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {pollOptions.length < POLL_MAX_OPTIONS ? (
              <button
                type="button"
                onClick={() => setPollOptions((prev) => prev && [...prev, ''])}
                className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                <Plus size={11} strokeWidth={1.5} /> {t('cravingChat.pollAddOption')}
              </button>
            ) : <span />}
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label={t('cravingChat.pollDuration')}>
              <Clock size={11} strokeWidth={1.5} className="text-muted-foreground mr-0.5" aria-hidden />
              {POLL_DURATION_PRESETS.map((preset) => {
                const active = pollDurationMinutes === preset.value
                return (
                  <button
                    key={preset.labelKey}
                    type="button"
                    onClick={() => setPollDurationMinutes(preset.value)}
                    aria-pressed={active}
                    className={`font-mono-label text-[10px] px-1.5 py-0.5 border transition-colors ${
                      active
                        ? 'border-accent text-accent bg-accent/10'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t(preset.labelKey)}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {canWrite && editingId == null && <ChatMatrixTicker />}

      <div className="border-t border-border p-2.5 sm:p-3 flex items-end gap-1.5 sm:gap-2 flex-shrink-0">
        {editingId == null && canWrite && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept={CHAT_IMAGE_TYPES.join(',')}
              className="hidden"
              aria-label={t('cravingChat.addImage')}
              onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = '' }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={sending}
              className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 flex-shrink-0 ${image ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
              title={t('cravingChat.addImage')}
              aria-label={t('cravingChat.addImage')}
            >
              <ImagePlus size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={togglePoll}
              disabled={sending}
              className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 flex-shrink-0 ${pollOptions ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
              title={t('cravingChat.addPoll')}
              aria-label={t('cravingChat.addPoll')}
              aria-pressed={!!pollOptions}
            >
              <Vote size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
            </button>
            <div className="relative flex-shrink-0">
              {quickActionsOpen && (
                <ChatQuickActions
                  eventId={resolvedEventId}
                  duelsEnabled={duelsEnabled}
                  serversEnabled={serversEnabled}
                  onExpressPoll={startExpressPoll}
                  onChessChallenge={insertChessChallenge}
                  onShareServer={insertServerShare}
                  onClose={() => setQuickActionsOpen(false)}
                />
              )}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setEmojiPickerOpen(false)
                  setQuickActionsOpen((v) => !v)
                }}
                disabled={sending}
                className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 ${quickActionsOpen ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
                title={t('cravingChat.quickActions')}
                aria-label={t('cravingChat.quickActions')}
                aria-expanded={quickActionsOpen}
              >
                <Zap size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
              </button>
            </div>
          </>
        )}
        <div className="flex-1 min-w-0 relative">
          {mentionQuery !== null && mentionMatches.length > 0 && (
            <div className="absolute bottom-full left-0 mb-1 w-full max-w-xs bg-card border border-border shadow-md z-20 text-xs text-foreground">
              {mentionMatches.map((a, i) => (
                <button
                  key={a.user_id}
                  type="button"
                  // Fires before the input's blur, so clicking a suggestion
                  // doesn't collapse the selection/close the dropdown first.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertMention(a)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${i === mentionIndex ? 'bg-muted' : 'hover:bg-muted'}`}
                >
                  <div className="w-5 h-5 rounded-full bg-muted border border-border overflow-hidden flex-shrink-0">
                    {a.avatar_url ? (
                      <img src={a.avatar_url} alt={a.username} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <span className="text-[8px] font-black text-muted-foreground">
                          {a.username[0].toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                  <span className="font-bold">{a.username}</span>
                </button>
              ))}
            </div>
          )}
          {emoteQuery !== null && emoteMatches.length > 0 && (
            <div className="absolute bottom-full left-0 mb-1 w-full max-w-xs bg-card border border-border shadow-md z-20 text-xs text-foreground">
              {emoteMatches.map((em, i) => (
                <button
                  key={em.code}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertEmote(em)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${i === emoteIndex ? 'bg-muted' : 'hover:bg-muted'}`}
                >
                  <span className="text-base">{em.emoji}</span>
                  <span className="font-mono-label">:{em.code}:</span>
                </button>
              ))}
            </div>
          )}
          {emojiPickerOpen && (
            <ChatEmojiPicker onPick={insertEmoji} onClose={() => setEmojiPickerOpen(false)} />
          )}
          <textarea
            ref={composerRef}
            rows={1}
            value={draft}
            onChange={handleDraftChange}
            onKeyDown={handleComposerKeyDown}
            aria-label={t('cravingChat.placeholder')}
            spellCheck
            lang={spellLang}
            autoCorrect="on"
            autoCapitalize="sentences"
            onPaste={(e) => {
              // Lot 3: a picture pasted in the box goes with the message.
              const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'))
              if (file && editingId == null) {
                e.preventDefault()
                pickImage(file)
              }
            }}
            placeholder={
              !canWrite
                ? t('cravingChat.noLanYet')
                : image
                  ? t('cravingChat.captionPlaceholder')
                  : pollOptions
                    ? t('cravingChat.pollQuestionPlaceholder')
                    : t('cravingChat.placeholderShort')
            }
            disabled={!canWrite}
            maxLength={2000}
            className={`block w-full bg-muted border border-border pl-3 pr-10 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none resize-none leading-snug max-h-32 ${
              draft ? 'overflow-y-auto' : 'whitespace-nowrap overflow-hidden'
            }`}
          />
          {canWrite && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuickActionsOpen(false)
                setEmojiPickerOpen((v) => !v)
              }}
              aria-label={t('cravingChat.emojiPicker')}
              aria-expanded={emojiPickerOpen}
              title={t('cravingChat.emojiPicker')}
              className={`absolute right-1 bottom-1 w-8 h-8 flex items-center justify-center transition-colors ${
                emojiPickerOpen ? 'text-accent' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Smile size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={send}
          disabled={
            sending || !canWrite
            || (pollOptions ? !draft.trim() || filledOptions.length < POLL_MIN_OPTIONS : !draft.trim() && !image)
          }
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-2 bg-accent text-accent-foreground disabled:opacity-40 transition-opacity flex-shrink-0"
          title={t('cravingChat.sendButton')}
          aria-label={t('cravingChat.sendButton')}
        >
          <Send size={16} strokeWidth={1.5} className="sm:w-3.5 sm:h-3.5" />
        </button>
      </div>

      {activeMenuMessage && isCoarsePointer() && (
        <ChatActionSheet
          message={activeMenuMessage}
          preview={quoteText(activeMenuMessage.content, !!activeMenuMessage.image_url, t('cravingChat.photo'))}
          quickReactions={QUICK_REACTIONS}
          canEdit={canEdit(activeMenuMessage)}
          isAdmin={isAdmin}
          isPinned={pinned?.id === activeMenuMessage.id}
          onReact={(emoji) => menuAction(() => pickReaction(activeMenuMessage.id, emoji))()}
          onReply={() => menuAction(() => startReply(activeMenuMessage))()}
          onCopy={() => menuAction(() => copyMessageText(activeMenuMessage))()}
          onEdit={() => menuAction(() => startEdit(activeMenuMessage))()}
          onTogglePin={() => menuAction(() => togglePin(activeMenuMessage))()}
          onDelete={() => menuAction(() => remove(activeMenuMessage.id))()}
          onClose={() => setOpenMenuId(null)}
        />
      )}

      {photoViewerIndex >= 0 && (
        <ChatPhotoLightbox
          photos={chatPhotos}
          index={photoViewerIndex}
          onClose={() => setPhotoViewerId(null)}
        />
      )}
    </div>
  )
}
