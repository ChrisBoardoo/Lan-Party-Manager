import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLoad } from '../../hooks/useLoad'
import { botApi } from '../../lib/api'
import LoadError from '../ui/LoadError'
import { MemberAvatar } from './DuelsBlock'

/** The crew's Elo against the computer, best first (backend
 *  bot_games.leaderboard): members who finished at least one game. Loaded
 *  when its tab of the Duels leaderboard opens. A list, so it holds at 390 px.
 *  A provisional Elo carries a "?", as chess sites write it ("1500?"). */
export default function BotLeaderboard({ rows, me }: { rows: number; me: number | undefined }) {
  const { t } = useTranslation()
  const board = useLoad(() => botApi.leaderboard(rows), [rows])
  if (board.error) return <LoadError message={board.error} onRetry={board.retry} />
  if (!board.data) return <div className="h-24 border border-border animate-pulse" />
  if (board.data.length === 0) return <p className="text-sm text-muted-foreground">{t('duels.bot.noLeaderboard')}</p>
  return (
    <ol className="border border-border divide-y divide-border">
      {board.data.map((e, i) => (
        <li key={e.user.id} className={`flex items-center gap-3 px-3 py-2 ${e.user.id === me ? 'bg-accent/5' : ''}`}>
          <span className={`w-5 text-right font-mono text-sm flex-shrink-0 ${i === 0 ? 'text-accent font-bold' : 'text-muted-foreground'}`}>
            {i + 1}
          </span>
          <MemberAvatar user={e.user} size="w-6 h-6" />
          <Link to={`/players/${e.user.id}`} className="min-w-0 flex-1 text-sm text-foreground truncate hover:text-accent">
            {e.user.username}
            {e.user.id === me && <span className="text-muted-foreground"> ({t('duels.you')})</span>}
          </Link>
          {e.best_win !== null && (
            <span className="hidden sm:inline font-mono-label text-muted-foreground text-[10px] flex-shrink-0">
              {t('duels.bot.bestShort', { elo: e.best_win })}
            </span>
          )}
          {/* The number, then the mark in a fixed width: the column of Elos stays aligned. */}
          <span className="min-w-[3.5rem] text-right font-black text-foreground tabular-nums flex-shrink-0">{e.rating}</span>
          <span className="w-3 -ml-2 flex-shrink-0 font-mono text-xs text-accent" title={e.provisional ? t('duels.bot.provisional') : undefined}>
            {e.provisional && (
              <>
                <span aria-hidden="true">?</span>
                <span className="sr-only">{t('duels.bot.provisional')}</span>
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  )
}
