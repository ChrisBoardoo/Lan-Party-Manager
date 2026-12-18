import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ListOrdered, Pencil, Swords, Table2, Trash2, TrendingUp } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { eventsApi, trackingApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { eventInProgress } from '../lib/eventDates'
import { parseUtc } from '../lib/formatDate'
import {
  appendMatches, averageFormat, boardFormat, boardValue, boardsHaveResults, codeFallback, codeLabelKey,
  defaultTrackingEventId, formatStat, groupByTeam, statFormat, statLabelKey, toRoman,
} from '../lib/trackedGames'
import { useLoad } from '../hooks/useLoad'
import type {
  PickInfo, TrackedGameInfo, TrackedStatField, TrackingBoard, TrackingMatch, TrackingMatchPlayer, TrackingStats,
  TrackingTopPick,
} from '../types'
import { formatWinRate } from './GameStatsTab'
import TrackedEvolutionPanel from './TrackedEvolutionPanel'
import LoadError from './ui/LoadError'

// A page of the match list; one more is asked for, to know whether there's a next page.
const MATCHES_PAGE = 20

type Scope = number | 'all'

// Games > Game tracking (1.6.0, roadmap 2.1): the generic display of every
// tracked game beyond LoL (backend/tracked_games.py, router_tracking.py). One
// game at a time, picked in the server's order; for it, the LAN running today
// (else the latest one) or every match, each member's board, the records and
// the matches themselves. `games` is what the viewer may see (visibleGames):
// never empty — the tab doesn't exist otherwise.
export default function TrackedGamesTab({
  games,
  isAdmin,
  selectedGameKey,
  hidePicker = false,
}: {
  games: TrackedGameInfo[]
  isAdmin: boolean
  selectedGameKey?: string | null
  hidePicker?: boolean
}) {
  const { t } = useTranslation()
  const events = useLoad(() => eventsApi.getAll(), [])
  const [pickedGame, setPickedGame] = useState<string | null>(null)
  const [pickedScope, setPickedScope] = useState<Scope | null>(null)
  const [viewMode, setViewMode] = useState<'table' | 'curves'>('table')

  const effectiveKey = selectedGameKey ?? pickedGame
  const game = games.find((g) => g.key === effectiveKey) ?? games[0]
  const sorted = useMemo(
    () => [...(events.data ?? [])].sort((a, b) => b.start_date.localeCompare(a.start_date)),
    [events.data],
  )
  const liveId = eventInProgress(sorted)?.id
  const eventId = pickedScope === 'all' ? undefined : pickedScope ?? defaultTrackingEventId(sorted)

  if (events.error) return <LoadError message={events.error} onRetry={events.retry} />

  return (
    <div className="space-y-6">
      {!hidePicker && (
        <div role="group" aria-label={t('tracking.gamePicker')} className="flex flex-wrap gap-2">
          {games.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setPickedGame(g.key)}
              aria-pressed={g.key === game.key}
              className={`px-3 py-1.5 border font-mono-label text-xs transition-colors max-w-full truncate ${
                g.key === game.key
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-border text-muted-foreground hover:text-foreground hover:border-border-hover'
              }`}
            >
              {g.name}
            </button>
          ))}
        </div>
      )}

      {/* Only an admin can see a game that is off (visibleGames). */}
      {isAdmin && !game.enabled && (
        <div className="border border-yellow-700 bg-yellow-950/20 p-4 flex items-start gap-3">
          <AlertTriangle size={16} strokeWidth={1.5} className="text-yellow-400 shrink-0 mt-0.5" />
          <p className="text-sm text-muted-foreground">{t('tracking.offNotice', { game: game.name })}</p>
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {t(game.identity === 'steam' ? 'tracking.setupSteam' : 'tracking.setupAccount', { game: game.name })}{' '}
        <Link to="/profile" className="text-accent hover:underline whitespace-nowrap">{t('tracking.profileLink')} →</Link>
      </p>

      {events.loading ? (
        <div className="h-40 bg-muted animate-pulse" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-grid grid-cols-2 gap-px bg-border border border-border" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 font-mono-label text-xs transition-colors ${
                  viewMode === 'table'
                    ? 'bg-accent text-accent-foreground'
                    : 'bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                <Table2 size={13} strokeWidth={1.6} />
                {t('statsCurves.viewTable')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'curves'}
                onClick={() => setViewMode('curves')}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 font-mono-label text-xs transition-colors ${
                  viewMode === 'curves'
                    ? 'bg-accent text-accent-foreground'
                    : 'bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                <TrendingUp size={13} strokeWidth={1.6} />
                {t('statsCurves.viewCurves')}
              </button>
            </div>

            {viewMode === 'table' && (
              <label htmlFor="tracking-scope" className="flex flex-wrap items-center gap-3">
                <span className="font-mono-label text-muted-foreground">{t('tracking.scope')}</span>
                <select
                  id="tracking-scope"
                  value={eventId ?? 'all'}
                  onChange={(e) => setPickedScope(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                  className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none max-w-full"
                >
                  <option value="all">{t('tracking.scopeAll')}</option>
                  {sorted.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title}{e.id === liveId ? ` · ${t('games.lol.inProgress')}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {viewMode === 'curves' ? (
            <TrackedEvolutionPanel key={`curves:${game.key}`} game={game} events={sorted} initialEventId={eventId} />
          ) : (
            <GameView key={`${game.key}:${eventId ?? 'all'}`} game={game} eventId={eventId} isAdmin={isAdmin} />
          )}
        </>
      )}
    </div>
  )
}

function useStatText(game: TrackedGameInfo) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-GB'
  return {
    locale,
    label: (stat: string) => t(statLabelKey(game.key, stat), { defaultValue: stat }),
    format: (value: number | null | undefined, stat: TrackedStatField) =>
      formatStat(value, statFormat(game.key, stat.key, stat.kind), locale),
  }
}

function GameView({ game, eventId, isAdmin }: { game: TrackedGameInfo; eventId?: number; isAdmin: boolean }) {
  const stats = useLoad(() => trackingApi.stats(game.key, { eventId }), [game.key, eventId])
  return (
    <div className="space-y-6">
      {stats.error ? (
        <LoadError message={stats.error} onRetry={stats.retry} />
      ) : (
        <Board game={game} eventId={eventId} stats={stats.data} loading={stats.loading} />
      )}
      <Matches game={game} eventId={eventId} isAdmin={isAdmin} onDeleted={stats.reload} />
    </div>
  )
}

/** What a player played as (a ship): "VIII Akizuki · Destroyer" when the
 *  server knows it, else a discreet "Ship #4181604048". `count`: how many
 *  matches, on the board. Without `withClass`, the class goes in the tooltip. */
function PickName({
  game, pick, info, count, withClass = true,
}: {
  game: TrackedGameInfo
  pick: string
  info: PickInfo | null
  count?: number
  withClass?: boolean
}) {
  const { t } = useTranslation()
  const times = count != null ? <span className="text-muted-foreground"> ×{count}</span> : null
  if (!info) {
    return (
      <span className="text-muted-foreground/70 truncate">
        {t(`tracking.games.${game.key}.pickUnknown`, { id: pick, defaultValue: t('tracking.pickUnknown', { id: pick }) })}
        {times}
      </span>
    )
  }
  const kind = info.class ? t(`tracking.games.${game.key}.classes.${info.class}`, { defaultValue: info.class }) : null
  const tier = info.tier != null ? toRoman(info.tier) : null
  return (
    <span className="truncate" title={[tier && t('tracking.tier', { tier }), info.label, kind].filter(Boolean).join(' · ')}>
      {tier && <span className="text-muted-foreground">{tier} </span>}
      <span className="text-foreground">{info.label}</span>
      {withClass && kind && <span className="text-muted-foreground"> · {kind}</span>}
      {times}
    </span>
  )
}

/** A member's most played picks, as small tags. */
function TopPicks({ game, picks }: { game: TrackedGameInfo; picks: TrackingTopPick[] }) {
  if (picks.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <ul className="flex flex-wrap gap-1 min-w-0">
      {picks.map((tp) => (
        <li key={tp.pick} className="border border-border px-1.5 py-0.5 font-mono text-[11px] max-w-full min-w-0 flex">
          <PickName game={game} pick={tp.pick} info={tp.info} count={tp.games} withClass={false} />
        </li>
      ))}
    </ul>
  )
}

function PlayerLink({ id, name, avatar }: { id: number; name: string; avatar: string | null }) {
  return (
    <Link to={`/players/${id}`} className="flex items-center gap-2 group min-w-0">
      {avatar ? (
        <img src={avatar} alt="" className="w-6 h-6 object-cover flex-shrink-0" />
      ) : (
        <span className="w-6 h-6 bg-muted flex items-center justify-center font-black text-xs flex-shrink-0">
          {name.charAt(0).toUpperCase()}
        </span>
      )}
      <span className="font-bold text-foreground group-hover:text-accent transition-colors truncate">{name}</span>
    </Link>
  )
}

function Board({
  game, eventId, stats, loading,
}: {
  game: TrackedGameInfo
  eventId?: number
  stats: TrackingStats | null
  loading: boolean
}) {
  const { t } = useTranslation()
  const text = useStatText(game)

  // The column the server ranks by (the game's `sort`), in the accent colour.
  const lead = (key: string) => game.sort === key
  const cell = (key: string) => (lead(key) ? 'font-black text-accent' : 'text-foreground')
  const shown = (p: TrackingBoard, s: TrackedStatField) =>
    formatStat(boardValue(p, s), boardFormat(game.key, s), text.locale)
  const hint = (p: TrackingBoard, s: TrackedStatField) =>
    s.total
      ? t('tracking.totalHint', { avg: formatStat(p.averages[s.key], averageFormat(game.key, s), text.locale) })
      : t('tracking.averageHint')
  // A game whose source gives no result (World of Warships, level 1) has no
  // win-rate column; one that names what was played gets its top three.
  const showWinRate = !!stats && (game.sort === 'win_rate' || boardsHaveResults(stats.players))
  const showPicks = !!stats && stats.players.some((p) => p.top_picks.length > 0)
  const picksLabel = t(`tracking.games.${game.key}.topPicks`, { defaultValue: t('tracking.topPicks') })

  return (
    <section className="border border-border bg-card">
      <div className="p-4 border-b border-border">
        <p className="font-mono-label text-accent flex items-center gap-1.5">
          <ListOrdered size={12} strokeWidth={1.5} /> {t('tracking.boardTitle')} · {game.name}
        </p>
        <p className="text-xs text-muted-foreground mt-1">{t(game.stats.length > 0 ? 'tracking.boardHint' : 'tracking.boardHintNoStats')}</p>
        {stats && (
          <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
            {t('tracking.summary', { count: stats.matches })}
          </p>
        )}
      </div>

      {loading || !stats ? (
        <div className="h-24 bg-muted animate-pulse" />
      ) : (
        <>
          {stats.records.length > 0 && (
            // Outlines, not `gap-px bg-border`, as in LolLanStats' records.
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-px border-b border-border">
              {stats.records.map((r) => {
                const stat = game.stats.find((s) => s.key === r.stat)
                return (
                  <div key={r.stat} className="bg-card p-4 outline outline-1 outline-border min-w-0">
                    <p className="font-mono-label text-muted-foreground text-[10px]">
                      {t('tracking.record', { stat: text.label(r.stat) })}
                    </p>
                    <p className="text-2xl font-black text-foreground mt-1">
                      {stat ? text.format(r.value, stat) : formatStat(r.value, 'int', text.locale)}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      <Link to={`/players/${r.user_id}`} className="font-bold text-foreground hover:text-accent">{r.username}</Link>
                    </p>
                  </div>
                )
              })}
            </div>
          )}

          {stats.players.length > 0 && (
            <>
              {/* md and up: a table. */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted">
                      <th className="px-4 py-2 text-left font-mono-label text-muted-foreground">{t('tracking.player')}</th>
                      <th className={`px-3 py-2 text-center font-mono-label ${lead('games') ? 'text-accent' : 'text-muted-foreground'}`}>
                        {t('tracking.matchCount')}
                      </th>
                      {showWinRate && (
                        <th
                          className={`px-3 py-2 text-center font-mono-label ${lead('win_rate') ? 'text-accent' : 'text-muted-foreground'}`}
                          title={t('tracking.winRateHint')}
                        >
                          {t('tracking.winRate')}
                        </th>
                      )}
                      {game.stats.map((s) => (
                        <th
                          key={s.key}
                          className={`px-3 py-2 text-center font-mono-label ${lead(s.key) ? 'text-accent' : 'text-muted-foreground'}`}
                          title={s.total ? undefined : t('tracking.averageHint')}
                        >
                          {text.label(s.key)}
                        </th>
                      ))}
                      {showPicks && (
                        <th className="px-3 py-2 text-left font-mono-label text-muted-foreground">{picksLabel}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {stats.players.map((p) => (
                      <tr key={p.user_id} className="border-b border-border last:border-0">
                        <td className="px-4 py-3"><PlayerLink id={p.user_id} name={p.username} avatar={p.avatar_url} /></td>
                        <td className={`px-3 py-3 text-center font-mono ${lead('games') ? cell('games') : 'text-muted-foreground'}`}>
                          {p.games}
                        </td>
                        {showWinRate && (
                          <td className={`px-3 py-3 text-center font-mono ${cell('win_rate')}`} title={`${p.wins}–${p.losses}${p.draws ? `–${p.draws}` : ''}`}>
                            {formatWinRate(p.win_rate)}
                          </td>
                        )}
                        {game.stats.map((s) => (
                          <td key={s.key} className={`px-3 py-3 text-center font-mono ${cell(s.key)}`} title={hint(p, s)}>
                            {shown(p, s)}
                          </td>
                        ))}
                        {showPicks && (
                          <td className="px-3 py-3 max-w-md"><TopPicks game={game} picks={p.top_picks} /></td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Below md: a card per member, the stats in a grid — no sideways scroll on a phone. */}
              <ul className="md:hidden">
                {stats.players.map((p) => (
                  <li key={p.user_id} className="px-4 py-3 border-b border-border last:border-0 space-y-2">
                    <PlayerLink id={p.user_id} name={p.username} avatar={p.avatar_url} />
                    <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
                      <div className="min-w-0">
                        <dt className="font-mono-label text-[10px] text-muted-foreground truncate">{t('tracking.matchCount')}</dt>
                        <dd className={`font-mono ${lead('games') ? cell('games') : 'text-foreground'}`}>{p.games}</dd>
                      </div>
                      {showWinRate && (
                        <div className="min-w-0">
                          <dt className="font-mono-label text-[10px] text-muted-foreground truncate" title={t('tracking.winRateHint')}>
                            {t('tracking.winRate')}
                          </dt>
                          <dd className={`font-mono ${cell('win_rate')}`}>{formatWinRate(p.win_rate)}</dd>
                        </div>
                      )}
                      {game.stats.map((s) => (
                        <div key={s.key} className="min-w-0">
                          <dt className="font-mono-label text-[10px] text-muted-foreground truncate">{text.label(s.key)}</dt>
                          <dd className={`font-mono ${cell(s.key)}`} title={hint(p, s)}>{shown(p, s)}</dd>
                        </div>
                      ))}
                    </dl>
                    {showPicks && (
                      <div className="space-y-1 min-w-0">
                        <p className="font-mono-label text-[10px] text-muted-foreground">{picksLabel}</p>
                        <TopPicks game={game} picks={p.top_picks} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          {stats.players.length === 0 && (
            <p className="px-4 py-8 text-center font-mono-label text-muted-foreground">
              {stats.matches > 0
                ? t(game.identity === 'steam' ? 'tracking.noLinkedSteam' : 'tracking.noLinkedAccount', { game: game.name })
                : t(eventId ? 'tracking.noMatchesLan' : 'tracking.noMatches')}
            </p>
          )}
        </>
      )}
    </section>
  )
}

// The matches, newest first, a page at a time. Nothing when there are none:
// the board above already says so.
function Matches({
  game, eventId, isAdmin, onDeleted,
}: {
  game: TrackedGameInfo
  eventId?: number
  isAdmin: boolean
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const list = useLoad(async () => {
    const page = await trackingApi.matches(game.key, { eventId, limit: MATCHES_PAGE + 1 })
    return { items: page.slice(0, MATCHES_PAGE), more: page.length > MATCHES_PAGE }
  }, [game.key, eventId])
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState<number | null>(null)

  const savePlayerResult = async (
    matchId: number,
    userId: number,
    payload: { result: 'win' | 'loss' | 'draw' | null; stats: Record<string, number> },
  ) => {
    setBusy(matchId)
    try {
      const updated = await trackingApi.updatePlayerResult(game.key, matchId, userId, payload)
      list.setData((prev) => prev && {
        ...prev,
        items: prev.items.map((m) => (m.id === matchId ? updated : m)),
      })
      onDeleted()
      push(t('tracking.resultSaved'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      throw e
    } finally {
      setBusy(null)
    }
  }

  const loadMore = async () => {
    if (!list.data || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await trackingApi.matches(game.key, {
        eventId, limit: MATCHES_PAGE + 1, offset: list.data.items.length,
      })
      list.setData((prev) => prev && {
        items: appendMatches(prev.items, page.slice(0, MATCHES_PAGE)),
        more: page.length > MATCHES_PAGE,
      })
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setLoadingMore(false)
    }
  }

  const remove = async (match: TrackingMatch) => {
    if (!(await confirm({ message: t('tracking.deleteConfirm'), destructive: true }))) return
    setBusy(match.id)
    try {
      await trackingApi.deleteMatch(match.id)
      list.setData((prev) => prev && { ...prev, items: prev.items.filter((m) => m.id !== match.id) })
      onDeleted()
      push(t('tracking.deleted'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  if (list.error) return <LoadError message={list.error} onRetry={list.retry} />
  if (list.loading || !list.data) return <div className="h-32 bg-muted animate-pulse" />
  if (list.data.items.length === 0 && !list.data.more) return null

  return (
    <section className="border border-border bg-card">
      <p className="p-4 border-b border-border font-mono-label text-accent flex items-center gap-1.5">
        <Swords size={12} strokeWidth={1.5} /> {t('tracking.matchesTitle')}
      </p>
      <ul>
        {list.data.items.map((m) => (
          <MatchRow
            key={m.id}
            game={game}
            match={m}
            isAdmin={isAdmin}
            currentUserId={user?.id ?? null}
            busy={busy === m.id}
            onDelete={() => remove(m)}
            onSaveResult={(uid, payload) => savePlayerResult(m.id, uid, payload)}
          />
        ))}
      </ul>
      {list.data.more && (
        <div className="px-4 py-3 border-t border-border flex justify-center">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="px-3 py-1.5 border border-border font-mono-label text-xs text-muted-foreground hover:text-foreground hover:border-border-hover transition-colors disabled:opacity-50"
          >
            {loadingMore ? t('common.loading') : t('tracking.loadMore')}
          </button>
        </div>
      )}
    </section>
  )
}

function ResultTag({ result }: { result: NonNullable<TrackingMatchPlayer['result']> }) {
  const { t } = useTranslation()
  const colour = result === 'win' ? 'text-accent' : result === 'loss' ? 'text-red-400' : 'text-muted-foreground'
  return <span className={`font-mono-label text-[10px] ${colour}`}>{t(`tracking.result.${result}`)}</span>
}

function MatchRow({
  game, match, isAdmin, currentUserId, busy, onDelete, onSaveResult,
}: {
  game: TrackedGameInfo
  match: TrackingMatch
  isAdmin: boolean
  currentUserId: number | null
  busy: boolean
  onDelete: () => void
  onSaveResult: (
    userId: number,
    payload: { result: 'win' | 'loss' | 'draw' | null; stats: Record<string, number> },
  ) => Promise<void>
}) {
  const { t } = useTranslation()
  const text = useStatText(game)
  const teams = groupByTeam(match.players)
  const [editingUid, setEditingUid] = useState<number | null>(null)
  const [editResult, setEditResult] = useState<'win' | 'loss' | 'draw' | null>(null)
  const [editStats, setEditStats] = useState<Record<string, string>>({})

  const startEdit = (p: TrackingMatchPlayer) => {
    if (p.user_id === null) return
    setEditingUid(p.user_id)
    setEditResult(p.result)
    const initial: Record<string, string> = {}
    for (const s of game.stats) {
      initial[s.key] = p.stats[s.key] != null ? String(p.stats[s.key]) : ''
    }
    setEditStats(initial)
  }

  const submitEdit = async (e: React.FormEvent, uid: number) => {
    e.preventDefault()
    const parsed: Record<string, number> = {}
    for (const s of game.stats) {
      const raw = (editStats[s.key] ?? '').trim()
      if (!raw) continue
      const num = Number(raw.replace(',', '.'))
      if (Number.isFinite(num) && num >= 0) {
        parsed[s.key] = s.kind === 'int' ? Math.round(num) : num
      }
    }
    try {
      await onSaveResult(uid, { result: editResult, stats: parsed })
      setEditingUid(null)
    } catch {
      // toast already shown
    }
  }
  // A mode or map named in the translations (tracking.games.<game>.modes.<code>),
  // else its code as words for a game that asks for it (TRACKED_GAME_DISPLAY).
  const codeText = (kind: 'modes' | 'maps', code: string | null) => {
    if (!code) return null
    const key = codeLabelKey(game.key, kind, code)
    const fallback = codeFallback(game.key, code)
    return key ? t(key, { defaultValue: fallback }) : fallback
  }
  const title = [codeText('modes', match.mode), codeText('maps', match.map)].filter(Boolean).join(' · ') || game.name
  const meta = [
    match.played_at
      ? parseUtc(match.played_at).toLocaleString(text.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : null,
    match.duration_s != null ? formatStat(match.duration_s, 'duration') : null,
    match.category ? t(`tracking.games.${game.key}.categories.${match.category}`, { defaultValue: match.category }) : null,
    match.private ? t('tracking.private') : null,
  ].filter(Boolean).join(' · ')

  const statLine = (p: TrackingMatchPlayer) =>
    game.stats
      .filter((s) => p.stats[s.key] != null)
      .map((s) => `${text.label(s.key)} ${text.format(p.stats[s.key], s)}`)
      .join(' · ')

  return (
    <li className="px-4 py-3 border-b border-border last:border-0 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-foreground break-words">{title}</p>
          <p className="font-mono-label text-[10px] text-muted-foreground mt-0.5">
            {meta}
            {isAdmin && match.submitted_by && <> · {t('tracking.sentBy', { name: match.submitted_by })}</>}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={onDelete}
            disabled={busy}
            title={t('tracking.deleteMatch')}
            aria-label={t('tracking.deleteMatch')}
            className="flex-shrink-0 p-1 text-muted-foreground hover:text-red-400 disabled:opacity-50"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      <div className={`grid grid-cols-1 gap-2 ${teams.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {teams.map((team, i) => (
          <div key={team.team ?? 'none'} className="border border-border min-w-0">
            <p className="px-3 py-1.5 border-b border-border bg-muted flex items-center justify-between gap-2">
              <span className="font-mono-label text-[10px] text-muted-foreground">
                {team.team === null && teams.length === 1 ? t('tracking.players') : t('tracking.team', { n: i + 1 })}
              </span>
              {team.result && <ResultTag result={team.result} />}
            </p>
            <ul>
              {team.players.map((p, j) => {
                const line = statLine(p)
                const canEdit = game.stats.length > 0 && p.user_id !== null && (p.user_id === currentUserId || isAdmin)
                const isEditing = canEdit && editingUid === p.user_id
                return (
                  <li key={`${p.player_name}-${j}`} className="px-3 py-1.5 border-b border-border last:border-0 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      {p.user_id !== null ? (
                        <Link to={`/players/${p.user_id}`} className="text-sm font-bold text-foreground hover:text-accent truncate">
                          {p.username ?? p.player_name}
                        </Link>
                      ) : (
                        <span className="text-sm text-muted-foreground truncate" title={t('tracking.notLinked')}>{p.player_name}</span>
                      )}
                      <div className="flex items-center gap-2 flex-shrink-0">
                        {!team.result && p.result && <ResultTag result={p.result} />}
                        {canEdit && !isEditing && (
                          <button
                            type="button"
                            onClick={() => startEdit(p)}
                            disabled={busy}
                            title={t('tracking.editResult')}
                            aria-label={t('tracking.editResult')}
                            className="p-0.5 text-muted-foreground hover:text-accent transition-colors inline-flex items-center gap-1 font-mono-label text-[10px]"
                          >
                            <Pencil size={11} />
                            {!p.result && !line && <span>{t('tracking.editResult')}</span>}
                          </button>
                        )}
                      </div>
                    </div>
                    {p.pick && (
                      <p className="font-mono text-[11px] flex min-w-0">
                        <PickName game={game} pick={p.pick} info={p.pick_info} />
                      </p>
                    )}
                    {line && !isEditing && <p className="font-mono text-[11px] text-muted-foreground break-words">{line}</p>}
                    {isEditing && p.user_id !== null && (
                      <form onSubmit={(e) => submitEdit(e, p.user_id!)} className="mt-2 p-2.5 border border-border bg-background/70 space-y-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {(['win', 'loss', 'draw'] as const).map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setEditResult((prev) => (prev === r ? null : r))}
                              className={`px-2.5 py-1 border font-mono-label text-[10px] transition-colors ${
                                editResult === r
                                  ? 'border-accent bg-accent/15 text-accent'
                                  : 'border-border text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {t(`tracking.result.${r}`)}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {game.stats.map((s) => {
                            const inputId = `track-stat-${match.id}-${p.user_id}-${s.key}`
                            return (
                              <label key={s.key} htmlFor={inputId} className="block">
                                <span className="font-mono-label text-[9px] text-muted-foreground block mb-1">
                                  {text.label(s.key)}
                                </span>
                                <input
                                  id={inputId}
                                  type="number"
                                  min={0}
                                  step={s.kind === 'float' ? '0.1' : '1'}
                                  value={editStats[s.key] ?? ''}
                                  onChange={(e) => setEditStats((prev) => ({ ...prev, [s.key]: e.target.value }))}
                                  className="w-full h-8 px-2 bg-input border border-border text-xs text-foreground focus:border-accent outline-none tabular-nums"
                                />
                              </label>
                            )
                          })}
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingUid(null)}
                            className="px-2.5 py-1 font-mono-label text-[10px] text-muted-foreground hover:text-foreground"
                          >
                            {t('common.cancel')}
                          </button>
                          <button
                            type="submit"
                            disabled={busy}
                            className="px-3 py-1 border border-accent bg-accent text-accent-foreground font-mono-label text-[10px] hover:opacity-90 disabled:opacity-50"
                          >
                            {t('tracking.saveResult')}
                          </button>
                        </div>
                      </form>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </li>
  )
}
