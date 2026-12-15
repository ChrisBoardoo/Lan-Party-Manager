import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, Plus, Send, Vote, X } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'

interface DurationPreset {
  value: number | null
  labelKey: string
}

interface Props {
  question: string
  options: string[]
  durationMinutes: number | null
  durationPresets: readonly DurationPreset[]
  minOptions: number
  maxOptions: number
  maxOptionLen: number
  sending: boolean
  canSubmit: boolean
  onQuestionChange: (value: string) => void
  onOptionsChange: (options: string[]) => void
  onDurationChange: (minutes: number | null) => void
  onSubmit: () => void
  onClose: () => void
}

const DISMISS_DRAG_PX = 85

/**
 * Dedicated mobile bottom-sheet for creating polls so the keyboard and poll
 * inputs never crush the message list behind it on phones.
 */
export default function ChatPollSheet({
  question,
  options,
  durationMinutes,
  durationPresets,
  minOptions,
  maxOptions,
  maxOptionLen,
  sending,
  canSubmit,
  onQuestionChange,
  onOptionsChange,
  onDurationChange,
  onSubmit,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const [dragY, setDragY] = useState(0)
  const dragStartY = useRef<number | null>(null)
  const questionRef = useRef<HTMLInputElement>(null)
  useBodyScrollLock(true)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    requestAnimationFrame(() => questionRef.current?.focus())
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const onDragStart = (e: ReactTouchEvent) => {
    dragStartY.current = e.touches[0].clientY
  }
  const onDragMove = (e: ReactTouchEvent) => {
    if (dragStartY.current === null) return
    setDragY(Math.max(0, e.touches[0].clientY - dragStartY.current))
  }
  const onDragEnd = () => {
    if (dragY >= DISMISS_DRAG_PX) onClose()
    else setDragY(0)
    dragStartY.current = null
  }

  return (
    <div data-chat-popover className="fixed inset-0 z-[60] flex flex-col justify-end">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('cravingChat.pollCancel')}
        onClick={onClose}
        className="absolute inset-0 bg-background/75 backdrop-blur-[2px] cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('cravingChat.addPoll')}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`relative bg-card border-t border-border max-h-[88dvh] overflow-y-auto pb-[calc(0.9rem+env(safe-area-inset-bottom))] overscroll-contain lpm-sheet-up ${
          dragY === 0 ? 'transition-transform duration-150' : ''
        }`}
      >
        <div
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          onTouchCancel={onDragEnd}
        >
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="w-10 h-1 bg-border rounded-full" />
          </div>
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/40">
            <span className="font-mono-label text-[11px] text-accent flex items-center gap-1.5">
              <Vote size={13} strokeWidth={1.75} /> {t('cravingChat.addPoll')}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('cravingChat.pollCancel')}
              className="min-w-[36px] min-h-[36px] -m-1.5 flex items-center justify-center text-muted-foreground active:text-foreground"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (canSubmit && !sending) onSubmit()
          }}
          className="p-4 space-y-3"
        >
          <div>
            <input
              ref={questionRef}
              value={question}
              onChange={(e) => onQuestionChange(e.target.value)}
              placeholder={t('cravingChat.pollQuestionPlaceholder')}
              aria-label={t('cravingChat.pollQuestionPlaceholder')}
              maxLength={240}
              className="w-full bg-muted border border-border px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
            />
          </div>

          <div className="space-y-2">
            {options.map((option, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={option}
                  onChange={(e) => onOptionsChange(options.map((o, j) => (j === i ? e.target.value : o)))}
                  placeholder={t('cravingChat.pollOption', { n: i + 1 })}
                  aria-label={t('cravingChat.pollOption', { n: i + 1 })}
                  maxLength={maxOptionLen}
                  className="flex-1 min-w-0 bg-muted border border-border px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
                />
                {options.length > minOptions && (
                  <button
                    type="button"
                    onClick={() => onOptionsChange(options.filter((_, j) => j !== i))}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center text-muted-foreground active:text-foreground flex-shrink-0"
                    aria-label={t('cravingChat.pollRemoveOption')}
                  >
                    <X size={15} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            ))}

            {options.length < maxOptions && (
              <button
                type="button"
                onClick={() => onOptionsChange([...options, ''])}
                className="font-mono-label text-[11px] text-muted-foreground active:text-foreground flex items-center gap-1.5 py-1"
              >
                <Plus size={13} strokeWidth={1.75} /> {t('cravingChat.pollAddOption')}
              </button>
            )}
          </div>

          <div className="pt-1 space-y-1.5">
            <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1">
              <Clock size={11} strokeWidth={1.75} aria-hidden /> {t('cravingChat.pollDuration')}
            </p>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t('cravingChat.pollDuration')}>
              {durationPresets.map((preset) => {
                const active = durationMinutes === preset.value
                return (
                  <button
                    key={preset.labelKey}
                    type="button"
                    onClick={() => onDurationChange(preset.value)}
                    aria-pressed={active}
                    className={`font-mono-label text-[10px] py-2 border transition-colors ${
                      active
                        ? 'border-accent text-accent bg-accent/15'
                        : 'border-border text-muted-foreground active:text-foreground'
                    }`}
                  >
                    {t(preset.labelKey)}
                  </button>
                )
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={sending || !canSubmit}
            className="w-full min-h-[44px] bg-accent text-accent-foreground font-mono-label text-xs flex items-center justify-center gap-2 disabled:opacity-40 transition-opacity"
          >
            <Send size={14} strokeWidth={1.75} />
            {sending ? t('cravingChat.sending') : t('cravingChat.sendButton')}
          </button>
        </form>
      </div>
    </div>
  )
}
