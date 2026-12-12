import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Swords, Trophy } from 'lucide-react'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { useLoad } from '../../hooks/useLoad'
import { duelsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { remainingLabel, resultLabel, sideOf } from '../../lib/duels'
import { parseUtc } from '../../lib/formatDate'
import type { Duel, DuelLeaderboardEntry, DuelRules, User } from '../../types'
import Button from '../ui/Button'
import LoadError from '../ui/LoadError'
import BotCard from './BotCard'
import BotLeaderboard from './BotLeaderboard'
import ChessBoard from './ChessBoard'
import { FramedAvatar } from '../ui/Framed'

// The overview is re-read while the page is in front: a challenge or a move
// arrives without a reload. Slow on purpose, the game's own page is the live one.
const REFRESH_MS = 30_000
const HISTORY_ROWS = 5
const LEADERBOARD_ROWS = 10

export function MemberAvatar({ user, size = 'w-7 h-7' }: { user: User | null; size?: string }) {
  return (
    <FramedAvatar userId={user?.id}>
    <span className={`${size} bg-muted border border-border overflow-hidden flex-shrink-0 flex items-center justify-center`}>
      {user?.avatar_url ? (
        <img src={user.avatar_url} alt="" className="w-full h-full object-cover" />
      ) : (
        <span aria-hidden="true" className="text-[10px] font-black text-muted-foreground">
          {(user?.username[0] ?? '?').toUpperCase()}
        </span>
      )}
    </span>
    </FramedAvatar>
  )
}

/** The Duels block of the mini-games: my game, the challenges waiting, the
 *  crew's games to watch and the latest results (backend router_duels.py). */
export default function DuelsBlock() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { xpEnabled } = useAppConfig()
  const { push } = useToast()
  const navigate = useNavigate()
  const overview = useLoad(() => duelsApi.overview(), [])
  const history = useLoad(() => duelsApi.history({ limit: HISTORY_ROWS }), [])
  const board = useLoad(() => duelsApi.leaderboard(LEADERBOARD_ROWS), [])
  const [challenging, setChallenging] = useState(false)
  const [busy, setBusy] = useState<number | null>(null)

  const reloadOverview = overview.reload
  const reloadHistory = history.reload
  const reloadBoard = board.reload
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      reloadOverview()
      reloadHistory()
      reloadBoard()
    }
    const timer = window.setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [reloadOverview, reloadHistory, reloadBoard])
  const reload = reloadOverview

  const answer = async (duel: Duel, action: 'accept' | 'decline' | 'cancel') => {
    setBusy(duel.id)
    try {
      const next = await duelsApi.act(duel.id, action)
      if (action === 'accept') navigate(`/duels/${next.id}`)
      else reload()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      reload()
    } finally {
      setBusy(null)
    }
  }

  const data = overview.data
  const now = Date.now()
  const versus = (duel: Duel) =>
    t('duels.versus', { white: duel.white?.username ?? '?', black: duel.black?.username ?? '?' })

  return (
    <section aria-labelledby="duels-title" className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="font-mono-label text-accent mb-1">{t('duels.tagline')}</div>
          <h2 id="duels-title" className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <Swords size={20} strokeWidth={1.5} className="text-accent flex-shrink-0" />
            {t('duels.title')}
          </h2>
          <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
            {t('duels.intro')}
            {xpEnabled && data && (
              <> {t('duels.xpRule', { xp: data.rules.win_xp, cap: data.rules.win_xp_per_month })}</>
            )}
          </p>
        </div>
        {data && (
          <Button type="button" variant={challenging ? 'outline' : 'primary'} onClick={() => setChallenging((v) => !v)} aria-expanded={challenging}>
            {challenging ? t('common.close') : t('duels.challengeMember')}
          </Button>
        )}
      </header>

      {challenging && data && (
        <ChallengePanel
          rules={data.rules}
          onSent={(name) => {
            push(t('duels.challengeSent', { name }), 'success')
            setChallenging(false)
            reload()
          }}
        />
      )}

      {overview.error ? (
        <LoadError message={overview.error} onRetry={overview.retry} />
      ) : !data ? (
        <div className="h-40 border border-border animate-pulse" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-6 min-w-0">
            <div>
              <h3 className="font-mono-label text-muted-foreground mb-2">{t('duels.myGame')}</h3>
              {data.active ? (
                <Link
                  to={`/duels/${data.active.id}`}
                  className="flex gap-4 items-center border border-accent p-3 hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="w-24 flex-shrink-0">
                    <ChessBoard mini fen={data.active.fen} orientation={sideOf(data.active, user?.id) ?? 'white'} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-foreground truncate">{versus(data.active)}</p>
                    <p className={`text-sm mt-1 ${sideOf(data.active, user?.id) === data.active.turn ? 'text-accent font-semibold' : 'text-muted-foreground'}`}>
                      {sideOf(data.active, user?.id) === data.active.turn
                        ? t('duels.yourMove')
                        : t('duels.theirMove', { name: (data.active.turn === 'white' ? data.active.white : data.active.black)?.username ?? '?' })}
                    </p>
                    <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
                      {t('duels.moveNumber', { n: Math.floor(data.active.ply / 2) + 1 })} · {t('duels.open')}
                    </p>
                  </div>
                </Link>
              ) : (
                <p className="text-sm text-muted-foreground border border-border p-3">{t('duels.noGame')}</p>
              )}
            </div>

            {data.incoming.length > 0 && (
              <div>
                <h3 className="font-mono-label text-muted-foreground mb-2">
                  {t('duels.incoming')} · {t('duels.incomingCount', { count: data.incoming.length, max: data.rules.max_incoming })}
                </h3>
                <ul className="space-y-2">
                  {data.incoming.map((duel) => (
                    <li key={duel.id} className="border border-border p-3 flex flex-wrap items-center gap-3">
                      <MemberAvatar user={duel.challenger} />
                      <div className="min-w-[9rem] flex-1">
                        <p className="text-sm text-foreground truncate">{t('duels.challengedYou', { name: duel.challenger.username })}</p>
                        <p className="font-mono-label text-muted-foreground text-[10px] mt-0.5">
                          {t('duels.daysPerMove', { count: duel.move_days })} · {t('duels.expiresIn', { time: remainingLabel(parseUtc(duel.expires_at).getTime() - now, t) })}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={busy === duel.id} onClick={() => answer(duel, 'accept')}>{t('duels.accept')}</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy === duel.id} onClick={() => answer(duel, 'decline')}>{t('duels.decline')}</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {data.outgoing.length > 0 && (
              <div>
                <h3 className="font-mono-label text-muted-foreground mb-2">{t('duels.outgoing')}</h3>
                <ul className="space-y-2">
                  {data.outgoing.map((duel) => (
                    <li key={duel.id} className="border border-border p-3 flex flex-wrap items-center gap-3">
                      <MemberAvatar user={duel.opponent} />
                      <div className="min-w-[9rem] flex-1">
                        <p className="text-sm text-foreground truncate">{t('duels.youChallenged', { name: duel.opponent.username })}</p>
                        <p className="font-mono-label text-muted-foreground text-[10px] mt-0.5">
                          {t('duels.daysPerMove', { count: duel.move_days })} · {t('duels.expiresIn', { time: remainingLabel(parseUtc(duel.expires_at).getTime() - now, t) })}
                        </p>
                      </div>
                      <Button type="button" size="sm" variant="ghost" disabled={busy === duel.id} onClick={() => answer(duel, 'cancel')}>{t('duels.withdraw')}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="font-mono-label text-muted-foreground">
              {t('duels.recordLabel')} · <span className="text-foreground">{t('duels.record', { wins: data.record.wins, draws: data.record.draws, losses: data.record.losses })}</span>
            </p>

            <BotCard />
          </div>

          <div className="space-y-6 min-w-0">
            <DuelLeaderboard entries={board.data} error={board.error} onRetry={board.retry} me={user?.id} />

            <div>
              <h3 className="font-mono-label text-muted-foreground mb-2">{t('duels.live')}</h3>
              {data.live.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('duels.noLive')}</p>
              ) : (
                <ul className="border border-border divide-y divide-border">
                  {data.live.map((duel) => (
                    <li key={duel.id}>
                      <Link to={`/duels/${duel.id}`} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
                        <span className="text-sm text-foreground truncate">{versus(duel)}</span>
                        <span className="font-mono-label text-muted-foreground text-[10px] flex-shrink-0">
                          {t('duels.moveNumber', { n: Math.floor(duel.ply / 2) + 1 })}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="font-mono-label text-muted-foreground mb-2">{t('duels.history')}</h3>
              {history.error ? (
                <LoadError message={history.error} onRetry={history.retry} />
              ) : (history.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">{history.loading ? t('common.loading') : t('duels.noHistory')}</p>
              ) : (
                <ul className="border border-border divide-y divide-border">
                  {(history.data ?? []).map((duel) => (
                    <li key={duel.id}>
                      <Link to={`/duels/${duel.id}`} className="block px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
                        <span className="block text-sm text-foreground truncate">{versus(duel)}</span>
                        <span className="block text-xs text-muted-foreground mt-0.5">{resultLabel(duel, t)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

/** The crew's chess players, best first (backend duels.leaderboard): 1 point
 *  a win, ½ a draw. A list rather than a table, so it holds at 390 px. */
function DuelLeaderboard({ entries, error, onRetry, me }: {
  entries: DuelLeaderboardEntry[] | null
  error: string | null
  onRetry: () => void
  me: number | undefined
}) {
  const { t, i18n } = useTranslation()
  // The second tab is the Elo against the computer, a number of another kind.
  const [view, setView] = useState<'duels' | 'bot'>('duels')
  const points = (n: number) => n.toLocaleString(i18n.language, { maximumFractionDigits: 1 })
  const tab = (which: 'duels' | 'bot', label: string) => (
    <button
      type="button"
      aria-pressed={view === which}
      onClick={() => setView(which)}
      className={`min-h-[44px] sm:min-h-0 px-3 py-1 font-mono-label text-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${view === which ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'}`}
    >
      {label}
    </button>
  )
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-1">
        <h3 className="font-mono-label text-muted-foreground flex items-center gap-2">
          <Trophy size={12} strokeWidth={1.5} className="text-accent" />
          {t('duels.leaderboard')}
        </h3>
        <div role="group" aria-label={t('duels.leaderboardOf')} className="inline-flex border border-border">
          {tab('duels', t('duels.title'))}
          {tab('bot', t('duels.bot.short'))}
        </div>
      </div>
      <p className="text-[10px] text-muted-foreground mb-2">
        {view === 'duels' ? t('duels.leaderboardRule') : t('duels.bot.leaderboardRule')}
      </p>
      {view === 'bot' ? (
        <BotLeaderboard rows={LEADERBOARD_ROWS} me={me} />
      ) : error ? (
        <LoadError message={error} onRetry={onRetry} />
      ) : entries === null ? (
        <div className="h-24 border border-border animate-pulse" />
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('duels.noLeaderboard')}</p>
      ) : (
        <ol className="border border-border divide-y divide-border">
          {entries.map((e, i) => (
            <li
              key={e.user.id}
              className={`flex items-center gap-3 px-3 py-2 ${e.user.id === me ? 'bg-accent/5' : ''}`}
            >
              <span className={`w-5 text-right font-mono text-sm flex-shrink-0 ${i === 0 ? 'text-accent font-bold' : 'text-muted-foreground'}`}>
                {i + 1}
              </span>
              <MemberAvatar user={e.user} size="w-6 h-6" />
              <Link to={`/players/${e.user.id}`} className="min-w-0 flex-1 text-sm text-foreground truncate hover:text-accent">
                {e.user.username}
                {e.user.id === me && <span className="text-muted-foreground"> ({t('duels.you')})</span>}
              </Link>
              <span className="hidden sm:inline font-mono-label text-muted-foreground text-[10px] flex-shrink-0">
                {t('duels.record', { wins: e.wins, draws: e.draws, losses: e.losses })}
              </span>
              {/* Fixed width: "1 pt" and "0 pts" differ, and the record to the left would shift. */}
              <span className="min-w-[4.5rem] text-right font-black text-foreground tabular-nums flex-shrink-0">
                {t('duels.points', { count: e.points, points: points(e.points) })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Pick a pace, then a member. The server says who can be challenged and why
 *  not; it has the last word anyway (the list may be a few seconds old). */
function ChallengePanel({ rules, onSent }: { rules: DuelRules; onSent: (name: string) => void }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const members = useLoad(() => duelsApi.members(), [])
  const [days, setDays] = useState(rules.default_move_days)
  const [sending, setSending] = useState<number | null>(null)

  const send = async (member: User) => {
    setSending(member.id)
    try {
      await duelsApi.challenge(member.id, days)
      onSent(member.username)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      members.reload()
    } finally {
      setSending(null)
    }
  }

  return (
    <div className="border border-accent/60 p-4 space-y-4">
      <fieldset>
        <legend className="font-mono-label text-muted-foreground mb-2">{t('duels.pace')}</legend>
        <div className="flex flex-wrap gap-2">
          {rules.move_days.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={days === n}
              onClick={() => setDays(n)}
              className={`px-4 py-2 text-sm font-semibold border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                days === n ? 'border-accent text-accent' : 'border-border text-muted-foreground hover:border-border-hover hover:text-foreground'
              }`}
            >
              {t('duels.days', { count: n })}
            </button>
          ))}
        </div>
      </fieldset>

      {members.error ? (
        <LoadError message={members.error} onRetry={members.retry} />
      ) : members.loading ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : (members.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('duels.noMembers')}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-80 overflow-y-auto">
          {(members.data ?? []).map((m) => (
            <li key={m.user.id} className="min-w-0 border border-border p-2 flex items-center gap-3">
              <MemberAvatar user={m.user} />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground truncate">{m.user.username}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {m.reason
                    ? t(`duels.reason.${m.reason}`, { max: rules.max_incoming })
                    : [m.in_game ? t('duels.inGame') : '', m.waiting ? t('duels.waitingCount', { count: m.waiting }) : '']
                        .filter(Boolean)
                        .join(' · ')}
                </p>
              </div>
              <Button type="button" size="sm" disabled={!m.can_challenge || sending !== null} onClick={() => send(m.user)}>
                {t('duels.challenge')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
