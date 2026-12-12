import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, ChevronDown, ChevronUp, Users, Search } from 'lucide-react'
import { eventsApi, gamesApi, usersApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { prefersReducedMotion } from '../lib/gameDraw'
import { lanGroup } from '../lib/lanGroup'
import { useLoad } from '../hooks/useLoad'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import type { GameMatch, GameLibraryEntry, GameSessionNear, GameSessionResult } from '../types'
import Button from './ui/Button'
import LoadError from './ui/LoadError'
import GameDraw from './games/GameDraw'

const PLAYER_COUNT_PRESETS = [2, 3, 4] as const

/** Scrolls a block of the tab into view, without the glide under reduced motion. */
function bringIntoView(el: HTMLElement | null, block: ScrollLogicalPosition) {
  el?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block })
}

function Avatar({ username, avatarUrl }: { username: string; avatarUrl: string | null }) {
  return (
    <div className="w-8 h-8 bg-muted border border-border overflow-hidden flex-shrink-0">
      {avatarUrl ? (
        <img src={avatarUrl} alt={username} className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <span className="text-xs font-black text-muted-foreground">{username[0].toUpperCase()}</span>
        </div>
      )}
    </div>
  )
}

function MatchRow({ match }: { match: GameMatch }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="border-b border-border last:border-0">
      <div className="flex items-center gap-3 px-4 py-3">
        <Avatar username={match.username} avatarUrl={match.avatar_url} />
        <span className="text-sm font-medium text-foreground flex-1 min-w-0 truncate">{match.username}</span>
        <span className="font-mono-label text-accent text-xs flex-shrink-0">
          {t('games.sharedCount', { count: match.shared_count })}
        </span>
        <button
          onClick={() => setExpanded((e) => !e)}
          className="text-muted-foreground hover:text-foreground flex-shrink-0"
          title={t('games.sharedGamesToggle')}
        >
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>
      {expanded && (
        <div className="px-4 pb-3 flex flex-wrap gap-2">
          {match.shared_games.map((g) => (
            <span key={g.game_id} className="font-mono-label text-[10px] text-muted-foreground border border-border px-2 py-1">
              {g.name}{g.max_players ? ` · ${g.max_players}p` : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function SessionGameRow({ game }: { game: GameLibraryEntry | GameSessionNear }) {
  const { t } = useTranslation()
  const missing = 'missing' in game ? game.missing : []
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border last:border-0">
      <div className="min-w-0">
        <span className="text-sm font-medium text-foreground">{game.name}</span>
        {game.genre && <span className="ml-2 font-mono-label text-[10px] text-muted-foreground">{game.genre}</span>}
        {missing.length > 0 && (
          <span className="block text-xs text-muted-foreground mt-0.5">
            {t('games.missing', { names: missing.map((m) => m.username).join(', ') })}
          </span>
        )}
      </div>
      <span className="font-mono-label text-xs text-muted-foreground flex-shrink-0 flex items-center gap-1">
        <Users size={12} /> {game.max_players ?? '—'}
      </span>
    </div>
  )
}

// Games > "What are we playing?": what a given group can play tonight — the
// games every player owns, and those only one of them lacks (1.6.0-rc5) — with
// one drawn at random at the top of the tab (GameDraw), then who shares my
// games. All from the members' libraries (backend/router_games.py).
export default function GameFinderTab() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()

  // One load for the lists: a failure shows the error and a retry, never an
  // empty list that looks like "nobody shares your games".
  const lists = useLoad(() => Promise.all([gamesApi.matches(), usersApi.getAll(), eventsApi.getAll()]), [])
  const matches: GameMatch[] = lists.data?.[0] ?? []
  const roster = useMemo(() => lists.data?.[1] ?? [], [lists.data])
  // "The players of the LAN": who is there today, or signed up for the next one.
  const lan = useMemo(
    () => lanGroup(lists.data?.[2] ?? [], new Set(roster.map((u) => u.id))),
    [lists.data, roster],
  )

  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [rosterFilter, setRosterFilter] = useState('')
  const [target, setTarget] = useState<number | null>(null)
  const [customTarget, setCustomTarget] = useState('')
  const [session, setSession] = useState<GameSessionResult | null>(null)
  const [busy, setBusy] = useState(false)
  const drawRef = useRef<HTMLDivElement>(null)
  const builderRef = useRef<HTMLElement>(null)
  const showDraw = useRef(false)

  useEffect(() => {
    if (user) setSelected(new Set([user.id]))
  }, [user])

  // A result worth a draw brings the draw, at the top of the tab, into view.
  useEffect(() => {
    if (!showDraw.current) return
    showDraw.current = false
    bringIntoView(drawRef.current, 'nearest')
  }, [session])

  const filteredRoster = useMemo(() => {
    const q = rosterFilter.trim().toLowerCase()
    if (!q) return roster
    return roster.filter((u) => u.username.toLowerCase().includes(q))
  }, [roster, rosterFilter])

  const toggleSelected = (userId: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  const pickLan = () => {
    if (!lan) return
    setSelected(new Set(lan.userIds))
    setRosterFilter('')
  }

  const findGames = async () => {
    if (selected.size === 0) return
    const minPlayers = target ?? (customTarget.trim() ? parseInt(customTarget, 10) : undefined)
    setBusy(true)
    try {
      const result = await gamesApi.session(Array.from(selected), minPlayers)
      showDraw.current = result.games.length + result.near.length >= 2
      setSession(result)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {lists.error ? (
        <LoadError message={lists.error} onRetry={lists.retry} />
      ) : lists.loading ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : (
        <div className="space-y-8">
          {/* Pick randomly: in sight from the start, it points to the builder until a result */}
          <div ref={drawRef} className="scroll-mt-20">
            <GameDraw session={session} onCompose={() => bringIntoView(builderRef.current, 'start')} />
          </div>

          {/* Build a session */}
          <section ref={builderRef} className="border border-border bg-card p-6 scroll-mt-20" data-testid="session-builder">
            <p className="font-mono-label text-accent mb-1">{t('games.sessionBuilderTitle')}</p>
            <p className="text-xs text-muted-foreground mb-4">{t('games.sessionBuilderHint')}</p>

            <p className="font-mono-label text-muted-foreground text-xs mb-2">
              {t('games.selectPlayers')} · {selected.size}
            </p>
            {lan && (
              <button
                type="button"
                onClick={pickLan}
                title={lan.event.title}
                className="w-full sm:w-auto max-w-full flex items-center gap-2 px-3 py-2 mb-3 min-h-[44px] sm:min-h-0 border border-border hover:border-accent font-mono-label text-xs text-foreground transition-colors"
              >
                <CalendarDays size={13} className="text-accent flex-shrink-0" aria-hidden />
                <span className="truncate">
                  {lan.live
                    ? t('games.lanToday', { count: lan.userIds.length })
                    : t('games.lanNext', { title: lan.event.title, count: lan.userIds.length })}
                </span>
              </button>
            )}
            <div className="relative mb-3">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={rosterFilter}
                onChange={(e) => setRosterFilter(e.target.value)}
                placeholder={t('common.search')}
                className="w-full bg-muted border border-border pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
              />
            </div>
            <div className="border border-border bg-background max-h-56 overflow-y-auto mb-4">
              {filteredRoster.map((u) => (
                <label key={u.id} className="flex items-center gap-3 px-4 py-2 border-b border-border last:border-0 cursor-pointer hover:bg-muted">
                  <input
                    type="checkbox"
                    checked={selected.has(u.id)}
                    onChange={() => toggleSelected(u.id)}
                    className="accent-accent"
                  />
                  <Avatar username={u.username} avatarUrl={u.avatar_url} />
                  <span className="text-sm text-foreground truncate">
                    {u.username}{u.id === user?.id ? ` (${t('gear.you')})` : ''}
                  </span>
                </label>
              ))}
            </div>

            <p className="font-mono-label text-muted-foreground text-xs mb-2">{t('games.playerCountLabel')}</p>
            <div className="flex flex-wrap gap-2 mb-4">
              {PLAYER_COUNT_PRESETS.map((n) => (
                <button
                  key={n}
                  onClick={() => { setTarget(n); setCustomTarget('') }}
                  className={`px-3 py-1.5 border font-mono-label text-xs transition-colors ${
                    target === n ? 'border-accent bg-accent text-accent-foreground' : 'border-border text-muted-foreground hover:border-border-hover'
                  }`}
                >
                  {n}
                </button>
              ))}
              <input
                type="number" min={1} max={999}
                value={customTarget}
                onChange={(e) => { setCustomTarget(e.target.value); setTarget(null) }}
                placeholder={t('games.playerCountCustom')}
                className="w-32 bg-muted border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
              />
            </div>

            <Button size="sm" onClick={() => void findGames()} disabled={busy || selected.size === 0}>
              {t('games.buildButton')}
            </Button>

            {session !== null && (
              <div className="mt-4">
                <p className="text-xs text-muted-foreground mb-2">{t('games.sessionResultHint')}</p>
                <div className="border border-border bg-background">
                  {session.games.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                      {session.near.length > 0 ? t('games.sessionEmptyNear') : t('games.sessionEmpty')}
                    </p>
                  ) : (
                    session.games.map((g) => <SessionGameRow key={g.game_id} game={g} />)
                  )}
                </div>

                {session.near.length > 0 && (
                  <div className="mt-4" data-testid="session-near">
                    <p className="font-mono-label text-muted-foreground text-xs mb-1">
                      {t('games.nearTitle', { count: session.near.length })}
                    </p>
                    <p className="text-xs text-muted-foreground mb-2">{t('games.nearHint')}</p>
                    <div className="border border-border bg-background max-h-72 overflow-y-auto">
                      {session.near.map((g) => <SessionGameRow key={g.game_id} game={g} />)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Players like me */}
          <section className="border border-border bg-card p-6">
            <p className="font-mono-label text-accent mb-1">{t('games.matchesTitle')}</p>
            <p className="text-xs text-muted-foreground mb-4">{t('games.matchesHint')}</p>
            <div className="border border-border bg-background">
              {matches.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('games.matchesEmpty')}</p>
              ) : (
                matches.map((m) => <MatchRow key={m.user_id} match={m} />)
              )}
            </div>
          </section>
        </div>
      )}
    </>
  )
}
