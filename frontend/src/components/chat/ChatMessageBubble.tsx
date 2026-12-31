import { Link } from 'react-router-dom'
import { Check, ChevronDown, Copy, CornerUpLeft, Pencil, Pin, PinOff, Plus, Smile, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  QUICK_REACTIONS,
  SWIPE_REPLY_PX,
  colorForUser,
  formatClockTime,
  isCoarsePointer,
  quoteText,
  renderMessageContent,
} from '../../lib/chatThreadUtils'
import { isEmojiOnlyMessage } from '../../lib/chatHelpers'
import { formatDate } from '../../lib/formatDate'
import type { ChatMessage, PinnedMessage, WarmUpSession } from '../../types'
import ExternalLink from '../ui/ExternalLink'
import { FramedAvatar, StyledName } from '../ui/Framed'
import { CHAT_EMOJI_GRID } from './ChatEmojiPicker'
import ChatPollCard from './ChatPollCard'
import WarmUpCard from '../warmups/WarmUpCard'
import type { TouchHandlerProps } from './ChatHeaderBar'

interface ChatMessageBubbleProps {
  message: ChatMessage
  grouped: boolean
  topGap: string
  swipeDx: number
  isPressing: boolean
  isHighlighted: boolean
  isDoubleTapPop: boolean
  isMenuOpen: boolean
  isReactingOpen: boolean
  reactingExpanded: boolean
  popoverUp: boolean
  normalizedSearch: string
  seenBy: { message_id: number; count: number } | null
  pinned: PinnedMessage | null
  isAdmin: boolean
  canEdit: boolean
  pollClock: number
  votersExpanded: boolean
  touchHandlers: TouchHandlerProps
  opensUp: (bubble: Element | null) => boolean
  menuAction: (fn: () => void) => () => void
  onOpenMenu: (id: number, bubble: Element | null) => void
  onCloseMenu: () => void
  onSetReacting: (id: number | null, expanded: boolean, up: boolean) => void
  onToggleReactingExpanded: () => void
  onPickReaction: (messageId: number, emoji: string) => void
  onStartReply: (m: ChatMessage) => void
  onCopyMessage: (m: ChatMessage) => void
  onStartEdit: (m: ChatMessage) => void
  onTogglePin: (m: ChatMessage) => void
  onRemove: (messageId: number) => void
  onJumpToMessage: (targetId: number) => void
  onOpenPhotoViewer: (messageId: number) => void
  onVote: (messageId: number, optionId: number) => void
  onTogglePollVoters: (messageId: number) => void
  onWarmupUpdate?: (messageId: number, next: WarmUpSession) => void
}

/** Single chat thread message bubble with swipe-reply, hover toolbar, menus, polls, link previews, and reactions. */
export default function ChatMessageBubble({
  message: m,
  grouped,
  topGap,
  swipeDx,
  isPressing,
  isHighlighted,
  isDoubleTapPop,
  isMenuOpen,
  isReactingOpen,
  reactingExpanded,
  popoverUp,
  normalizedSearch,
  seenBy,
  pinned,
  isAdmin,
  canEdit,
  pollClock,
  votersExpanded,
  touchHandlers,
  opensUp,
  menuAction,
  onOpenMenu,
  onCloseMenu,
  onSetReacting,
  onToggleReactingExpanded,
  onPickReaction,
  onStartReply,
  onCopyMessage,
  onStartEdit,
  onTogglePin,
  onRemove,
  onJumpToMessage,
  onOpenPhotoViewer,
  onVote,
  onTogglePollVoters,
  onWarmupUpdate,
}: ChatMessageBubbleProps) {
  const { t } = useTranslation()

  // Popovers anchor toward the bubble's own side (right for mine,
  // left for others') so they grow inward, toward the center of
  // the chat, instead of always growing leftward off a right-1
  // anchor — which spilled off the chat box's edge for short
  // bubbles sitting close to either side.
  // Bubble width: 75% alone gave ~2000px single lines on a 3440px
  // ultrawide (the page has no max-w), hence the 40rem cap.
  const anchorSide = m.is_mine ? 'right-1' : 'left-1'
  const swipeAbs = Math.abs(swipeDx)
  const swipeReady = swipeAbs >= SWIPE_REPLY_PX
  const emojiOnly = !!m.content && !m.image_url && !m.poll && !m.link_preview && isEmojiOnlyMessage(m.content)
  const inlineMeta = !!m.content && !m.image_url && !m.poll && !m.link_preview && !emojiOnly

  return (
    <div
      data-msg-id={m.id}
      className={`${topGap} relative group flex ${m.is_mine ? 'justify-end' : 'justify-start'} transition-colors duration-300 ${
        isHighlighted ? 'bg-accent/15 ring-1 ring-accent' : ''
      }`}
    >
      {swipeAbs > 8 && (
        <div
          aria-hidden
          style={{ opacity: Math.min(1, swipeAbs / SWIPE_REPLY_PX) }}
          className={`pointer-events-none absolute ${swipeDx < 0 ? 'right-1' : 'left-1'} top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center border bg-card transition-colors ${
            swipeReady ? 'border-accent text-accent' : 'border-border text-muted-foreground'
          }`}
        >
          <CornerUpLeft size={14} strokeWidth={1.75} />
        </div>
      )}
      <div
        style={swipeDx !== 0 ? { transform: `translateX(${swipeDx}px)` } : undefined}
        className={`flex flex-col ${m.is_mine ? 'items-end' : 'items-start'} max-w-[min(84%,40rem)] sm:max-w-[min(75%,40rem)] ${
          swipeDx === 0 ? 'transition-transform duration-150' : ''
        }`}
      >
        <div
          {...touchHandlers}
          data-chat-bubble
          className={`relative w-full px-3 py-2 border touch-callout-none touch-pan-y transition-transform duration-150 ${
            isPressing ? 'scale-[0.98]' : ''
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
                const up = opensUp(e.currentTarget.closest('[data-chat-bubble]'))
                onSetReacting(isReactingOpen ? null : m.id, false, up)
                onCloseMenu()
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
                if (isMenuOpen) onCloseMenu()
                else onOpenMenu(m.id, e.currentTarget.closest('[data-chat-bubble]'))
              }}
              className="p-1 text-muted-foreground hover:text-accent"
              title={t('cravingChat.moreActions')}
              aria-label={t('cravingChat.moreActions')}
            >
              <ChevronDown size={13} strokeWidth={1.5} />
            </button>
          </div>

          {isMenuOpen && !isCoarsePointer() && (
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
                      onClick={menuAction(() => onPickReaction(m.id, emoji))}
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
                    onCloseMenu()
                    onSetReacting(m.id, true, popoverUp)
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
                onClick={menuAction(() => onStartReply(m))}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left"
              >
                <CornerUpLeft size={12} strokeWidth={1.5} /> {t('cravingChat.reply')}
              </button>
              {m.content.trim() && (
                <button
                  type="button"
                  onClick={menuAction(() => onCopyMessage(m))}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                >
                  <Copy size={12} strokeWidth={1.5} /> {t('cravingChat.copyText')}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={menuAction(() => onStartEdit(m))}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                >
                  <Pencil size={12} strokeWidth={1.5} /> {t('cravingChat.edit')}
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={menuAction(() => onTogglePin(m))}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border"
                >
                  {pinned?.id === m.id ? (
                    <><PinOff size={12} strokeWidth={1.5} /> {t('cravingChat.unpin')}</>
                  ) : (
                    <><Pin size={12} strokeWidth={1.5} /> {t('cravingChat.pin')}</>
                  )}
                </button>
              )}
              {(m.is_mine || isAdmin) && (
                <button
                  type="button"
                  onClick={menuAction(() => onRemove(m.id))}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-left border-t border-border text-red-400"
                >
                  <Trash2 size={12} strokeWidth={1.5} /> {t('cravingChat.deleteButton')}
                </button>
              )}
            </div>
          )}

          {isReactingOpen && (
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
                      onClick={() => onPickReaction(m.id, emoji)}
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
                  onClick={onToggleReactingExpanded}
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
                        onClick={() => onPickReaction(m.id, emoji)}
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
          {!grouped && (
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
              onClick={() => onJumpToMessage(m.reply_to!.id)}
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
              onClick={() => onOpenPhotoViewer(m.id)}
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

          {isDoubleTapPop && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 z-30 text-2xl lpm-doubletap-pop drop-shadow"
            >
              👍
            </span>
          )}

          {m.content && (
            emojiOnly ? (
              <p className="text-3xl leading-snug tracking-wide">{m.content.trim()}</p>
            ) : inlineMeta ? (
              <p className="text-sm whitespace-pre-wrap break-words after:content-[''] after:block after:clear-both">
                {renderMessageContent(m.content, m.mentions, normalizedSearch)}
                <span className="float-right ml-2.5 mt-1 -mb-0.5 inline-flex items-center gap-1 select-none">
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
                </span>
              </p>
            ) : (
              <p className="text-sm whitespace-pre-wrap break-words">
                {renderMessageContent(m.content, m.mentions, normalizedSearch)}
              </p>
            )
          )}

          {m.poll && (
            <ChatPollCard
              messageId={m.id}
              isMine={m.is_mine}
              poll={m.poll}
              pollClock={pollClock}
              votersExpanded={votersExpanded}
              onToggleVoters={() => onTogglePollVoters(m.id)}
              onVote={onVote}
            />
          )}

          {m.warmup && (
            <WarmUpCard
              session={m.warmup}
              compact
              onUpdate={(next) => onWarmupUpdate?.(m.id, next)}
            />
          )}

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

          {!inlineMeta && (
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
          )}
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
                    onClick={() => onPickReaction(m.id, r.emoji)}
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
                const bubble = e.currentTarget.closest('[data-msg-id]')?.querySelector('[data-chat-bubble]') ?? null
                if (isCoarsePointer()) {
                  onOpenMenu(m.id, bubble)
                } else {
                  const up = opensUp(bubble)
                  onSetReacting(isReactingOpen ? null : m.id, false, up)
                  onCloseMenu()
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
  )
}
