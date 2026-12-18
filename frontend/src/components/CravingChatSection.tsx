import {
  useEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type ReactNode, type TouchEvent as ReactTouchEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, Clock, X } from 'lucide-react'
import { CHAT_READ_EVENT } from '../hooks/useChatUnread'
import { chatApi } from '../lib/api'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { apiErrorMessage } from '../lib/apiError'
import { useCravingChat } from '../hooks/useCravingChat'
import { useAuth } from '../contexts/AuthContext'
import type { ChatLan, ChatMember, ChatMessage, GameServer, PinnedMessage, WarmUpSession } from '../types'
import { formatDate, parseUtc } from '../lib/formatDate'
import { connectString } from '../lib/servers'
import { consumePendingShare } from '../lib/shareTarget'
import ChatActionSheet from './chat/ChatActionSheet'
import ChatPhotoLightbox, { type ChatPhotoItem } from './chat/ChatPhotoLightbox'
import ChatComposerSheet from './chat/ChatComposerSheet'
import ChatPollSheet from './chat/ChatPollSheet'
import ChatHeaderBar from './chat/ChatHeaderBar'
import ChatMessageBubble from './chat/ChatMessageBubble'
import ChatComposer from './chat/ChatComposer'
import CreateWarmUpModal from './warmups/CreateWarmUpModal'
import { CHAT_IMAGE_COMPRESS_THRESHOLD_BYTES, compressChatImage } from '../lib/chatHelpers'
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_TYPES,
  CHAT_MESSAGES_KEPT,
  CHAT_MESSAGES_MAX,
  DOUBLE_TAP_MS,
  DOUBLE_TAP_POP_MS,
  EDIT_WINDOW_MS,
  EMOTE_CODES,
  HIGHLIGHT_MS,
  LOAD_OLDER_TOP_PX,
  LONG_PRESS_MS,
  MAX_EMOTE_SUGGESTIONS,
  MAX_MENTION_SUGGESTIONS,
  MENU_GHOST_MS,
  MENU_ROOM_PX,
  POLL_DURATION_PRESETS,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_OPTION_MAX_LEN,
  PRESS_DELAY_MS,
  QUICK_REACTIONS,
  SWIPE_MAX_PX,
  SWIPE_REPLY_PX,
  TYPING_EXPIRE_MS,
  TYPING_SEND_THROTTLE_MS,
  applyOptimisticReaction,
  colorForUser,
  formatPollRemaining,
  isCoarsePointer,
  isoDay,
  mergeMessages,
  quoteText,
  readStoredDraft,
  readStoredSpellLang,
  renderMessageContent,
  threadRows,
  withLanSeparators,
  writeStoredDraft,
  writeStoredSpellLang,
  type ChatOnlineMember,
  type ChatRow,
  type SpellLang,
  type ThreadRow,
} from '../lib/chatThreadUtils'

export {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_TYPES,
  CHAT_MESSAGES_KEPT,
  applyOptimisticReaction,
  colorForUser,
  formatPollRemaining,
  mergeMessages,
  quoteText,
  renderMessageContent,
  threadRows,
  withLanSeparators,
}
export type { ChatOnlineMember, ChatRow, ThreadRow }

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
  /** Currently online crew members shown in the mobile native-style header. */
  onlineUsers?: ChatOnlineMember[]
  /** True while the mobile virtual keyboard is open (visualViewport shrunk). */
  keyboardOpen?: boolean
  /** Current visualViewport height on mobile so we stay pinned at the bottom when the keyboard opens. */
  viewportHeight?: number | null
  /** Active/upcoming LAN id used by LAN quick actions (game servers). Falls back to the latest LAN in the thread. */
  activeEventId?: number | null
  /** Show the chess challenge quick action when minigames + duels are enabled. */
  duelsEnabled?: boolean
  /** Show game-server quick share when game servers are enabled. */
  serversEnabled?: boolean
  /** Show WAN Warmup launcher when warmups are enabled. */
  warmupsEnabled?: boolean
}

export default function CravingChatSection({
  heightClassName = 'h-[440px] sm:h-[420px]',
  mode = 'inline',
  onBack,
  subtitle,
  onlineUsers,
  keyboardOpen = false,
  viewportHeight = null,
  activeEventId,
  duelsEnabled = true,
  serversEnabled = false,
  warmupsEnabled = false,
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
  const atBottomRef = useRef(true)
  atBottomRef.current = atBottom
  const [seenUpTo, setSeenUpTo] = useState(0)
  // Point 2: long press and swipe on a bubble (phones have no hover).
  // `opened`: this press has opened the menu; menuReleasedAt: when the finger
  // that opened it lifted (see menuAction).
  const touch = useRef<{
    x: number
    y: number
    timer: number
    pressTimer: number
    opened: boolean
    swiping: boolean
    vibrated: boolean
  } | null>(null)
  const menuReleasedAt = useRef(0)
  const lastTap = useRef<{ id: number; at: number } | null>(null)
  const [swipeState, setSwipeState] = useState<{ id: number; dx: number } | null>(null)
  const [pressingId, setPressingId] = useState<number | null>(null)
  const [doubleTapPopId, setDoubleTapPopId] = useState<number | null>(null)
  const doubleTapPopTimer = useRef<number | null>(null)
  const [highlightedId, setHighlightedId] = useState<number | null>(null)
  const highlightTimer = useRef<number | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchMatchIdx, setSearchMatchIdx] = useState(0)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [quickActionsOpen, setQuickActionsOpen] = useState(false)
  const [composerSheetOpen, setComposerSheetOpen] = useState(false)
  const [warmupModalOpen, setWarmupModalOpen] = useState(false)
  const [compressingImage, setCompressingImage] = useState(false)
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
  const searchMatchIds = useMemo(
    () =>
      normalizedSearch
        ? messages
            .filter(
              (m) =>
                m.content.toLowerCase().includes(normalizedSearch)
                || m.username.toLowerCase().includes(normalizedSearch),
            )
            .map((m) => m.id)
        : [],
    [messages, normalizedSearch],
  )
  // Keep full conversation context visible while searching (WhatsApp/Discord
  // style): matching messages are highlighted and stepped through with ↑ / ↓.
  const displayedMessages = messages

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
    if (doubleTapPopTimer.current !== null) window.clearTimeout(doubleTapPopTimer.current)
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
    // this upserts by id instead of only appending. Also prune matching
    // optimistic `pending` bubbles immediately so a fast WebSocket echo on
    // Desktop / local LAN never flashes a duplicate before POST resolves.
    onMessages: (incoming) => {
      if (user?.id && incoming.length > 0) {
        const ownIncoming = incoming.filter((m) => m.user_id === user.id)
        if (ownIncoming.length > 0) {
          setPending((prev) => {
            if (prev.length === 0) return prev
            const remaining = [...prev]
            for (const m of ownIncoming) {
              const norm = m.content.trim()
              const replyId = m.reply_to?.id ?? null
              const idx = remaining.findIndex(
                (p) => !p.failed && p.content.trim() === norm && p.replyToId === replyId,
              )
              if (idx !== -1) remaining.splice(idx, 1)
            }
            return remaining.length === prev.length ? prev : remaining
          })
        }
      }
      setMessages((prev) => mergeMessages(prev, incoming, false, keep))
    },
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

  // Keep the latest messages pinned above the virtual keyboard when iOS/Android
  // shrinks visualViewport while the user is already at the bottom of the chat.
  useEffect(() => {
    if (viewportHeight == null && !keyboardOpen) return
    if (!atBottomRef.current) return
    const raf = requestAnimationFrame(() => scrollListToBottom())
    return () => cancelAnimationFrame(raf)
  }, [viewportHeight, keyboardOpen])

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

  const jumpToMessageRef = useRef(jumpToMessage)
  jumpToMessageRef.current = jumpToMessage

  // When the search query changes, jump straight to the newest matching message.
  useEffect(() => {
    if (!normalizedSearch || searchMatchIds.length === 0) {
      setSearchMatchIdx(0)
      return
    }
    const newestIdx = searchMatchIds.length - 1
    setSearchMatchIdx(newestIdx)
    const targetId = searchMatchIds[newestIdx]
    const raf = requestAnimationFrame(() => jumpToMessageRef.current(targetId))
    return () => cancelAnimationFrame(raf)
  }, [normalizedSearch, searchMatchIds])

  const stepSearchMatch = (delta: -1 | 1) => {
    if (searchMatchIds.length === 0) return
    const nextIdx = (searchMatchIdx + delta + searchMatchIds.length) % searchMatchIds.length
    setSearchMatchIdx(nextIdx)
    jumpToMessage(searchMatchIds[nextIdx])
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
      const start = {
        x: point.clientX,
        y: point.clientY,
        timer: 0,
        pressTimer: 0,
        opened: false,
        swiping: false,
        vibrated: false,
      }
      // Wait briefly before applying the scale-down press feedback so normal
      // vertical scrolling never makes bubbles "pump" under the thumb.
      start.pressTimer = window.setTimeout(() => {
        if (touch.current === start && !start.swiping && !start.opened) {
          setPressingId(m.id)
        }
      }, PRESS_DELAY_MS)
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
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        window.clearTimeout(start.timer)
        window.clearTimeout(start.pressTimer)
        setPressingId(null)
      }
      // Swipe inward to reply: right on incoming bubbles, left on own bubbles
      // (so right-aligned own bubbles never slide off-screen to the right).
      const swipeDir = m.is_mine ? -1 : 1
      const inward = dx * swipeDir
      if (!start.opened && inward > 10 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        start.swiping = true
        const clamped = Math.min(SWIPE_MAX_PX, inward) * swipeDir
        setSwipeState({ id: m.id, dx: clamped })
        if (Math.abs(clamped) >= SWIPE_REPLY_PX && !start.vibrated) {
          start.vibrated = true
          navigator.vibrate?.(12)
        }
      } else if (start.swiping && inward <= 10) {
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
      window.clearTimeout(start.pressTimer)
      if (start.opened) {
        // The lift would click whatever the menu just put under the finger.
        e.preventDefault()
        menuReleasedAt.current = Date.now()
        return
      }
      const point = e.changedTouches[0]
      const dx = point.clientX - start.x
      const dy = point.clientY - start.y
      const inward = dx * (m.is_mine ? -1 : 1)
      if (inward > SWIPE_REPLY_PX && Math.abs(dy) < 40) {
        startReply(m)
        return
      }
      // Double-tap on any bubble -> quick 👍 reaction + brief visual pop.
      if (
        Math.abs(dx) < 10
        && Math.abs(dy) < 10
        && !(e.target instanceof Element && e.target.closest('a, button, input, textarea'))
      ) {
        const now = Date.now()
        if (lastTap.current && lastTap.current.id === m.id && now - lastTap.current.at < DOUBLE_TAP_MS) {
          lastTap.current = null
          navigator.vibrate?.(10)
          setDoubleTapPopId(m.id)
          if (doubleTapPopTimer.current !== null) window.clearTimeout(doubleTapPopTimer.current)
          doubleTapPopTimer.current = window.setTimeout(() => setDoubleTapPopId(null), DOUBLE_TAP_POP_MS)
          void pickReaction(m.id, '👍')
        } else {
          lastTap.current = { id: m.id, at: now }
        }
      }
    },
    onTouchCancel: () => {
      if (touch.current) {
        window.clearTimeout(touch.current.timer)
        window.clearTimeout(touch.current.pressTimer)
      }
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

  // Lot 3: a picture to send — reject >12 MB immediately before touching
  // canvas memory, and compress large non-GIF phone photos (>450 KB) on the
  // client (max 1920px WebP/JPEG) so iPhone shots upload fast on 4G.
  const pickImage = async (file: File | undefined) => {
    if (!file) return
    if (!CHAT_IMAGE_TYPES.includes(file.type)) {
      push(t('cravingChat.imageType'), 'error')
      return
    }
    if (file.size > CHAT_IMAGE_MAX_BYTES) {
      push(t('cravingChat.imageTooBig'), 'error')
      return
    }
    let readyFile = file
    if (file.type !== 'image/gif' && file.size > CHAT_IMAGE_COMPRESS_THRESHOLD_BYTES) {
      setCompressingImage(true)
      try {
        readyFile = await compressChatImage(file)
      } finally {
        setCompressingImage(false)
      }
    }
    setImage({ file: readyFile, url: URL.createObjectURL(readyFile) })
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
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(caretPos, caretPos)
    })
  }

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

  const rows = threadRows(displayedMessages, lans, !hasMore, readAtOpen)
  const hideInlineEmoji = isMobilePage && isCoarsePointer()
  const showMatrixTicker = canWrite && editingId == null && !(isMobilePage && (keyboardOpen || !!replyingTo || !!image || !!pollOptions))

  return (
    <div className={`${isMobilePage ? 'border-0' : 'border border-border'} bg-card flex flex-col ${heightClassName}`}>
      <ChatHeaderBar
        isMobilePage={isMobilePage}
        onBack={onBack}
        subtitle={subtitle}
        onlineUsers={onlineUsers}
        socketStatus={socketStatus}
        typingText={typingText}
        searchInputRef={searchInputRef}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        normalizedSearch={normalizedSearch}
        searchMatchIds={searchMatchIds}
        searchMatchIdx={searchMatchIdx}
        stepSearchMatch={stepSearchMatch}
        spellLang={spellLang}
        toggleSpellLang={() => { void toggleSpellLang() }}
        notifyAll={notifyAll}
        toggleNotify={() => { void toggleNotify() }}
        pinned={pinned}
        isAdmin={isAdmin}
        onJumpToMessage={jumpToMessage}
        onUnpin={async () => {
          try {
            await chatApi.unpin()
            setPinned(null)
          } catch (e) {
            push(apiErrorMessage(e, t), 'error')
          }
        }}
      />

      <div className="relative flex-1 min-h-0 flex flex-col">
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
              {t('cravingChat.empty')}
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
                  <div key={`day-${row.day}`} className={`${topGap} sticky top-1 z-[3] flex justify-center pointer-events-none`} role="separator">
                    <span className="font-mono-label text-[10px] text-muted-foreground px-2.5 py-0.5 bg-muted/95 backdrop-blur-sm border border-border/60 shadow-sm">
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
              return (
                <ChatMessageBubble
                  key={m.id}
                  message={m}
                  grouped={row.grouped}
                  topGap={topGap}
                  swipeDx={swipeState?.id === m.id ? swipeState.dx : 0}
                  isPressing={pressingId === m.id}
                  isHighlighted={highlightedId === m.id}
                  isDoubleTapPop={doubleTapPopId === m.id}
                  isMenuOpen={openMenuId === m.id}
                  isReactingOpen={reactingId === m.id}
                  reactingExpanded={reactingExpanded}
                  popoverUp={popoverUp}
                  normalizedSearch={normalizedSearch}
                  seenBy={seenBy}
                  pinned={pinned}
                  isAdmin={isAdmin}
                  canEdit={canEdit(m)}
                  pollClock={pollClock}
                  votersExpanded={!!expandedPollVoters[m.id]}
                  touchHandlers={touchHandlers(m)}
                  opensUp={opensUp}
                  menuAction={menuAction}
                  onOpenMenu={openMenu}
                  onCloseMenu={() => setOpenMenuId(null)}
                  onSetReacting={(id, expanded, up) => {
                    setPopoverUp(up)
                    setReactingId(id)
                    setReactingExpanded(expanded)
                  }}
                  onToggleReactingExpanded={() => setReactingExpanded((v) => !v)}
                  onPickReaction={(msgId, emoji) => { void pickReaction(msgId, emoji) }}
                  onStartReply={startReply}
                  onCopyMessage={(msg) => { void copyMessageText(msg) }}
                  onStartEdit={startEdit}
                  onTogglePin={(msg) => { void togglePin(msg) }}
                  onRemove={(msgId) => { void remove(msgId) }}
                  onJumpToMessage={jumpToMessage}
                  onOpenPhotoViewer={(msgId) => setPhotoViewerId(msgId)}
                  onVote={(msgId, optionId) => { void vote(msgId, optionId) }}
                  onTogglePollVoters={(msgId) => setExpandedPollVoters((prev) => ({ ...prev, [msgId]: !prev[msgId] }))}
                  onWarmupUpdate={(msgId, next: WarmUpSession) => {
                    setMessages((prev) => prev.map((msg) => (msg.id === msgId ? { ...msg, warmup: next } : msg)))
                  }}
                />
              )
            })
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
        </div>
        {(!atBottom || unseen > 0) && (
          <div
            className={`pointer-events-none absolute bottom-3 z-10 flex ${
              unseen > 0 ? 'inset-x-0 justify-center' : 'right-3 justify-end'
            }`}
          >
            {unseen > 0 ? (
              <button
                type="button"
                onClick={() => { scrollListToBottom(); setAtBottom(true); if (lastMessageId !== undefined) setSeenUpTo(lastMessageId) }}
                className="pointer-events-auto font-mono-label text-[10px] px-3 py-1.5 bg-accent text-accent-foreground shadow-lg flex items-center gap-1"
              >
                <ArrowDown size={11} /> {t('cravingChat.newMessages', { count: unseen })}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { scrollListToBottom(); setAtBottom(true); if (lastMessageId !== undefined) setSeenUpTo(lastMessageId) }}
                aria-label={t('cravingChat.scrollToBottom')}
                title={t('cravingChat.scrollToBottom')}
                className="pointer-events-auto w-9 h-9 flex items-center justify-center bg-card/95 backdrop-blur-sm border border-border text-muted-foreground hover:text-accent hover:border-accent shadow-lg transition-colors"
              >
                <ArrowDown size={16} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
      </div>

      <ChatComposer
        isMobilePage={isMobilePage}
        typingText={typingText}
        replyingTo={replyingTo}
        editingId={editingId}
        onCancelComposerMode={cancelComposerMode}
        compressingImage={compressingImage}
        image={image}
        onClearImage={() => setImage(null)}
        sending={sending}
        pollOptions={pollOptions}
        setPollOptions={setPollOptions}
        pollDurationMinutes={pollDurationMinutes}
        setPollDurationMinutes={setPollDurationMinutes}
        showMatrixTicker={showMatrixTicker}
        canWrite={canWrite}
        fileRef={fileRef}
        onPickImage={(file) => { void pickImage(file) }}
        composerSheetOpen={composerSheetOpen}
        setComposerSheetOpen={setComposerSheetOpen}
        onTogglePoll={togglePoll}
        quickActionsOpen={quickActionsOpen}
        setQuickActionsOpen={setQuickActionsOpen}
        resolvedEventId={resolvedEventId}
        duelsEnabled={duelsEnabled}
        serversEnabled={serversEnabled}
        warmupsEnabled={warmupsEnabled}
        onExpressPoll={startExpressPoll}
        onStartWarmup={() => setWarmupModalOpen(true)}
        onChessChallenge={insertChessChallenge}
        onShareServer={insertServerShare}
        emojiPickerOpen={emojiPickerOpen}
        setEmojiPickerOpen={setEmojiPickerOpen}
        mentionQuery={mentionQuery}
        mentionMatches={mentionMatches}
        mentionIndex={mentionIndex}
        onInsertMention={insertMention}
        emoteQuery={emoteQuery}
        emoteMatches={emoteMatches}
        emoteIndex={emoteIndex}
        onInsertEmote={insertEmote}
        onInsertEmoji={insertEmoji}
        composerRef={composerRef}
        draft={draft}
        onDraftChange={handleDraftChange}
        onComposerKeyDown={handleComposerKeyDown}
        spellLang={spellLang}
        hideInlineEmoji={hideInlineEmoji}
        filledOptionsCount={filledOptions.length}
        onSend={() => { void send() }}
      />

      {composerSheetOpen && isMobilePage && (
        <ChatComposerSheet
          eventId={resolvedEventId}
          duelsEnabled={duelsEnabled}
          serversEnabled={serversEnabled}
          warmupsEnabled={warmupsEnabled}
          onPickImage={() => fileRef.current?.click()}
          onStartPoll={togglePoll}
          onExpressPoll={startExpressPoll}
          onStartWarmup={() => setWarmupModalOpen(true)}
          onChessChallenge={insertChessChallenge}
          onShareServer={insertServerShare}
          onClose={() => setComposerSheetOpen(false)}
        />
      )}

      {pollOptions && isMobilePage && (
        <ChatPollSheet
          question={draft}
          options={pollOptions}
          durationMinutes={pollDurationMinutes}
          durationPresets={POLL_DURATION_PRESETS}
          minOptions={POLL_MIN_OPTIONS}
          maxOptions={POLL_MAX_OPTIONS}
          maxOptionLen={POLL_OPTION_MAX_LEN}
          sending={sending}
          canSubmit={!!draft.trim() && filledOptions.length >= POLL_MIN_OPTIONS}
          onQuestionChange={(v) => { setDraft(v); writeStoredDraft(v) }}
          onOptionsChange={(next) => setPollOptions(next)}
          onDurationChange={(mins) => setPollDurationMinutes(mins)}
          onSubmit={() => void send()}
          onClose={() => { setPollOptions(null); setPollDurationMinutes(null) }}
        />
      )}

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

      {warmupsEnabled && (
        <CreateWarmUpModal
          open={warmupModalOpen}
          onClose={() => setWarmupModalOpen(false)}
          onCreated={() => {
            void chatApi.getThread().then((thread) => {
              setMessages((prev) => mergeMessages(prev, thread.messages, false, keep))
            }).catch(() => {})
          }}
        />
      )}
    </div>
  )
}
