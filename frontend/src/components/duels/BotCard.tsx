import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Cpu } from 'lucide-react'
import { useLoad } from '../../hooks/useLoad'
import { botApi } from '../../lib/api'
import LoadError from '../ui/LoadError'

/** "Against the computer" on the Duels block: the member's Elo against the
 *  bot, and the way in to /duels/bot (resume when a game is open). */
export default function BotCard() {
  const { t } = useTranslation()
  const me = useLoad(() => botApi.me(), [])
  const data = me.data
  const levels = data?.levels ?? []

  return (
    <div>
      <h3 className="font-mono-label text-muted-foreground mb-2">{t('duels.bot.title')}</h3>
      {me.error ? (
        <LoadError message={me.error} onRetry={me.retry} />
      ) : !data ? (
        <div className="h-[74px] border border-border animate-pulse" />
      ) : (
        <Link
          to="/duels/bot"
          className={`flex flex-wrap items-center gap-3 border p-3 hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${data.open_game ? 'border-accent' : 'border-border'}`}
        >
          <span aria-hidden="true" className="w-10 h-10 bg-muted border border-border flex-shrink-0 flex items-center justify-center">
            <Cpu size={18} strokeWidth={1.5} className="text-accent" />
          </span>
          <span className="min-w-[9rem] flex-1">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-bold text-foreground tabular-nums">{t('duels.bot.elo', { rating: data.rating })}</span>
              {data.provisional && (
                <span className="font-mono-label text-[10px] text-accent">{t('duels.bot.provisional')}</span>
              )}
            </span>
            <span className="block text-xs text-muted-foreground mt-0.5">
              {data.best_win !== null
                ? t('duels.bot.bestWin', { elo: data.best_win })
                : t('duels.bot.cardIntro', { min: levels[0], max: levels[levels.length - 1] })}
            </span>
          </span>
          {/* Its own line on a phone, so the Elo keeps the width. */}
          <span className="w-full sm:w-auto flex-shrink-0 inline-flex items-center justify-end gap-1 font-mono-label text-[11px] text-accent">
            {data.open_game ? t('duels.bot.resume') : t('duels.bot.play')}
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        </Link>
      )}
    </div>
  )
}
