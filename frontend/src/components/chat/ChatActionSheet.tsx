import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, CornerUpLeft, Pencil, Pin, PinOff, Plus, Trash2, X } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import type { ChatMessage } from '../../types'
import { CHAT_EMOJI_GRID } from './ChatEmojiPicker'

interface Props {
  message: ChatMessage
  preview: string
  quickReactions: readonly string[]
  canEdit: boolean
  isAdmin: boolean
  isPinned: boolean
  onReact: (emoji: string) => void
  onReply: () => void
  onCopy: () => void
  onEdit: () => void
  onTogglePin: () => void
  onDelete: () => void
  onClose: () => void
}

/**
 * WhatsApp/Telegram-style bottom action sheet for touch devices with a
 * Discord-style "who reacted" breakdown and an expandable full emoji palette.
 */
export default function ChatActionSheet({
  message,
  preview,
  quickReactions,
  canEdit,
  isAdmin,
  isPinned,
  onReact,
  onReply,
  onCopy,
  onEdit,
  onTogglePin,
  onDelete,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const [showAllEmojis, setShowAllEmojis] = useState(false)
  const [dragY, setDragY] = useState(0)
  const dragStartY = useRef<number | null>(null)
  useBodyScrollLock(true)

  const onDragStart = (e: ReactTouchEvent) => {
    dragStartY.current = e.touches[0].clientY
  }
  const onDragMove = (e: ReactTouchEvent) => {
    if (dragStartY.current === null) return
    setDragY(Math.max(0, e.touches[0].clientY - dragStartY.current))
  }
  const onDragEnd = () => {
    if (dragY >= 80) onClose()
    else setDragY(0)
    dragStartY.current = null
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const myEmoji = message.reactions.find((r) => r.mine)?.emoji ?? null

  return (
    <div
      data-chat-popover
      className="fixed inset-0 z-[60] flex flex-col justify-end"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-background/75 backdrop-blur-[2px] cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('cravingChat.messageActions')}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`relative bg-card border-t border-border max-h-[85dvh] overflow-y-auto pb-[calc(0.75rem+env(safe-area-inset-bottom))] overscroll-contain lpm-sheet-up ${
          dragY === 0 ? 'transition-transform duration-150' : ''
        }`}
      >
        {/* Interactive swipe-down handle + message preview header */}
        <div
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          onTouchCancel={onDragEnd}
        >
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="w-10 h-1 bg-border rounded-full" />
          </div>

          <div className="flex items-start justify-between gap-3 px-4 py-2.5 border-b border-border bg-muted/40">
            <div className="min-w-0 flex-1">
              <p className="font-mono-label text-[10px] text-accent truncate">{message.username}</p>
              <p className="text-xs text-muted-foreground truncate mt-0.5">{preview}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="min-w-[40px] min-h-[40px] -m-2 flex items-center justify-center text-muted-foreground active:text-foreground"
            >
              <X size={18} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Quick reactions strip (available on ALL messages) + "+" full emoji palette */}
        <div className="px-3 py-3 border-b border-border space-y-2.5">
          <div className="grid grid-cols-7 gap-1.5">
            {quickReactions.map((emoji) => {
              const active = myEmoji === emoji
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onReact(emoji)}
                  title={emoji}
                  aria-pressed={active}
                  aria-label={`${t('cravingChat.reactButton')} ${emoji}`}
                  className={`min-h-[44px] flex items-center justify-center text-xl rounded-full border transition-all active:scale-90 ${
                    active
                      ? 'border-accent bg-accent/20 ring-1 ring-accent'
                      : 'border-border bg-background active:border-accent active:bg-accent/10'
                  }`}
                >
                  {emoji}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setShowAllEmojis((v) => !v)}
              aria-expanded={showAllEmojis}
              aria-label={t('cravingChat.moreReactions')}
              title={t('cravingChat.moreReactions')}
              className={`min-h-[44px] flex items-center justify-center rounded-full border transition-colors active:scale-90 ${
                showAllEmojis
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'border-border bg-background text-muted-foreground active:text-foreground'
              }`}
            >
              <Plus size={18} strokeWidth={2} />
            </button>
          </div>

          {showAllEmojis && (
            <div className="grid grid-cols-6 gap-1 pt-2 border-t border-border/60">
              {CHAT_EMOJI_GRID.map((emoji) => {
                const active = myEmoji === emoji
                return (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onReact(emoji)}
                    title={emoji}
                    aria-pressed={active}
                    aria-label={`${t('cravingChat.reactButton')} ${emoji}`}
                    className={`min-h-[42px] flex items-center justify-center text-xl rounded border transition-colors active:scale-90 ${
                      active
                        ? 'border-accent bg-accent/20'
                        : 'border-transparent bg-background/60 active:border-border'
                    }`}
                  >
                    {emoji}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Discord-style "Who reacted" breakdown when the message has reactions */}
        {message.reactions.length > 0 && (
          <div className="px-4 py-2.5 border-b border-border bg-background/50 space-y-1.5">
            <p className="font-mono-label text-[10px] text-muted-foreground">
              {t('cravingChat.reactedByTitle')}
            </p>
            <div className="space-y-1">
              {message.reactions.map((r) => (
                <button
                  key={r.emoji}
                  type="button"
                  onClick={() => onReact(r.emoji)}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded border text-left transition-colors ${
                    r.mine
                      ? 'border-accent/60 bg-accent/10 text-foreground'
                      : 'border-border/60 bg-card text-foreground active:bg-muted'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-base leading-none flex-shrink-0">{r.emoji}</span>
                    <span className="text-xs text-muted-foreground truncate">
                      {r.users && r.users.length > 0
                        ? r.users.join(', ')
                        : t('cravingChat.reactionCountOnly', { count: r.count })}
                    </span>
                  </span>
                  <span className={`font-mono text-xs tabular-nums flex-shrink-0 ${r.mine ? 'text-accent font-bold' : 'text-muted-foreground'}`}>
                    {r.count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Message actions */}
        <div className="flex flex-col divide-y divide-border">
          <button
            type="button"
            onClick={onReply}
            className="min-h-[48px] px-4 flex items-center gap-3 text-sm text-foreground active:bg-muted text-left"
          >
            <CornerUpLeft size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('cravingChat.reply')}</span>
          </button>

          {message.content.trim() && (
            <button
              type="button"
              onClick={onCopy}
              className="min-h-[48px] px-4 flex items-center gap-3 text-sm text-foreground active:bg-muted text-left"
            >
              <Copy size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('cravingChat.copyText')}</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="min-h-[48px] px-4 flex items-center gap-3 text-sm text-foreground active:bg-muted text-left"
            >
              <Pencil size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('cravingChat.edit')}</span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={onTogglePin}
              className="min-h-[48px] px-4 flex items-center gap-3 text-sm text-foreground active:bg-muted text-left"
            >
              {isPinned ? (
                <>
                  <PinOff size={16} strokeWidth={1.75} className="text-muted-foreground" />
                  <span>{t('cravingChat.unpin')}</span>
                </>
              ) : (
                <>
                  <Pin size={16} strokeWidth={1.75} className="text-muted-foreground" />
                  <span>{t('cravingChat.pin')}</span>
                </>
              )}
            </button>
          )}

          {(message.is_mine || isAdmin) && (
            <button
              type="button"
              onClick={onDelete}
              className="min-h-[48px] px-4 flex items-center gap-3 text-sm text-red-400 active:bg-muted text-left"
            >
              <Trash2 size={16} strokeWidth={1.75} />
              <span>{t('cravingChat.deleteButton')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
