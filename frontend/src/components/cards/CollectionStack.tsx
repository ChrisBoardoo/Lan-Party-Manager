import { useTranslation } from 'react-i18next'
import type { CollectionMember } from '../../types'
import PlayerCard from './PlayerCard'

export default function CollectionStack({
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
