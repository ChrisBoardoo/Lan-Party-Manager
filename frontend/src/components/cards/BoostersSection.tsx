import { useTranslation } from 'react-i18next'
import { Check, Gift, Recycle, ShoppingBag } from 'lucide-react'
import type { CardsMe, SouvenirDeckSummary } from '../../types'
import { BoosterPack } from './BoosterOpening'

/** My unopened boosters, and the XP shop. */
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
  decks: SouvenirDeckSummary[]
  deckId: number | null
  onDeck: (deckId: number | null) => void
  decksError: string | null
  onRetryDecks: () => void
  duplicates?: number
  onRecycleAll?: () => void
  recycling?: boolean
  playersProgress?: { collected: number; total: number }
  deckProgress?: Map<number, { collected: number; total: number }>
}) {
  const { t, i18n } = useTranslation()
  const limitReached = me.purchases_left === 0
  const canBuy = me.xp_balance != null && me.xp_balance >= me.booster_price && !limitReached
  const nextPurchaseDate = me.next_purchase_at
    ? new Date(me.next_purchase_at.endsWith('Z') ? me.next_purchase_at : `${me.next_purchase_at}Z`)
    : null
  const nextPurchaseIsToday = nextPurchaseDate != null && nextPurchaseDate.toDateString() === new Date().toDateString()
  const nextPurchaseDay = nextPurchaseDate?.toLocaleDateString(
    i18n.language, { weekday: 'long', day: 'numeric', month: 'long' },
  ) ?? null
  const nextPurchaseTime = nextPurchaseDate?.toLocaleTimeString(
    i18n.language, { hour: '2-digit', minute: '2-digit' },
  ) ?? null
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
              {limitReached && nextPurchaseTime
                ? (nextPurchaseIsToday
                    ? t('cards.weeklyLimitReachedToday', { time: nextPurchaseTime })
                    : t('cards.weeklyLimitReached', { date: nextPurchaseDay, time: nextPurchaseTime }))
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
