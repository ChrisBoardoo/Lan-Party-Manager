import { useEffect, useState } from 'react'
import { Crown, Flame, Skull, Swords } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usersApi } from '../../lib/api'
import type { RivalrySummary } from '../../types'

interface H2HRivalryCardProps {
  opponentId: number
  opponentUsername: string
}

/**
 * Head-to-Head rivalry summary between the logged-in viewer and the viewed
 * player across Tournaments, Async Chess Duels, and Tracked Matches (1.9.0-rc3).
 */
export default function H2HRivalryCard({ opponentId, opponentUsername }: H2HRivalryCardProps) {
  const { t } = useTranslation()
  const [data, setData] = useState<RivalrySummary | null>(null)

  useEffect(() => {
    let cancelled = false
    usersApi
      .getRivalry(opponentId)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch(() => {
        if (!cancelled) setData(null)
      })
    return () => {
      cancelled = true
    }
  }, [opponentId])

  if (!data || data.played === 0) return null

  const winPct = Math.round((data.wins / data.played) * 100)
  const lossPct = Math.round((data.losses / data.played) * 100)
  const drawPct = Math.max(0, 100 - winPct - lossPct)

  const badge =
    data.label === 'nemesis'
      ? {
          icon: <Skull size={12} strokeWidth={2} aria-hidden="true" />,
          text: t('rivalries.badgeNemesis'),
          cls: 'border-red-500/60 bg-red-500/15 text-red-400',
        }
      : data.label === 'punching_bag'
        ? {
            icon: <Crown size={12} strokeWidth={2} aria-hidden="true" />,
            text: t('rivalries.badgePunchingBag'),
            cls: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-400',
          }
        : data.label === 'even'
          ? {
              icon: <Flame size={12} strokeWidth={2} aria-hidden="true" />,
              text: t('rivalries.badgeEven'),
              cls: 'border-amber-500/60 bg-amber-500/15 text-amber-300',
            }
          : null

  return (
    <div className="border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Swords size={15} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
          <p className="font-mono-label text-accent text-xs">
            {t('rivalries.h2hTitle', { username: opponentUsername })}
          </p>
        </div>
        {badge && (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 border font-mono-label text-[10px] ${badge.cls}`}>
            {badge.icon}
            {badge.text}
          </span>
        )}
      </div>

      <div className="flex items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-3 font-mono tabular-nums">
          <span className="text-2xl font-black text-emerald-400">{data.wins}V</span>
          <span className="text-muted-foreground text-sm">·</span>
          <span className="text-2xl font-black text-red-400">{data.losses}D</span>
          {data.draws > 0 && (
            <>
              <span className="text-muted-foreground text-sm">·</span>
              <span className="text-lg font-bold text-muted-foreground">{data.draws}N</span>
            </>
          )}
        </div>
        {data.win_rate !== null && (
          <span className="font-mono-label text-xs text-muted-foreground tabular-nums">
            {t('rivalries.winRateLabel', { pct: Math.round(data.win_rate), played: data.played })}
          </span>
        )}
      </div>

      {/* Segmented W / D / L bar */}
      <div className="h-2 w-full bg-muted flex overflow-hidden border border-border">
        {winPct > 0 && <div className="bg-emerald-500 h-full transition-all" style={{ width: `${winPct}%` }} />}
        {drawPct > 0 && <div className="bg-zinc-500 h-full transition-all" style={{ width: `${drawPct}%` }} />}
        {lossPct > 0 && <div className="bg-red-500 h-full transition-all" style={{ width: `${lossPct}%` }} />}
      </div>

      {data.by_source.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
          {data.by_source.map((line) => (
            <div key={line.source} className="border border-border/80 bg-background/50 px-3 py-2 flex items-center justify-between gap-2">
              <span className="font-mono-label text-[10px] text-muted-foreground">
                {t(`rivalries.source.${line.source}`)}
              </span>
              <span className="font-mono text-xs tabular-nums font-bold text-foreground">
                <span className="text-emerald-400">{line.wins}</span>
                <span className="text-muted-foreground mx-0.5">-</span>
                <span className="text-red-400">{line.losses}</span>
                {line.draws > 0 && <span className="text-muted-foreground"> ({line.draws})</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
