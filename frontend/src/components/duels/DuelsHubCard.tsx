import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Swords } from 'lucide-react'
import { sideOf } from '../../lib/duels'
import type { DuelsOverview } from '../../types'
import ChessBoard from './ChessBoard'

/** The Hub's Duels block: my game (whose move it is) and the challenges
 *  waiting for me. Dashboard.tsx shows it only when there is one or the other. */
export default function DuelsHubCard({ overview, userId }: { overview: DuelsOverview; userId: number | undefined }) {
  const { t } = useTranslation()
  const game = overview.active
  const side = game ? sideOf(game, userId) : null
  const myTurn = !!game && side !== null && game.turn === side
  const toMove = game ? (game.turn === 'white' ? game.white : game.black) : null
  const opponent = game ? (side === 'white' ? game.black : game.white) : null

  return (
    <div>
      <div className="flex items-center gap-2 mb-4">
        <Swords size={14} strokeWidth={1.5} className="text-accent" />
        <h2 className="text-lg font-black tracking-tight text-foreground">{t('duels.title')}</h2>
      </div>
      <div className="space-y-2">
        {game && (
          <Link
            to={`/duels/${game.id}`}
            className={`flex items-center gap-3 border bg-card p-3 transition-colors duration-150 group ${
              myTurn ? 'border-accent' : 'border-border hover:border-accent'
            }`}
          >
            <div className="w-16 flex-shrink-0">
              <ChessBoard mini fen={game.fen} orientation={side ?? 'white'} />
            </div>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-bold truncate ${myTurn ? 'text-accent' : 'text-foreground'}`}>
                {myTurn ? t('duels.yourMove') : t('duels.theirMove', { name: toMove?.username ?? '?' })}
              </p>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {t('duels.hubVersus', { name: opponent?.username ?? '?' })}
              </p>
            </div>
            <ArrowRight size={14} strokeWidth={1.5} className="text-muted-foreground group-hover:text-accent flex-shrink-0" />
          </Link>
        )}
        {overview.incoming.length > 0 && (
          <Link
            to="/minigames"
            className="flex items-center justify-between gap-3 border border-border bg-card px-3 py-2 hover:border-accent transition-colors duration-150 group"
          >
            <span className="text-sm text-foreground">{t('duels.hubIncoming', { count: overview.incoming.length })}</span>
            <ArrowRight size={14} strokeWidth={1.5} className="text-muted-foreground group-hover:text-accent flex-shrink-0" />
          </Link>
        )}
      </div>
    </div>
  )
}
