import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Trophy } from 'lucide-react'
import type { TrophyBrief, UserTrophy } from '../../types'
import { formatDate } from '../../lib/formatDate'
import TrophyIcon from './TrophyIcon'

// Where the trophy line under a member's name scrolls to.
const SHOWCASE_ID = 'trophy-showcase'

interface LanGroup {
  eventId: number
  title: string
  startDate: string
  trophies: UserTrophy[]
}

// The API sends the trophies newest LAN first; a Map keeps that order even when
// two LANs start the same day (their trophies would otherwise interleave).
function byLan(trophies: UserTrophy[]): LanGroup[] {
  const groups = new Map<number, LanGroup>()
  for (const tr of trophies) {
    const group = groups.get(tr.event_id)
    if (group) group.trophies.push(tr)
    else groups.set(tr.event_id, { eventId: tr.event_id, title: tr.event_title, startDate: tr.event_start_date, trophies: [tr] })
  }
  return [...groups.values()]
}

// Trophies won at more than one LAN, most wins first: "Golden Mouse ×3".
function repeated(trophies: UserTrophy[]): { trophy: TrophyBrief; count: number }[] {
  const counts = new Map<number, { trophy: TrophyBrief; count: number }>()
  for (const tr of trophies) {
    const seen = counts.get(tr.trophy.id)
    if (seen) seen.count++
    else counts.set(tr.trophy.id, { trophy: tr.trophy, count: 1 })
  }
  return [...counts.values()].filter((c) => c.count > 1).sort((a, b) => b.count - a.count)
}

// A member's showcase: every trophy they've been awarded, LAN by LAN, newest
// first — the event puts each trophy back in its story. Permanent by design: a
// revealed trophy can't be removed without undoing its reveal first.
// `columns={1}` where the showcase sits in a narrow card (the Profile page).
export default function TrophyCase({ trophies, columns = 2 }: { trophies: UserTrophy[]; columns?: 1 | 2 }) {
  const { t } = useTranslation()
  const repeats = repeated(trophies)
  return (
    <div id={SHOWCASE_ID} className="scroll-mt-24">
      <p className="font-mono-label text-accent mb-4">
        {t('trophies.showcaseTitle')} · {trophies.length}
      </p>

      {repeats.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-5">
          {repeats.map(({ trophy, count }) => (
            <span
              key={trophy.id}
              className="inline-flex items-center gap-1.5 border border-accent/40 bg-accent/5 px-2 py-1 text-xs font-semibold text-foreground"
            >
              <TrophyIcon trophy={trophy} className="w-5 h-5 text-base" />
              {trophy.name}
              <span className="font-mono-label text-accent">×{count}</span>
            </span>
          ))}
        </div>
      )}

      <ol className="border-l border-border ml-1 space-y-6">
        {byLan(trophies).map((group) => (
          <li key={group.eventId} className="relative pl-5">
            <span aria-hidden="true" className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 bg-accent" />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 mb-3">
              <Link
                to={`/events/${group.eventId}`}
                className="min-w-0 break-words font-black text-foreground hover:text-accent transition-colors"
              >
                {group.title}
              </Link>
              <span className="font-mono-label text-muted-foreground text-[10px]">{formatDate(group.startDate)}</span>
            </div>
            <div className={`grid grid-cols-1 gap-3 ${columns === 2 ? 'sm:grid-cols-2' : ''}`}>
              {group.trophies.map((tr) => (
                <div key={tr.edition_id} className="border border-border bg-card p-4 flex items-start gap-3">
                  <TrophyIcon trophy={tr.trophy} className="w-14 h-14 text-5xl" />
                  <div className="min-w-0">
                    <p className="font-black text-foreground leading-tight break-words">{tr.trophy.name}</p>
                    {tr.citation && (
                      <p className="text-xs text-muted-foreground italic mt-1 break-words">« {tr.citation} »</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Under a member's name: how many trophies, the last three won, and a way
 *  down to the showcase. Nothing while they have none. */
export function TrophyCountLine({ trophies }: { trophies: UserTrophy[] }) {
  const { t } = useTranslation()
  if (trophies.length === 0) return null
  return (
    <button
      type="button"
      onClick={() => document.getElementById(SHOWCASE_ID)?.scrollIntoView({ behavior: 'smooth' })}
      className="inline-flex items-center gap-2 font-mono-label text-accent hover:text-foreground transition-colors"
    >
      <Trophy size={14} strokeWidth={1.5} />
      {t('trophies.showcaseCount', { count: trophies.length })}
      <span className="flex items-center gap-1">
        {trophies.slice(0, 3).map((tr) => (
          <TrophyIcon key={tr.edition_id} trophy={tr.trophy} className="w-6 h-6 text-lg" />
        ))}
      </span>
    </button>
  )
}

/** One's own showcase while it's empty: a line from `trophies.encouragements`,
 *  drawn again at each visit. The draw is kept as a fraction, so switching
 *  between EN and FR (lists of different lengths) can't land outside the list. */
export function TrophyEncouragement() {
  const { t } = useTranslation()
  const [draw] = useState(() => Math.random())
  const lines = t('trophies.encouragements', { returnObjects: true }) as unknown
  const list = Array.isArray(lines) ? (lines as string[]) : []
  if (list.length === 0) return null
  return (
    <div id={SHOWCASE_ID}>
      <p className="font-mono-label text-accent mb-3">{t('trophies.showcaseTitle')}</p>
      <div className="border border-dashed border-border p-4 flex items-center gap-3">
        <Trophy size={28} strokeWidth={1.25} className="text-muted-foreground shrink-0" />
        <p className="text-sm text-muted-foreground">{list[Math.floor(draw * list.length)]}</p>
      </div>
    </div>
  )
}
