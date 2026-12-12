import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import type { AlbumSlot, CardAlbum } from '../../types'
import SouvenirCard from './SouvenirCard'

// One Souvenir deck in a member's collection, like a sticker album: every
// number of the deck in order, the cards held face up (×2 for duplicates, a
// mark for an Epic), the others an empty numbered slot — never a hint of what
// they show. Filterable by status and browsable like a Panini album.

const pad = (n: number | null) => (n == null ? '··' : String(n).padStart(2, '0'))

type AlbumFilter = 'all' | 'owned' | 'missing' | 'duplicates'

export default function SouvenirAlbum({
  album,
  onOpen,
  onBrowse,
  tradable,
}: {
  album: CardAlbum
  onOpen: (slot: AlbumSlot) => void
  /** Opens the Panini-style viewer starting at the first collected card. */
  onBrowse?: () => void
  /** Copies of a slot's cards the owner could trade away (when trading is on). */
  tradable?: (slot: AlbumSlot) => number
}) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<AlbumFilter>('all')
  const pct = album.size ? Math.round((album.collected / album.size) * 100) : 0
  // "C'est La LAN 2026 #2" already says the year: don't print it twice.
  const title =
    album.year && !album.event_title.includes(String(album.year)) ? `${album.event_title} · ${album.year}` : album.event_title

  const counts = useMemo(() => {
    let owned = 0
    let missing = 0
    let duplicates = 0
    for (const slot of album.slots) {
      if (slot.cards.length > 0) {
        owned += 1
        if (slot.count > 1) duplicates += 1
      } else {
        missing += 1
      }
    }
    return { all: album.slots.length, owned, missing, duplicates }
  }, [album.slots])

  const visibleSlots = useMemo(() => {
    if (filter === 'all') return album.slots
    if (filter === 'owned') return album.slots.filter((s) => s.cards.length > 0)
    if (filter === 'missing') return album.slots.filter((s) => s.cards.length === 0)
    return album.slots.filter((s) => s.count > 1)
  }, [album.slots, filter])

  const filterButtons: { key: AlbumFilter; label: string; count: number }[] = [
    { key: 'all', label: t('cards.souvenir.filterAll'), count: counts.all },
    { key: 'owned', label: t('cards.souvenir.filterOwned'), count: counts.owned },
    { key: 'missing', label: t('cards.souvenir.filterMissing'), count: counts.missing },
    ...(counts.duplicates > 0
      ? [{ key: 'duplicates' as const, label: t('cards.souvenir.filterDuplicates'), count: counts.duplicates }]
      : []),
  ]

  return (
    <section className="mb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 mb-6 border-b border-border">
        <div className="min-w-0">
          <p className="font-mono-label text-accent mb-1">{t('cards.souvenir.albumTag')}</p>
          <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground break-words">{title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {onBrowse && counts.owned > 0 && (
            <button
              type="button"
              onClick={onBrowse}
              className="inline-flex items-center gap-2 font-mono-label text-[11px] px-3.5 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors"
            >
              <BookOpen size={13} strokeWidth={1.5} />
              {t('cards.browseDeck')}
            </button>
          )}
          <div className="text-right">
            <p className="font-mono-label text-[10px] text-muted-foreground tabular-nums">
              {t('cards.souvenir.albumProgress', { collected: album.collected, size: album.size })} · {pct}%
            </p>
            <div className="mt-1.5 h-1.5 w-28 sm:w-36 bg-border">
              <div
                className={`h-full transition-all ${pct === 100 ? 'bg-green-500' : 'bg-accent'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Quick filters */}
      <div className="flex flex-wrap items-center gap-1.5 mb-6" role="group" aria-label={t('cards.souvenir.filterLabel')}>
        {filterButtons.map((fb) => {
          const active = filter === fb.key
          return (
            <button
              key={fb.key}
              type="button"
              onClick={() => setFilter(fb.key)}
              aria-pressed={active}
              className={`font-mono-label text-[10px] px-3 py-1.5 border transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground'
              }`}
            >
              {fb.label} ({fb.count})
            </button>
          )
        })}
      </div>

      {visibleSlots.length === 0 ? (
        <div className="border border-border p-10 text-center">
          <p className="font-mono-label text-muted-foreground">{t('cards.souvenir.filterEmpty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 2xl:grid-cols-8 gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-7">
          {visibleSlots.map((slot, i) => {
            const top = slot.cards[0]
            if (!top) return <EmptySlot key={slot.number ?? `m-${i}`} slot={slot} />
            const spare = tradable?.(slot) ?? 0
            return (
              <button
                key={slot.number ?? `o-${i}`}
                type="button"
                onClick={() => onOpen(slot)}
                className="group text-left focus-visible:outline-none"
              >
                <div className="relative">
                  {spare > 0 && (
                    <span className="absolute -top-2 left-2 z-10 font-mono-label text-[9px] px-1.5 py-0.5 bg-background border border-accent text-accent pointer-events-none">
                      {t('cards.trade.tradableBadge', { count: spare })}
                    </span>
                  )}
                  <SouvenirCard card={top} className="transition-transform duration-200 group-hover:-translate-y-1 group-focus-visible:-translate-y-1" />
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-2 pr-1 font-mono-label text-[10px] text-muted-foreground">
                  <span>#{pad(slot.number)}</span>
                  <span>
                    {slot.epic_count > 0 && <span className="text-accent mr-2">{t('cards.epicCount', { count: slot.epic_count })}</span>}
                    ×{slot.count}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** A number the member doesn't hold: the number, and nothing of the card. */
function EmptySlot({ slot }: { slot: AlbumSlot }) {
  const { t } = useTranslation()
  return (
    <div>
      <div
        role="img"
        aria-label={t(slot.withdrawn ? 'cards.souvenir.slotWithdrawn' : 'cards.souvenir.slotMissing', { n: slot.number })}
        className="aspect-[63/88] rounded-md border border-dashed border-border bg-card/40 flex flex-col items-center justify-center gap-2 text-muted-foreground/50"
      >
        <span className="font-black text-3xl sm:text-4xl tracking-tight tabular-nums">{pad(slot.number)}</span>
        {slot.withdrawn && <span className="font-mono-label text-[9px]">{t('cards.souvenir.withdrawn')}</span>}
      </div>
      <div className="mt-2 font-mono-label text-[10px] text-muted-foreground/50">#{pad(slot.number)}</div>
    </div>
  )
}
