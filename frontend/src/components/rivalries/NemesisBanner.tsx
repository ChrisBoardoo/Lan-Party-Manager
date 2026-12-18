import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Crown, Skull, Swords } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { tournamentsApi } from '../../lib/api'
import type { MyRivalriesOut } from '../../types'

/**
 * Highlights the logged-in member's Nemesis (worst H2H >= 2 games) and
 * Souffre-douleur (best H2H >= 2 games) inside the Arena Hall of Fame tab (1.9.0-rc3).
 */
export default function NemesisBanner() {
  const { t } = useTranslation()
  const [data, setData] = useState<MyRivalriesOut | null>(null)

  useEffect(() => {
    let cancelled = false
    tournamentsApi
      .myRivalries()
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch(() => {
        if (!cancelled) setData(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!data || (!data.nemesis && !data.punching_bag)) return null

  return (
    <section aria-label={t('rivalries.bannerTitle')} className="mb-8 space-y-3">
      <div className="flex items-center gap-2">
        <Swords size={14} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
        <p className="font-mono-label text-accent text-xs">{t('rivalries.bannerTitle')}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {data.nemesis && (
          <Link
            to={`/players/${data.nemesis.opponent_id}`}
            className="border border-red-500/40 bg-red-500/[0.04] hover:border-red-500 p-4 flex items-center justify-between gap-4 transition-colors"
          >
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 font-mono-label text-[10px] text-red-400">
                <Skull size={12} strokeWidth={2} aria-hidden="true" />
                {t('rivalries.yourNemesis')}
              </span>
              <p className="text-lg font-black tracking-tight text-foreground truncate mt-0.5">
                {data.nemesis.opponent_username}
              </p>
              <p className="font-mono text-xs text-muted-foreground tabular-nums mt-0.5">
                {t('rivalries.recordLine', {
                  wins: data.nemesis.wins,
                  losses: data.nemesis.losses,
                  played: data.nemesis.played,
                })}
              </p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="font-mono text-xl font-black text-red-400 tabular-nums">
                {data.nemesis.win_rate !== null ? `${Math.round(data.nemesis.win_rate)}%` : '—'}
              </p>
              <p className="font-mono-label text-[9px] text-muted-foreground">{t('rivalries.winRateShort')}</p>
            </div>
          </Link>
        )}

        {data.punching_bag && (
          <Link
            to={`/players/${data.punching_bag.opponent_id}`}
            className="border border-emerald-500/40 bg-emerald-500/[0.04] hover:border-emerald-500 p-4 flex items-center justify-between gap-4 transition-colors"
          >
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 font-mono-label text-[10px] text-emerald-400">
                <Crown size={12} strokeWidth={2} aria-hidden="true" />
                {t('rivalries.yourPunchingBag')}
              </span>
              <p className="text-lg font-black tracking-tight text-foreground truncate mt-0.5">
                {data.punching_bag.opponent_username}
              </p>
              <p className="font-mono text-xs text-muted-foreground tabular-nums mt-0.5">
                {t('rivalries.recordLine', {
                  wins: data.punching_bag.wins,
                  losses: data.punching_bag.losses,
                  played: data.punching_bag.played,
                })}
              </p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="font-mono text-xl font-black text-emerald-400 tabular-nums">
                {data.punching_bag.win_rate !== null ? `${Math.round(data.punching_bag.win_rate)}%` : '—'}
              </p>
              <p className="font-mono-label text-[9px] text-muted-foreground">{t('rivalries.winRateShort')}</p>
            </div>
          </Link>
        )}
      </div>
    </section>
  )
}
