import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeftRight, BookOpen, Camera, Check, ChevronLeft, ChevronRight, Gift, Recycle, ShoppingBag, Users, X } from 'lucide-react'
import { cardsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { cardName, isRecentlyTraded, tradableOfMember, typeKey } from '../lib/cardTrades'
import { clip } from '../lib/souvenirDesign'
import { useLoad } from '../hooks/useLoad'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import type { CardCollection, CardItem, CardsMe, CollectionMember, SouvenirDeckSummary } from '../types'
import PlayerCard from '../components/cards/PlayerCard'
import SouvenirAlbum from '../components/cards/SouvenirAlbum'
import BoosterOpening, { BoosterPack } from '../components/cards/BoosterOpening'
import TradeModal, { type TradeTarget } from '../components/cards/TradeModal'
import { MarketPanel, TradeSuggestions, TradesPanel } from '../components/cards/TradePanels'
import MonthlyContract from '../components/quests/MonthlyContract'

// A member's card collection: one stack per collected member (their best card
// on top, the count beside it), a completion counter, and a zoomed view to
// tilt the cards under the light. Readable by the whole crew — the showcase is
// what gets people talking between two LANs.

function Stack({
  member,
  onOpen,
  tradable = 0,
  fresh = false,
}: {
  member: CollectionMember
  onOpen: () => void
  /** Copies the owner could trade away (shown when trading is on). */
  tradable?: number
  /** A card of this stack came by a trade in the last two days. */
  fresh?: boolean
}) {
  const { t } = useTranslation()
  const top = member.cards[0]
  const depth = Math.min(member.count - 1, 2)
  return (
    <button type="button" onClick={onOpen} className="group text-left focus-visible:outline-none">
      <div className="relative">
        {(tradable > 0 || fresh) && (
          <div className="absolute -top-2 left-2 right-2 z-10 flex flex-wrap gap-1 pointer-events-none">
            {fresh && <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-accent text-accent-foreground">{t('cards.trade.new')}</span>}
            {tradable > 0 && (
              <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-background border border-accent text-accent">
                {t('cards.trade.tradableBadge', { count: tradable })}
              </span>
            )}
          </div>
        )}
        {/* Cards behind the top one, offset like a pile on a table. */}
        {Array.from({ length: depth }, (_, i) => (
          <div
            key={i}
            className="absolute inset-0 border border-border bg-card"
            style={{ transform: `translate(${(i + 1) * 5}px, ${(i + 1) * 5}px)` }}
            aria-hidden="true"
          />
        ))}
        <PlayerCard card={top} className="relative transition-transform duration-200 group-hover:-translate-y-1 group-focus-visible:-translate-y-1" />
      </div>
      <div className="flex items-baseline justify-between gap-2 mt-3 pr-2">
        <span className="font-bold text-sm text-foreground truncate">{member.username}</span>
        <span className="font-mono-label text-[10px] text-muted-foreground shrink-0">
          {member.epic_count > 0 && <span className="text-accent mr-2">{t('cards.epicCount', { count: member.epic_count })}</span>}
          ×{member.count}
        </span>
      </div>
    </button>
  )
}

// Switching cards in the zoomed view: the card slides out to one side as the
// next one comes in from the other, like a card dealt from a hand — even when
// both are the same member's identical card (each switch is its own turn).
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

function Zoom({
  slides,
  initialIndex = 0,
  onClose,
  actions,
}: {
  /** Full deck/album slides so arrows & swipe flip through the whole deck like a Panini album. */
  slides: ZoomSlide[]
  initialIndex?: number
  onClose: () => void
  /** Under the card: what can be done with it (trading, provenance, withdrawal). */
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
      // The arrows move the caret while typing a note or a reason.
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

      {/* Deck header: album/deck subtitle + current card title */}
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
        {/* touch-action: none so a finger tilts the card instead of scrolling;
            a horizontal swipe switches cards across the deck, like the arrows. */}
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

      {/* Deck navigation counter (with touch arrows on mobile) */}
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

      {/* Copy switcher when this card has duplicates or multiple rarities */}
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

/** "Put up for trade", with an optional note for the market. */
function ListForm({ onList }: { onList: (note: string) => Promise<void> }) {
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

/** Under a Souvenir card: ask the admins to withdraw it (anyone may — the
 *  person in the photo doesn't always hold the card). An admin decides; the
 *  request never goes to the activity feed. */
function WithdrawalRequest({ card }: { card: CardItem }) {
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

/** My unopened boosters, and the XP shop. Exported for its test. */
export function Boosters({
  me,
  onOpen,
  onBuy,
  buying,
  decks,
  deckId,
  onDeck,
  decksError,
  onRetryDecks,
  duplicates = 0,
  onRecycleAll,
  recycling = false,
  playersProgress,
  deckProgress,
}: {
  me: CardsMe
  onOpen: (from: number) => void
  onBuy: () => void
  buying: boolean
  /** Locked Souvenir decks: any of them can be bought, as well as Players. */
  decks: SouvenirDeckSummary[]
  /** The booster to buy: null = Players (latest LAN), else a Souvenir deck. */
  deckId: number | null
  onDeck: (deckId: number | null) => void
  decksError: string | null
  onRetryDecks: () => void
  /** Common duplicates that could be recycled (one copy of each type stays). */
  duplicates?: number
  onRecycleAll?: () => void
  recycling?: boolean
  /** Optional completion hints shown next to each booster choice in the shop. */
  playersProgress?: { collected: number; total: number }
  deckProgress?: Map<number, { collected: number; total: number }>
}) {
  const { t } = useTranslation()
  const { i18n } = useTranslation()
  const limitReached = me.purchases_left === 0
  const canBuy = me.xp_balance != null && me.xp_balance >= me.booster_price && !limitReached
  // Stored as naive UTC by the server.
  const nextPurchase = me.next_purchase_at
    ? new Date(me.next_purchase_at.endsWith('Z') ? me.next_purchase_at : `${me.next_purchase_at}Z`).toLocaleDateString(
        i18n.language, { weekday: 'long', day: 'numeric', month: 'long' },
      )
    : null
  return (
    <section className="mb-14 grid gap-px bg-border border border-border lg:grid-cols-[1fr_auto]">
      <div className="bg-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <p className="font-mono-label text-accent">
            {me.boosters.length > 0 ? t('cards.boostersTitle', { count: me.boosters.length }) : t('cards.boostersTitleEmpty')}
          </p>
          {me.boosters.length > 0 && (
            <button
              onClick={() => onOpen(0)}
              className="font-mono-label text-[11px] px-4 py-2 bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {t('cards.openAll', { count: me.boosters.length })}
            </button>
          )}
        </div>
        {me.boosters.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('cards.noBooster')}</p>
        ) : (
          <div className="flex flex-wrap gap-4">
            {me.boosters.map((b, i) => (
              <button
                key={b.id}
                onClick={() => onOpen(i)}
                className="w-24 sm:w-28 transition-transform hover:-translate-y-1 focus-visible:-translate-y-1 focus-visible:outline-none"
                aria-label={t('cards.opening.open')}
              >
                <BoosterPack booster={b} />
              </button>
            ))}
          </div>
        )}
        {me.daily && (
          // The daily booster (backend cards.daily_status): what earns it, or
          // that today's is in, or that there's nothing left to collect.
          <p className="mt-5 pt-4 border-t border-border flex items-start gap-2 text-xs text-muted-foreground">
            <Gift
              size={14}
              strokeWidth={1.5}
              aria-hidden
              className={`shrink-0 mt-px ${me.daily.status === 'earned' ? 'text-accent' : ''}`}
            />
            <span>
              <span className="font-mono-label text-[10px] text-accent mr-2">{t('cards.daily.label')}</span>
              {t(`cards.daily.${me.daily.status}`, { count: me.daily.size })}
            </span>
          </p>
        )}
        {me.recycle && duplicates > 0 && onRecycleAll && (
          // Recycling duplicates (backend cards.recycle): what one brings, how
          // many still pay this month, and "recycle them all" (confirmed).
          <div className="mt-4 pt-4 border-t border-border flex flex-wrap items-start justify-between gap-3">
            <p className="flex items-start gap-2 text-xs text-muted-foreground min-w-0 flex-1 basis-64">
              <Recycle size={14} strokeWidth={1.5} aria-hidden className="shrink-0 mt-px" />
              <span>
                <span className="font-mono-label text-[10px] text-accent mr-2">{t('cards.recycle.label')}</span>
                {me.xp_balance == null
                  ? t('cards.recycle.hintNoXp', { count: duplicates })
                  : me.recycle.paid_left > 0
                    ? t('cards.recycle.hint', { count: duplicates, xp: me.recycle.xp_per_card, left: me.recycle.paid_left })
                    : t('cards.recycle.hintSpent', { count: duplicates, max: me.recycle.per_month })}
              </span>
            </p>
            <button
              onClick={onRecycleAll}
              disabled={recycling}
              className="shrink-0 font-mono-label text-[11px] px-4 py-2 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
            >
              {t('cards.recycle.all', { count: duplicates })}
            </button>
          </div>
        )}
      </div>
      {me.xp_balance != null && (
        <div className="bg-card p-6 lg:w-80 flex flex-col justify-between gap-4">
          <div>
            <p className="font-mono-label text-accent flex items-center gap-1.5 mb-2">
              <ShoppingBag size={12} strokeWidth={1.5} /> {t('cards.shopTitle')}
            </p>
            <p className="text-2xl font-black tracking-tight tabular-nums text-foreground">
              {t('cards.balance', { balance: me.xp_balance })}
            </p>
            <p className="text-xs text-muted-foreground mt-1">{t('cards.shopHint')}</p>
            <p className={`font-mono-label text-[10px] mt-2 ${limitReached ? 'text-accent' : 'text-muted-foreground'}`}>
              {limitReached && nextPurchase
                ? t('cards.weeklyLimitReached', { date: nextPurchase })
                : t('cards.purchasesLeft', { count: me.purchases_left ?? me.purchases_per_week, max: me.purchases_per_week })}
            </p>
          </div>
          {decks.length > 0 && (
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t('cards.souvenir.whichBooster')}>
              <span className="font-mono-label text-[10px] text-muted-foreground">{t('cards.souvenir.whichBooster')}</span>
              <div className="flex flex-col gap-1 max-h-44 overflow-y-auto pr-0.5">
                <button
                  type="button"
                  role="radio"
                  aria-checked={deckId === null}
                  onClick={() => onDeck(null)}
                  className={`flex items-center justify-between gap-2 px-3 py-2 border text-left transition-colors ${
                    deckId === null
                      ? 'border-accent bg-accent/10 text-foreground'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground hover:border-foreground'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-mono-label text-[9px] text-accent block leading-none mb-1">
                      {t('cards.souvenir.kindPlayers')}
                    </span>
                    <span className="text-xs font-bold block truncate">{t('cards.souvenir.playersBooster')}</span>
                  </div>
                  {playersProgress && (
                    <span className="font-mono-label text-[10px] text-muted-foreground tabular-nums flex-shrink-0">
                      {playersProgress.collected}/{playersProgress.total}
                    </span>
                  )}
                </button>
                {decks.map((d) => {
                  const selected = deckId === d.id
                  const prog = deckProgress?.get(d.id)
                  const complete = prog && prog.total > 0 && prog.collected >= prog.total
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onDeck(d.id)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 border text-left transition-colors ${
                        selected
                          ? 'border-accent bg-accent/10 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground hover:border-foreground'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-mono-label text-[9px] text-muted-foreground block leading-none mb-1">
                          {t('cards.souvenir.kindSouvenir')}
                        </span>
                        <span className="text-xs font-bold block truncate">{d.event_title}</span>
                      </div>
                      {prog && (
                        <span className={`font-mono-label text-[10px] tabular-nums flex-shrink-0 flex items-center gap-1 ${complete ? 'text-green-400' : 'text-muted-foreground'}`}>
                          {complete && <Check size={10} />}
                          {prog.collected}/{prog.total}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {decksError && (
            <button onClick={onRetryDecks} className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground text-left underline">
              {t('cards.souvenir.decksFailed')}
            </button>
          )}
          <button
            onClick={onBuy}
            disabled={!canBuy || buying}
            className="font-mono-label text-[11px] px-4 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            {t('cards.buy', { price: me.booster_price })}
          </button>
        </div>
      )}
    </section>
  )
}

export default function CollectionPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const params = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const ownerId = params.userId ? Number(params.userId) : user?.id
  const isMine = ownerId === user?.id
  const [collection, setCollection] = useState<CardCollection | null>(null)
  const [me, setMe] = useState<CardsMe | null>(null)
  const [error, setError] = useState(false)
  const [zoomed, setZoomed] = useState<{ slides: ZoomSlide[]; initialIndex: number } | null>(null)
  const [opening, setOpening] = useState<CardsMe['boosters'] | null>(null)
  const [buying, setBuying] = useState(false)
  // Players (a stack per member) or Souvenirs (an album shelf + active album).
  const [view, setView] = useState<'players' | 'souvenirs'>(() =>
    location.hash === '#souvenirs' || searchParams.get('view') === 'souvenirs' || searchParams.has('album')
      ? 'souvenirs'
      : 'players',
  )
  // Active Souvenir album when browsing multiple LAN decks (synced with ?album=<id>).
  const albumParam = searchParams.get('album')
  const [selectedAlbumId, setSelectedAlbumId] = useState<number | null>(() =>
    albumParam && Number.isFinite(Number(albumParam)) ? Number(albumParam) : null,
  )
  // The shop's choice: null = a Players booster of the latest LAN.
  const [deckId, setDeckId] = useState<number | null>(null)
  const decks = useLoad<SouvenirDeckSummary[]>(() => (isMine ? cardsApi.decks() : Promise.resolve([])), [isMine])
  const autoOpened = useRef(false)
  const { cardsTradingEnabled } = useAppConfig()
  const trading = cardsTradingEnabled && !!user
  // My page only: the collection, the crew's market, my offers. The Hub's
  // "offers waiting" banner lands on /collection#trades.
  const [tab, setTab] = useState<'collection' | 'market' | 'trades'>(() =>
    location.hash === '#trades' ? 'trades' : location.hash === '#market' ? 'market' : 'collection',
  )
  // A push notification tapped while this page is already open changes only
  // the hash (usePushBackground navigates in place): follow it.
  useEffect(() => {
    if (location.hash === '#trades') setTab('trades')
    else if (location.hash === '#market') setTab('market')
    if (location.hash === '#souvenirs') setView('souvenirs')
  }, [location.hash])
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null)
  const typeInfo = useMemo(() => new Map((collection?.types ?? []).map((ti) => [typeKey(ti), ti])), [collection])
  // Recyclable = what could be traded, commons only: every copy but one,
  // never the signature (backend cards.recycle follows the same rule).
  const duplicates = useMemo(
    () => (collection?.types ?? []).filter((ti) => ti.rarity === 'common').reduce((n, ti) => n + ti.tradable, 0),
    [collection],
  )
  const [recycling, setRecycling] = useState(false)

  const loadCollection = useCallback(() => {
    if (!ownerId) return
    cardsApi.collection(ownerId).then(setCollection).catch(() => setError(true))
  }, [ownerId])

  useEffect(() => {
    setCollection(null)
    setError(false)
    loadCollection()
  }, [loadCollection])

  useEffect(() => {
    if (!isMine) {
      setMe(null)
      return
    }
    cardsApi.me().then(setMe).catch(() => setMe(null))
  }, [isMine])

  // The Hub banner lands on /collection#open: go straight to the opening.
  useEffect(() => {
    if (!me || autoOpened.current || location.hash !== '#open') return
    autoOpened.current = true
    if (me.boosters.length > 0) setOpening(me.boosters)
    navigate(location.pathname, { replace: true })
  }, [me, location.hash, location.pathname, navigate])

  const closeOpening = () => {
    setOpening(null)
    cardsApi.me().then(setMe).catch(() => {})
    loadCollection()
  }

  const buy = async () => {
    setBuying(true)
    try {
      setMe(await cardsApi.buy(deckId))
      push(t('cards.bought'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBuying(false)
    }
  }

  // The owner's own signature card carries their name; the API doesn't repeat it.
  const ownerName = collection?.members.find((m) => m.user_id === ownerId)?.username

  const refreshMe = () => cardsApi.me().then(setMe).catch(() => setMe(null))

  // faceId null: every common duplicate. The server keeps one copy of each.
  const recycle = async (faceId: number | null) => {
    setRecycling(true)
    try {
      const out = await cardsApi.recycle(faceId)
      setMe(out.me)
      push(out.xp > 0
        ? t('cards.recycle.done', { count: out.recycled, xp: out.xp })
        : t('cards.recycle.doneNoXp', { count: out.recycled }))
      loadCollection()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setRecycling(false)
    }
  }

  const recycleAll = async () => {
    if (await confirm(t('cards.recycle.confirmAll', { count: duplicates }))) void recycle(null)
  }

  const listCard = async (card: CardItem, note: string) => {
    try {
      await cardsApi.createListing({ face_id: card.face_id, rarity: card.rarity, note: note || null })
      push(t('cards.market.listedToast'))
      loadCollection()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // Under a zoomed card: where it came from, and what trading allows with it —
  // put my duplicate up in the market, or ask someone else for theirs; under a
  // Souvenir card, asking the admins to withdraw it.
  const zoomActions = (card: CardItem) => {
    const info = typeInfo.get(typeKey(card))
    const canTrade = trading && !!info && info.tradable > 0
    const canAsk = !!user && card.face.kind === 'souvenir' && !card.face.withdrawn
    const canRecycle = isMine && !!me?.recycle && card.rarity === 'common' && !!info && info.tradable > 0
    if (!card.acquired_from && !canTrade && !canAsk && !canRecycle) return null
    const recyclePays = me?.xp_balance != null && (me?.recycle?.paid_left ?? 0) > 0
    return (
      <div className="mt-6 flex flex-col items-center gap-3 text-center">
        {canAsk && <WithdrawalRequest key={card.face_id} card={card} />}
        {canRecycle && me?.recycle && (
          <button
            onClick={() => {
              setZoomed(null)
              void recycle(card.face_id)
            }}
            disabled={recycling}
            className="font-mono-label text-[11px] px-4 py-2 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-2 disabled:opacity-40"
          >
            <Recycle size={12} />
            {recyclePays ? t('cards.recycle.one', { xp: me.recycle.xp_per_card }) : t('cards.recycle.oneNoXp')}
          </button>
        )}
        {card.acquired_from && (
          <p className="font-mono-label text-[10px] text-muted-foreground">{t('cards.trade.gotFrom', { name: card.acquired_from })}</p>
        )}
        {canTrade && info && (
          <>
            <p className="font-mono-label text-[10px] text-accent">{t('cards.trade.tradableBadge', { count: info.tradable })}</p>
            {isMine ? (
              info.listed ? (
                <p className="font-mono-label text-[10px] text-muted-foreground">{t('cards.market.listed')}</p>
              ) : (
                <ListForm onList={(note) => listCard(card, note)} />
              )
            ) : (
              card.face.user_id !== user?.id && ownerId && (
                <button
                  onClick={() => {
                    setZoomed(null)
                    setTradeTarget({ recipient: { id: ownerId, username: ownerName ?? '' }, take: [info.card_ids[0]] })
                  }}
                  className="font-mono-label text-[11px] px-4 py-2 bg-accent text-accent-foreground hover:bg-accent/90 flex items-center gap-2"
                >
                  <ArrowLeftRight size={12} /> {t('cards.trade.propose')}
                </button>
              )
            )}
          </>
        )}
      </div>
    )
  }

  const tabs = [
    { key: 'collection' as const, label: t('cards.tabs.collection') },
    { key: 'market' as const, label: t('cards.tabs.market') },
    { key: 'trades' as const, label: t('cards.tabs.trades'), count: me?.trades_pending ?? 0 },
  ]
  const showTabs = isMine && trading
  const current = showTabs ? tab : 'collection'

  return (
    <main className="max-w-6xl 2xl:max-w-[1440px] 3xl:max-w-[1600px] mx-auto px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-6 mb-12">
        <div>
          <div className="font-mono-label text-accent mb-3">{t('cards.tagline')}</div>
          <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
            {isMine ? t('cards.myCollection') : t('cards.collectionOf', { name: ownerName ?? '…' })}
          </h1>
        </div>
        {collection && (
          <div className="flex gap-px bg-border border border-border">
            {[
              { label: t('cards.statMembers'), value: `${collection.collected} / ${collection.crew_size}` },
              { label: t('cards.statCards'), value: String(collection.total_cards) },
              { label: t('cards.statEpic'), value: String(collection.epic_cards), accent: collection.epic_cards > 0 },
            ].map((s) => (
              <div key={s.label} className="bg-card px-5 py-3">
                <p className="font-mono-label text-muted-foreground text-[10px]">{s.label}</p>
                <p className={`text-2xl font-black tracking-tight tabular-nums ${s.accent ? 'text-accent' : 'text-foreground'}`}>{s.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {showTabs && (
        // Three equal columns, labels wrapping if they must: on a phone a
        // scrolling tab bar hid the third tab's pending count. The mono-label
        // look is spelled out in utilities (font-mono-label's size and
        // spacing win over any utility) so it can tighten below `sm`, where
        // "COLLECTION" would not fit a third of a 320px screen.
        <div className="grid grid-cols-3 gap-px bg-border border border-border mb-10" role="tablist">
          {tabs.map((tb) => (
            <button
              key={tb.key}
              role="tab"
              aria-selected={current === tb.key}
              onClick={() => setTab(tb.key)}
              className={`min-w-0 font-mono uppercase text-[11px] tracking-wide sm:text-xs sm:tracking-wider leading-tight px-1.5 sm:px-4 py-3 transition-colors ${
                current === tb.key ? 'bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {tb.label}
              {!!tb.count && <span className={current === tb.key ? '' : 'text-accent'}> ({tb.count})</span>}
            </button>
          ))}
        </div>
      )}

      {current === 'market' && user && (
        <>
          <TradeSuggestions onPropose={setTradeTarget} />
          <MarketPanel viewerId={user.id} onPropose={setTradeTarget} />
        </>
      )}

      {current === 'trades' && user && (
        <TradesPanel viewerId={user.id} onChanged={() => { loadCollection(); refreshMe() }} />
      )}

      {current === 'collection' && (
        <>
          {isMine && <MonthlyContract shopLink={false} className="mb-6" />}

          {isMine && me && (
            <Boosters
              me={me}
              onOpen={(from) => setOpening(me.boosters.slice(from))}
              onBuy={buy}
              buying={buying}
              decks={decks.data ?? []}
              deckId={deckId}
              onDeck={setDeckId}
              decksError={decks.error}
              onRetryDecks={decks.retry}
              duplicates={duplicates}
              onRecycleAll={recycleAll}
              recycling={recycling}
              playersProgress={collection ? { collected: collection.collected, total: collection.crew_size } : undefined}
              deckProgress={
                collection?.decks
                  ? new Map(collection.decks.map((a) => [a.deck_id, { collected: a.collected, total: a.size }]))
                  : undefined
              }
            />
          )}

          {showTabs && <TradeSuggestions onPropose={setTradeTarget} />}

          {collection && (collection.decks?.length ?? 0) > 0 && (() => {
            const albums = collection.decks ?? []
            const souvenirCollected = albums.reduce((sum, a) => sum + a.collected, 0)
            const souvenirTotal = albums.reduce((sum, a) => sum + a.size, 0)
            const playersPct = collection.crew_size ? Math.round((collection.collected / collection.crew_size) * 100) : 0
            const souvenirsPct = souvenirTotal ? Math.round((souvenirCollected / souvenirTotal) * 100) : 0
            const switchView = (next: 'players' | 'souvenirs') => {
              setView(next)
              const nextParams = new URLSearchParams(searchParams)
              if (next === 'souvenirs') {
                nextParams.set('view', 'souvenirs')
              } else {
                nextParams.delete('view')
                nextParams.delete('album')
              }
              setSearchParams(nextParams, { replace: true })
            }
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-border border border-border mb-10" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'players'}
                  onClick={() => switchView('players')}
                  className={`p-4 sm:p-5 text-left transition-colors flex items-center justify-between gap-4 ${
                    view === 'players'
                      ? 'bg-accent/10 text-foreground border-l-2 border-l-accent'
                      : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Users
                      size={18}
                      strokeWidth={1.6}
                      className={`mt-0.5 flex-shrink-0 ${view === 'players' ? 'text-accent' : 'text-muted-foreground'}`}
                    />
                    <div className="min-w-0">
                      <p className="font-black text-sm sm:text-base tracking-tight leading-tight">
                        {t('cards.souvenir.viewPlayers')}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {t('cards.souvenir.viewPlayersDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="font-mono-label text-[10px] tabular-nums">
                      {collection.collected}/{collection.crew_size}
                    </p>
                    <div className="mt-1 h-1 w-16 bg-border">
                      <div className="h-full bg-accent" style={{ width: `${playersPct}%` }} />
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'souvenirs'}
                  onClick={() => switchView('souvenirs')}
                  className={`p-4 sm:p-5 text-left transition-colors flex items-center justify-between gap-4 ${
                    view === 'souvenirs'
                      ? 'bg-accent/10 text-foreground border-l-2 border-l-accent'
                      : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Camera
                      size={18}
                      strokeWidth={1.6}
                      className={`mt-0.5 flex-shrink-0 ${view === 'souvenirs' ? 'text-accent' : 'text-muted-foreground'}`}
                    />
                    <div className="min-w-0">
                      <p className="font-black text-sm sm:text-base tracking-tight leading-tight">
                        {t('cards.souvenir.viewSouvenirs', { count: albums.length })}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {t('cards.souvenir.viewSouvenirsDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="font-mono-label text-[10px] tabular-nums">
                      {souvenirCollected}/{souvenirTotal}
                    </p>
                    <div className="mt-1 h-1 w-16 bg-border">
                      <div className="h-full bg-accent" style={{ width: `${souvenirsPct}%` }} />
                    </div>
                  </div>
                </button>
              </div>
            )
          })()}

          {error ? (
            <p className="font-mono-label text-muted-foreground">{t('cards.loadFailed')}</p>
          ) : !collection ? (
            <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
          ) : view === 'souvenirs' && (collection.decks?.length ?? 0) > 0 ? (() => {
            const albums = collection.decks ?? []
            const activeAlbum = albums.find((a) => a.deck_id === selectedAlbumId) ?? albums[0]
            const selectAlbum = (id: number) => {
              setSelectedAlbumId(id)
              const nextParams = new URLSearchParams(searchParams)
              nextParams.set('view', 'souvenirs')
              nextParams.set('album', String(id))
              setSearchParams(nextParams, { replace: true })
            }
            const openSouvenirDeck = (startSlotNumber?: number | null) => {
              const collectedSlots = activeAlbum.slots.filter((s) => s.cards.length > 0)
              if (collectedSlots.length === 0) return
              const albumTitle =
                activeAlbum.year && !activeAlbum.event_title.includes(String(activeAlbum.year))
                  ? `${activeAlbum.event_title} · ${activeAlbum.year}`
                  : activeAlbum.event_title
              const slides: ZoomSlide[] = collectedSlots.map((s) => {
                const num = s.number == null ? '··' : String(s.number).padStart(2, '0')
                const name = cardName(s.cards[0])
                return {
                  cards: s.cards,
                  title: name ? `#${num} · ${name}` : `#${num}`,
                  subtitle: albumTitle,
                }
              })
              const startIdx = startSlotNumber != null
                ? Math.max(0, collectedSlots.findIndex((s) => s.number === startSlotNumber))
                : 0
              setZoomed({ slides, initialIndex: startIdx })
            }

            return (
              <div>
                {/* Multi-LAN Souvenir album shelf — scales cleanly as LANs accumulate */}
                {albums.length > 1 && (
                  <div className="mb-8">
                    <p className="font-mono-label text-[10px] text-muted-foreground mb-3">
                      {t('cards.souvenir.chooseAlbum', { count: albums.length })}
                    </p>
                    <div
                      className="flex gap-3 overflow-x-auto pb-2 snap-x"
                      role="tablist"
                      aria-label={t('cards.souvenir.chooseAlbum', { count: albums.length })}
                    >
                      {albums.map((album, idx) => {
                        const isSelected = album.deck_id === activeAlbum.deck_id
                        const pct = album.size ? Math.round((album.collected / album.size) * 100) : 0
                        const isComplete = album.size > 0 && album.collected >= album.size
                        return (
                          <button
                            key={album.deck_id}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            onClick={() => selectAlbum(album.deck_id)}
                            className={`snap-start flex-shrink-0 w-56 sm:w-64 p-4 border text-left transition-colors ${
                              isSelected
                                ? 'border-accent bg-accent/10 text-foreground'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span className="font-mono-label text-[9px] text-muted-foreground">
                                {album.year ?? t('cards.souvenir.albumTag')}
                              </span>
                              {isComplete ? (
                                <span className="font-mono-label text-[9px] text-green-400 flex items-center gap-1">
                                  <Check size={9} /> {t('cards.souvenir.completeBadge')}
                                </span>
                              ) : idx === 0 ? (
                                <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-accent text-accent-foreground">
                                  {t('cards.souvenir.latestBadge')}
                                </span>
                              ) : null}
                            </div>
                            <p className="font-bold text-sm text-foreground truncate mb-2.5">{album.event_title}</p>
                            <div className="flex items-center justify-between gap-2 font-mono-label text-[10px] tabular-nums mb-1">
                              <span>{album.collected}/{album.size}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-1 w-full bg-border">
                              <div
                                className={`h-full ${isComplete ? 'bg-green-500' : 'bg-accent'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <SouvenirAlbum
                  key={activeAlbum.deck_id}
                  album={activeAlbum}
                  onOpen={(slot) => openSouvenirDeck(slot.number)}
                  onBrowse={() => openSouvenirDeck()}
                  tradable={trading ? (slot) => tradableOfMember(collection, slot.cards) : undefined}
                />
              </div>
            )
          })() : collection.members.length === 0 ? (
            <div className="border border-border p-12 text-center">
              <p className="font-mono-label text-muted-foreground">{isMine ? t('cards.emptyMine') : t('cards.emptyOther')}</p>
            </div>
          ) : (() => {
            const playerSlides: ZoomSlide[] = collection.members.map((m) => ({
              cards: m.cards,
              title: m.username,
              subtitle: t('cards.souvenir.viewPlayers'),
            }))
            return (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                  <div>
                    <p className="font-mono-label text-accent text-[10px]">{t('cards.souvenir.viewPlayers')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{t('cards.souvenir.viewPlayersDesc')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setZoomed({ slides: playerSlides, initialIndex: 0 })}
                    className="inline-flex items-center gap-2 font-mono-label text-[11px] px-3.5 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors"
                  >
                    <BookOpen size={13} strokeWidth={1.5} />
                    {t('cards.browseDeck')}
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-x-6 gap-y-10">
                  {collection.members.map((m, idx) => (
                    <Stack
                      key={m.user_id}
                      member={m}
                      onOpen={() => setZoomed({ slides: playerSlides, initialIndex: idx })}
                      tradable={trading ? tradableOfMember(collection, m.cards) : 0}
                      fresh={isMine && m.cards.some((c) => isRecentlyTraded(c))}
                    />
                  ))}
                </div>
              </div>
            )
          })()}
        </>
      )}

      {zoomed && (
        <Zoom
          slides={zoomed.slides}
          initialIndex={zoomed.initialIndex}
          onClose={() => setZoomed(null)}
          actions={zoomActions}
        />
      )}
      {tradeTarget && user && (
        <TradeModal
          viewerId={user.id}
          target={tradeTarget}
          onClose={() => setTradeTarget(null)}
          onSent={() => setTradeTarget(null)}
        />
      )}
      {opening && opening.length > 0 && (
        <BoosterOpening
          boosters={opening}
          onClose={closeOpening}
          onOpened={loadCollection}
          onShowCollection={() => {
            closeOpening()
            window.scrollTo({ top: 0 })
          }}
        />
      )}
    </main>
  )
}
