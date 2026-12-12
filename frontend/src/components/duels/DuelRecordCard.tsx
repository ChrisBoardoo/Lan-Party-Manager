import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Cpu, Swords } from 'lucide-react'
import { useLoad } from '../../hooks/useLoad'
import { duelsApi } from '../../lib/api'
import { resultLabel } from '../../lib/duels'
import LoadError from '../ui/LoadError'

const LAST_GAMES = 3

/** A member's chess record on their page: wins, draws, losses, the same
 *  between them and the viewer, their latest games, and apart from all that
 *  their Elo against the computer (lot E.6: those games count nowhere else).
 *  Nothing at all when they never finished a game of either kind. */
export default function DuelRecordCard({ userId, username }: { userId: number; username: string }) {
  const { t } = useTranslation()
  const load = useLoad(
    () => Promise.all([duelsApi.record(userId), duelsApi.history({ user_id: userId, limit: LAST_GAMES })]),
    [userId],
  )
  if (load.error) return <LoadError message={load.error} onRetry={load.retry} />
  if (!load.data) return null
  const [record, games] = load.data
  const played = record.wins + record.draws + record.losses > 0
  const bot = record.bot ?? null
  if (!played && !bot) return null
  const versus = record.versus_me
  const versusPlayed = versus && versus.wins + versus.draws + versus.losses > 0

  return (
    <div className="border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-mono-label text-accent flex items-center gap-2">
          <Swords size={12} strokeWidth={1.5} />
          {t('duels.profileTitle')}
        </p>
        {played && (
          <p className="font-mono-label text-foreground">
            {t('duels.record', { wins: record.wins, draws: record.draws, losses: record.losses })}
          </p>
        )}
      </div>
      {bot && (
        <div className="text-sm text-muted-foreground">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <Cpu size={12} strokeWidth={1.5} className="text-accent self-center flex-shrink-0" aria-hidden="true" />
            <span>
              {t('duels.bot.profileElo')}{' '}
              <span className="font-bold text-foreground tabular-nums">{t('duels.bot.elo', { rating: bot.rating })}</span>
            </span>
            {bot.provisional && <span className="font-mono-label text-[10px] text-accent">{t('duels.bot.provisional')}</span>}
          </p>
          {/* Its own line, under the words (icon 12 px + gap 8 px): it doesn't wrap in the middle on a phone. */}
          {bot.best_win !== null && <p className="pl-5 text-xs mt-0.5">{t('duels.bot.bestWin', { elo: bot.best_win })}</p>}
        </div>
      )}
      {versusPlayed && (
        // The viewer's side of it: their wins are this member's losses.
        <p className="text-sm text-muted-foreground">
          {t('duels.versusYou', { name: username })}{' '}
          <span className="text-foreground">
            {t('duels.record', { wins: versus.losses, draws: versus.draws, losses: versus.wins })}
          </span>
        </p>
      )}
      {games.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {games.map((g) => (
            <li key={g.id}>
              <Link to={`/duels/${g.id}`} className="block py-2 hover:text-accent">
                <span className="block text-sm text-foreground truncate">
                  {t('duels.versus', { white: g.white?.username ?? '?', black: g.black?.username ?? '?' })}
                </span>
                <span className="block text-xs text-muted-foreground">{resultLabel(g, t)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
