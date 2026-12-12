import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Gamepad2, LayoutGrid, Maximize2, Percent, TrendingUp } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { trackingApi } from '../lib/api'
import { formatStat, statFormat, statLabelKey } from '../lib/trackedGames'
import {
  buildTrackedCurves, eventsWithMatches, trackedMatchesHaveResults,
  type CurveAxisMode, type CurveDataset, type CurveValueMode,
} from '../lib/statsCurves'
import type { LanEvent, TrackedGameInfo, TrackingMatch } from '../types'
import EvolutionChart from './ui/EvolutionChart'
import LoadError from './ui/LoadError'

const MAX_PAGES = 3
const PAGE_SIZE = 100

interface TrackedEvolutionPanelProps {
  game: TrackedGameInfo
  events: LanEvent[]
  initialEventId?: number
}

interface MetricOption {
  key: string
  label: string
  subtitle: string
  icon: typeof Percent
  formatValue: (v: number) => string
  formatDelta?: (v: number) => string
  fixedMin?: number
  fixedMax?: number
  supportsPerMatch?: boolean
}

export default function TrackedEvolutionPanel({ game, events, initialEventId }: TrackedEvolutionPanelProps) {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-GB'

  const [matches, setMatches] = useState<TrackingMatch[] | null>(null)
  const [error, setError] = useState(false)
  const [selectedEventIds, setSelectedEventIds] = useState<number[]>(() =>
    initialEventId != null ? [initialEventId] : [],
  )
  const [axisMode, setAxisMode] = useState<CurveAxisMode>('timeline')
  const [valueMode, setValueMode] = useState<CurveValueMode>('cumulative')
  const [gridView, setGridView] = useState(false)
  const [sharedVisible, setSharedVisible] = useState<Set<number> | null>(null)

  const loadMatches = async () => {
    setError(false)
    setMatches(null)
    try {
      const all: TrackingMatch[] = []
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const chunk = await trackingApi.matches(game.key, { limit: PAGE_SIZE, offset: page * PAGE_SIZE })
        all.push(...chunk)
        if (chunk.length < PAGE_SIZE) break
      }
      setMatches(all)
    } catch {
      setError(true)
    }
  }

  useEffect(() => {
    void loadMatches()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.key])

  const hasResults = useMemo(
    () => !!matches && (game.sort === 'win_rate' || trackedMatchesHaveResults(matches)),
    [game.sort, matches],
  )

  const metricOptions: MetricOption[] = useMemo(() => {
    const list: MetricOption[] = []
    if (hasResults) {
      list.push({
        key: 'winRate',
        label: t('statsCurves.metric.winRate'),
        subtitle: t('statsCurves.metricDesc.winRate'),
        icon: Percent,
        formatValue: (v) => `${Math.round(v)}%`,
        formatDelta: (v) => `${v.toFixed(1)}%`,
        fixedMin: 0,
        fixedMax: 100,
      })
    }
    list.push({
      key: 'games',
      label: t('statsCurves.metric.games'),
      subtitle: axisMode === 'byEvent' ? t('statsCurves.metricDesc.gamesByEvent') : t('statsCurves.metricDesc.games'),
      icon: Gamepad2,
      formatValue: (v) => String(Math.round(v)),
      fixedMin: 0,
    })
    for (const s of game.stats) {
      const label = t(statLabelKey(game.key, s.key), { defaultValue: s.key })
      const fmt = statFormat(game.key, s.key, s.kind)
      list.push({
        key: s.key,
        label,
        subtitle:
          axisMode === 'timeline' && valueMode === 'perMatch'
            ? t('statsCurves.metricDesc.genericPerMatch', { stat: label })
            : t('statsCurves.metricDesc.genericAvg', { stat: label }),
        icon: Activity,
        formatValue: (v) => formatStat(v, fmt, locale),
        fixedMin: 0,
        supportsPerMatch: true,
      })
    }
    return list
  }, [hasResults, game.key, game.stats, axisMode, valueMode, locale, t])

  const [metricKey, setMetricKey] = useState<string>('winRate')
  const currentMetric = metricOptions.find((m) => m.key === metricKey) ?? metricOptions[0]

  const availableEvents = useMemo(
    () => (matches ? eventsWithMatches(matches, events) : []),
    [matches, events],
  )

  const toggleEvent = (id: number) => {
    setSelectedEventIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const datasetsByKey = useMemo(() => {
    if (!matches) return null
    const map = new Map<string, CurveDataset>()
    const keysToBuild = gridView
      ? metricOptions.slice(0, 4).map((m) => m.key)
      : metricOptions.map((m) => m.key)
    for (const k of keysToBuild) {
      map.set(
        k,
        buildTrackedCurves({
          game,
          matches,
          events,
          selectedEventIds,
          metric: k,
          axisMode,
          valueMode,
          locale,
          offLanLabel: t('statsCurves.offLan'),
          winShort: t('statsCurves.winShort'),
          lossShort: t('statsCurves.lossShort'),
        }),
      )
    }
    return map
  }, [matches, gridView, metricOptions, game, events, selectedEventIds, axisMode, valueMode, locale, t])

  const activeDataset = datasetsByKey?.get(currentMetric.key) ?? null

  const defaultVisible = useMemo(() => {
    const series = activeDataset?.series ?? []
    const set = new Set<number>(series.slice(0, 5).map((s) => s.userId))
    if (user?.id && series.some((s) => s.userId === user.id)) set.add(user.id)
    return set
  }, [activeDataset, user?.id])

  const activeVisible = sharedVisible ?? defaultVisible

  const toggleUser = (uid: number) => {
    setSharedVisible((prev) => {
      const next = new Set(prev ?? defaultVisible)
      if (next.has(uid) && next.size > 1) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  const selectPreset = (preset: 'me' | 'top5' | 'all') => {
    const series = activeDataset?.series ?? []
    if (preset === 'me' && user?.id) setSharedVisible(new Set([user.id]))
    else if (preset === 'top5') setSharedVisible(new Set(series.slice(0, 5).map((s) => s.userId)))
    else setSharedVisible(new Set(series.map((s) => s.userId)))
  }

  if (error) {
    return <LoadError message={t('statsCurves.loadFailed')} onRetry={loadMatches} />
  }

  if (!matches || !datasetsByKey || !activeDataset) {
    return <div className="h-72 border border-border bg-card animate-pulse" />
  }

  const gridMetrics = metricOptions.slice(0, 4)
  const hasMe = !!user?.id && activeDataset.series.some((s) => s.userId === user.id)

  return (
    <div className="space-y-4">
      {/* Control deck */}
      <div className="border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono-label text-accent flex items-center gap-1.5">
            <TrendingUp size={12} strokeWidth={1.5} /> {t('statsCurves.trackedTitle', { game: game.name })}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex border border-border" role="group" aria-label={t('statsCurves.axisModeLabel')}>
              {(['timeline', 'byEvent'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAxisMode(mode)}
                  aria-pressed={axisMode === mode}
                  className={`px-2.5 py-1 font-mono-label text-[10px] transition-colors ${
                    axisMode === mode
                      ? 'bg-accent text-accent-foreground'
                      : 'bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(`statsCurves.axis.${mode}`)}
                </button>
              ))}
            </div>

            {axisMode === 'timeline' && (gridView || currentMetric.supportsPerMatch) && (
              <div className="inline-flex border border-border" role="group" aria-label={t('statsCurves.valueModeLabel')}>
                {(['cumulative', 'perMatch'] as const).map((vm) => (
                  <button
                    key={vm}
                    type="button"
                    onClick={() => setValueMode(vm)}
                    aria-pressed={valueMode === vm}
                    className={`px-2.5 py-1 font-mono-label text-[10px] transition-colors ${
                      valueMode === vm
                        ? 'bg-foreground text-background'
                        : 'bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t(`statsCurves.valueMode.${vm}`)}
                  </button>
                ))}
              </div>
            )}

            {gridMetrics.length >= 2 && (
              <button
                type="button"
                onClick={() => setGridView((v) => !v)}
                aria-pressed={gridView}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 border border-border font-mono-label text-[10px] text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
              >
                {gridView ? <Maximize2 size={11} /> : <LayoutGrid size={11} />}
                {gridView ? t('statsCurves.singleView') : t('statsCurves.gridView')}
              </button>
            )}
          </div>
        </div>

        {/* Multi-event scope selector */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('statsCurves.scopeMultiLabel')}>
          <span className="font-mono-label text-[10px] text-muted-foreground mr-1">
            {t('statsCurves.scopeEvents')}
          </span>
          <button
            type="button"
            onClick={() => setSelectedEventIds([])}
            aria-pressed={selectedEventIds.length === 0}
            className={`px-2.5 py-1 border font-mono-label text-[10px] transition-colors ${
              selectedEventIds.length === 0
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('tracking.scopeAll')}
          </button>
          {availableEvents.map((ev) => {
            const on = selectedEventIds.includes(ev.id)
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => toggleEvent(ev.id)}
                aria-pressed={on}
                className={`px-2.5 py-1 border font-mono-label text-[10px] transition-colors ${
                  on
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                {ev.title}
              </button>
            )
          })}
          {availableEvents.length > 1 && (
            <span className="font-mono-label text-[9px] text-muted-foreground/70 ml-1">
              {t('statsCurves.multiSelectHint')}
            </span>
          )}
        </div>
      </div>

      {/* Metric selector tabs */}
      {!gridView && (
        <div
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px bg-border border border-border"
          role="tablist"
        >
          {metricOptions.map((m) => {
            const Icon = m.icon
            const active = m.key === currentMetric.key
            const ds = datasetsByKey.get(m.key)
            const mine = user?.id ? ds?.series.find((s) => s.userId === user.id) : null
            const top = ds?.series.reduce(
              (best, cur) =>
                cur.latestValue != null && (best == null || cur.latestValue > (best.latestValue ?? -Infinity))
                  ? cur
                  : best,
              null as (NonNullable<typeof ds>['series'])[number] | null,
            )
            const preview = mine?.latestValue ?? top?.latestValue
            return (
              <button
                key={m.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMetricKey(m.key)}
                className={`p-3.5 text-left transition-colors flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-accent/15 text-foreground border-b-2 border-b-accent'
                    : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon size={14} strokeWidth={1.6} className={active ? 'text-accent flex-shrink-0' : 'flex-shrink-0'} />
                  <span className="font-bold text-xs sm:text-sm truncate">{m.label}</span>
                </div>
                {preview != null && (
                  <span className={`font-mono text-xs font-bold tabular-nums flex-shrink-0 ${active ? 'text-accent' : 'text-muted-foreground'}`}>
                    {m.formatValue(preview)}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Charts */}
      {gridView ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {gridMetrics.map((m) => {
              const ds = datasetsByKey.get(m.key)
              if (!ds) return null
              return (
                <EvolutionChart
                  key={m.key}
                  dataset={ds}
                  title={m.label}
                  subtitle={m.subtitle}
                  formatValue={m.formatValue}
                  formatDelta={m.formatDelta}
                  currentUserId={user?.id}
                  fixedMin={m.fixedMin}
                  fixedMax={m.fixedMax}
                  visibleIds={activeVisible}
                  compact
                />
              )
            })}
          </div>
          {activeDataset.series.length > 0 && (
            <div className="border border-border bg-card px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-label text-[10px] text-muted-foreground">
                  {t('statsCurves.playersLegend')}
                </span>
                <div className="flex items-center gap-1.5">
                  {hasMe && (
                    <button
                      type="button"
                      onClick={() => selectPreset('me')}
                      className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-accent hover:border-accent"
                    >
                      {t('statsCurves.presetMe')}
                    </button>
                  )}
                  {activeDataset.series.length > 5 && (
                    <button
                      type="button"
                      onClick={() => selectPreset('top5')}
                      className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground"
                    >
                      {t('statsCurves.presetTop5')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => selectPreset('all')}
                    className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground"
                  >
                    {t('statsCurves.presetAll')}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeDataset.series.map((s) => {
                  const on = activeVisible.has(s.userId)
                  return (
                    <button
                      key={s.userId}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleUser(s.userId)}
                      className={`inline-flex items-center gap-2 px-2.5 py-1 border text-xs transition-colors ${
                        on
                          ? 'border-border bg-background text-foreground hover:border-accent'
                          : 'border-border/50 text-muted-foreground/50'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 flex-shrink-0"
                        style={{ backgroundColor: on ? s.color : 'transparent', border: `1.5px solid ${s.color}` }}
                      />
                      <span className="font-bold">{s.username}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <EvolutionChart
          dataset={activeDataset}
          title={currentMetric.label}
          subtitle={currentMetric.subtitle}
          formatValue={currentMetric.formatValue}
          formatDelta={currentMetric.formatDelta}
          currentUserId={user?.id}
          fixedMin={currentMetric.fixedMin}
          fixedMax={currentMetric.fixedMax}
          visibleIds={activeVisible}
          onToggleUser={toggleUser}
          onSelectPreset={selectPreset}
        />
      )}
    </div>
  )
}
