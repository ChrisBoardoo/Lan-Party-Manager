import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

export const CHAT_EMOJI_GRID = [
  '👍', '👎', '❤️', '🔥', '😂', '🤣', '😆', '😉', '😍',
  '😮', '😢', '😠', '👏', '👀', '🤝', '🙏', '💯', '💀',
  '🤡', '🎉', '⚡', '🚀', '🎮', '🏆', '♟️', '🎯', '👑',
  '🍕', '🍺', '☕', '💤', '🎧', '🎙️', '📷', '✅', '❌',
] as const

interface Props {
  onPick: (emoji: string) => void
  onClose: () => void
}

/** Compact brutalist emoji picker anchored above the chat composer. */
export default function ChatEmojiPicker({ onPick, onClose }: Props) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t('cravingChat.emojiPicker')}
      data-chat-popover
      className="absolute bottom-full right-0 mb-2 w-[min(19.5rem,calc(100vw-1.5rem))] bg-card border border-border p-2 z-30"
    >
      <div className="grid grid-cols-9 gap-0.5">
        {CHAT_EMOJI_GRID.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(emoji)}
            aria-label={emoji}
            title={emoji}
            className="h-9 sm:h-8 flex items-center justify-center text-lg sm:text-base border border-transparent hover:border-border hover:bg-muted active:bg-muted transition-colors"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  )
}
