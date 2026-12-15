import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cardsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { clip } from '../../lib/souvenirDesign'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useToast } from '../../contexts/ToastContext'
import type { CardItem } from '../../types'
import PlayerCard from './PlayerCard'

const SWAP_MS = 360
const SWIPE_PX = 50

type SwapDir = 'next' | 'prev'

export interface ZoomSlide {
  /** Cards held for this deck entry (best rarity first; duplicates if any). */
  cards: CardItem[]
  /** Display title for this card (e.g. username or souvenir caption). */
  title: string
  /** Optional deck/album name shown above the card. */
  subtitle?: string
}

/** "Put up for trade", with an optional note for the market. */
export function ListForm({ onList }: { onList: (note: string) => Promise<void> }) {
  const { t } = useTranslation()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="flex flex-col sm:flex-row gap-2 w-[min(86vw,420px)]"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await onList(note.trim())
        } finally {
          setBusy(false)
        }
      }}
    >
      <input
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 200))}
        placeholder={t('cards.market.notePlaceholder')}
        aria-label={t('cards.market.notePlaceholder')}
        className="flex-1 min-w-0 bg-card border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent"
      />
      <button
        type="submit"
        disabled={busy}
        className="font-mono-label text-[11px] px-4 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-40"
      >
        {t('cards.market.list')}
      </button>
    </form>
  )
}

/** Under a Souvenir card: ask the admins to withdraw it. */
export function WithdrawalRequest({ card }: { card: CardItem }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  if (sent) return <p className="font-mono-label text-[10px] text-muted-foreground">{t('cards.souvenir.requestSent')}</p>
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground underline">
        {t('cards.souvenir.askWithdrawal')}
      </button>
    )
  }
  return (
    <form
      className="flex flex-col gap-2 w-[min(86vw,420px)] text-left"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          await cardsApi.askWithdrawal(card.face_id, reason.trim() || null)
          push(t('cards.souvenir.requestSent'))
          setSent(true)
        } catch (err) {
          push(apiErrorMessage(err, t), 'error')
        } finally {
          setBusy(false)
        }
      }}
    >
      <p className="text-xs text-muted-foreground">{t('cards.souvenir.askWithdrawalHint')}</p>
      <textarea
        value={reason}
        onChange={(e) => setReason(clip(e.target.value, 300))}
        rows={2}
        placeholder={t('cards.souvenir.reasonPlaceholder')}
        aria-label={t('cards.souvenir.reasonPlaceholder')}
        className="bg-card border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent resize-none"
      />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="font-mono-label text-[11px] px-4 py-2 text-muted-foreground hover:text-foreground">
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="font-mono-label text-[11px] px-4 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-40"
        >
          {t('cards.souvenir.sendRequest')}
        </button>
      </div>
    </form>
  )
}

export default function CollectionZoomModal({
  slides,
  initialIndex = 0,
  onClose,
  actions,
}: {
  slides: ZoomSlide[]
  initialIndex?: number
  onClose: () => void
  actions?: (card: CardItem) => ReactNode
}) {
  const { t } = useTranslation()
  const safeStart = Math.max(0, Math.min(initialIndex, slides.length - 1))
  const [index, setIndex] = useState(safeStart)
  const [copyIndex, setCopyIndex] = useState(0)
  const [turn, setTurn] = useState<{ n: number; dir: SwapDir | null }>({ n: 0, dir: null })
  const [leaving, setLeaving] = useState<{ card: CardItem; dir: SwapDir; n: number } | null>(null)
  const indexRef = useRef(safeStart)
  const copyIndexRef = useRef(0)
  const swipeFrom = useRef<number | null>(null)
  const count = slides.length

  const go = useCallback((dir: SwapDir) => {
    if (count < 2) return
    const from = indexRef.current
    const fromSlide = slides[from]
    const fromCard = fromSlide.cards[Math.min(copyIndexRef.current, fromSlide.cards.length - 1)]
    const to = dir === 'next' ? (from + 1) % count : (from - 1 + count) % count
    indexRef.current = to
    copyIndexRef.current = 0
    setLeaving({ card: fromCard, dir, n: Date.now() })
    setIndex(to)
    setCopyIndex(0)
    setTurn((tn) => ({ n: tn.n + 1, dir }))
  }, [count, slides])
  const prev = useCallback(() => go('prev'), [go])
  const next = useCallback(() => go('next'), [go])

  useEffect(() => {
    if (!leaving) return
    const id = window.setTimeout(() => setLeaving(null), SWAP_MS)
    return () => window.clearTimeout(id)
  }, [leaving])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return
      if (e.key === 'ArrowLeft') prev()
      if (e.key === 'ArrowRight') next()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, prev, next])
  useBodyScrollLock()

  const slide = slides[index] ?? slides[0]
  const safeCopyIndex = Math.min(copyIndex, slide.cards.length - 1)
  const card = slide.cards[safeCopyIndex]

  const selectCopy = (nextCopy: number) => {
    copyIndexRef.current = nextCopy
    setCopyIndex(nextCopy)
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm flex flex-col items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={slide.title}
      onClick={onClose}
    >
      <button onClick={onClose} className="absolute top-5 right-5 text-muted-foreground hover:text-foreground p-1" aria-label={t('common.close')}>
        <X size={18} />
      </button>

      <div className="text-center mb-4 px-8 max-w-md" onClick={(e) => e.stopPropagation()}>
        {slide.subtitle && (
          <p className="font-mono-label text-[10px] text-accent truncate">{slide.subtitle}</p>
        )}
        <p className="font-black text-base sm:text-lg tracking-tight text-foreground truncate">
          {slide.title}
        </p>
      </div>

      <div className="flex items-center gap-4 sm:gap-8" onClick={(e) => e.stopPropagation()}>
        {count > 1 && (
          <button onClick={prev} className="hidden sm:block text-muted-foreground hover:text-foreground p-2" aria-label={t('cards.previous')}>
            <ChevronLeft size={24} />
          </button>
        )}
        <div
          className="relative w-[min(76vw,350px)] [touch-action:none]"
          onPointerDown={(e) => { swipeFrom.current = e.clientX }}
          onPointerUp={(e) => {
            const from = swipeFrom.current
            swipeFrom.current = null
            if (from == null) return
            if (e.clientX - from <= -SWIPE_PX) next()
            else if (e.clientX - from >= SWIPE_PX) prev()
          }}
        >
          {leaving && (
            <div key={`out-${leaving.n}`} className={`absolute inset-0 pointer-events-none lpm-swap-out-${leaving.dir}`} aria-hidden="true">
              <PlayerCard card={leaving.card} interactive={false} />
            </div>
          )}
          <div key={`in-${turn.n}-${safeCopyIndex}`} className={turn.dir ? `lpm-swap-in-${turn.dir}` : ''}>
            <PlayerCard card={card} />
          </div>
        </div>
        {count > 1 && (
          <button onClick={next} className="hidden sm:block text-muted-foreground hover:text-foreground p-2" aria-label={t('cards.next')}>
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      {count > 1 && (
        <div className="flex items-center gap-3 mt-5" onClick={(e) => e.stopPropagation()}>
          <button onClick={prev} className="sm:hidden text-muted-foreground hover:text-foreground p-2" aria-label={t('cards.previous')}>
            <ChevronLeft size={22} />
          </button>
          <p className="font-mono-label text-muted-foreground text-[11px] tabular-nums">
            {index + 1} / {count}
          </p>
          <button onClick={next} className="sm:hidden text-muted-foreground hover:text-foreground p-2" aria-label={t('cards.next')}>
            <ChevronRight size={22} />
          </button>
        </div>
      )}

      {slide.cards.length > 1 && (
        <div
          className="flex flex-wrap items-center justify-center gap-1.5 mt-3 max-w-md"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="font-mono-label text-[10px] text-muted-foreground mr-1">
            {t('cards.copiesLabel', { count: slide.cards.length })}
          </span>
          {slide.cards.map((c, ci) => {
            const selected = ci === safeCopyIndex
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => selectCopy(ci)}
                className={`font-mono-label text-[10px] px-2 py-0.5 border transition-colors ${
                  selected
                    ? 'border-accent bg-accent text-accent-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {c.rarity === 'epic' ? t('cards.rarityEpicShort') : `#${ci + 1}`}
              </button>
            )
          })}
        </div>
      )}

      {actions && <div onClick={(e) => e.stopPropagation()}>{actions(card)}</div>}
    </div>
  )
}
