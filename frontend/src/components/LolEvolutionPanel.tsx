import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Flame, Gamepad2, LayoutGrid, Maximize2, Percent, Swords, TrendingUp } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { lolApi } from '../lib/api'
import { formatDamage, formatOneDecimal } from '../lib/lolStats'
import {
  buildLolCurves, eventsWithMatches,
  type CurveAxisMode, type CurveValueMode, type LolMetricKey,
} from '../lib/statsCurves'
import type { LanEvent, LolCategory, LolMatch } from '../types'
import EvolutionChart from './ui/EvolutionChart'
import LoadError from './ui/LoadError'

const CATEGORIES: LolCategory[] = ['custom', 'aram', 'aram_chaos', 'matchmade']

interface LolEvolutionPanelProps {
  events: LanEvent[]
  /** Initial LAN filter inherited from the parent tab (undefined = Global). */
  initialEventId?: number
}

export default function LolEvolutionPanel({ events, initialEventId }: LolEvolutionPanelProps) {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-GB'

  const [matches, setMatches] = useState<LolMatch[] | null>(null)
  const [error, setError] = useState(false)
  const [selectedEventIds, setSelectedEventIds] = useState<number[]>(() =>
    initialEventId != null ? [initialEventId] : [],
  )
  const [category, setCategory] = useState<LolCategory | null>(null)
  const [metric, setMetric] = useState<LolMetricKey>('winRate')
  const [axisMode, setAxisMode] = useState<CurveAxisMode>('timeline')
  const [valueMode, setValueMode] = useState<CurveValueMode>('cumulative')
  const [gridView, setGridView] = useState(false)
  const [sharedVisible, setSharedVisible] = useState<Set<number> | null>(null)

  const loadMatches = () => {
    setError(false)
    lolApi
      .matches()
      .then(setMatches)
      .catch(() => setError(true))
  }

  useEffect(() => {
    loadMatches()
  }, [])

  const availableEvents = useMemo(
    () => (matches ? eventsWithMatches(matches, events) : []),
    [matches, events],
  )

  const toggleEvent = (id: number) => {
    setSelectedEventIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const commonOpts = useMemo(
    () => ({
      matches: matches ?? [],
      events,
      selectedEventIds,
      category,
      axisMode,
      valueMode,
      locale,
      offLanLabel: t('statsCurves.offLan'),
      winShort: t('statsCurves.winShort'),
      lossShort: t('statsCurves.lossShort'),
    }),
    [matches, events, selectedEventIds, category, axisMode, valueMode, locale, t],
  )

  const datasets = useMemo(() => {
    if (!matches) return null
    return {
      winRate: buildLolCurves({ ...commonOpts, metric: 'winRate' }),
      games: buildLolCurves({ ...commonOpts, metric: 'games' }),
      damage: buildLolCurves({ ...commonOpts, metric: 'damage' }),
      kda: buildLolCurves({ ...commonOpts, metric: 'kda' }),
    }
  }, [matches, commonOpts])

  const defaultVisible = useMemo(() => {
    const series = datasets?.games.series ?? []
    const set = new Set<number>(series.slice(0, 5).map((s) => s.userId))
    if (user?.id && series.some((s) => s.userId === user.id)) set.add(user.id)
    return set
  }, [datasets, user?.id])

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
    const series = datasets?.games.series ?? []
    if (preset === 'me' && user?.id) setSharedVisible(new Set([user.id]))
    else if (preset === 'top5') setSharedVisible(new Set(series.slice(0, 5).map((s) => s.userId)))
    else setSharedVisible(new Set(series.map((s) => s.userId)))
  }

  const metricMeta: Record<LolMetricKey, {
    label: string
    subtitle: string
    icon: typeof Percent
    formatValue: (v: number) => string
    formatDelta?: (v: number) => string
    fixedMin?: number
    fixedMax?: number
    supportsPerMatch?: boolean
  }> = {
    winRate: {
      label: t('statsCurves.metric.winRate'),
      subtitle: t('statsCurves.metricDesc.winRate'),
      icon: Percent,
      formatValue: (v) => `${Math.round(v)}%`,
      formatDelta: (v) => `${v.toFixed(1)}%`,
      fixedMin: 0,
      fixedMax: 100,
    },
    games: {
      label: t('statsCurves.metric.games'),
      subtitle: axisMode === 'byEvent' ? t('statsCurves.metricDesc.gamesByEvent') : t('statsCurves.metricDesc.games'),
      icon: Gamepad2,
      formatValue: (v) => String(Math.round(v)),
      fixedMin: 0,
    },
    damage: {
      label: t('statsCurves.metric.damage'),
      subtitle:
        axisMode === 'timeline' && valueMode === 'perMatch'
          ? t('statsCurves.metricDesc.damagePerMatch')
          : t('statsCurves.metricDesc.damage'),
      icon: Flame,
      formatValue: (v) => formatDamage(v),
      fixedMin: 0,
      supportsPerMatch: true,
    },
    kda: {
      label: t('statsCurves.metric.kda'),
      subtitle:
        axisMode === 'timeline' && valueMode === 'perMatch'
          ? t('statsCurves.metricDesc.kdaPerMatch')
          : t('statsCurves.metricDesc.kda'),
      icon: Swords,
      formatValue: (v) => formatOneDecimal(v),
      fixedMin: 0,
      supportsPerMatch: true,
    },
  }

  if (error) {
    return <LoadError message={t('statsCurves.loadFailed')} onRetry={loadMatches} />
  }

  if (!matches || !datasets) {
    return <div className="h-72 border border-border bg-card animate-pulse" />
  }

  const currentMeta = metricMeta[metric]
  const activeSeries = datasets[metric].series
  const hasMe = !!user?.id && activeSeries.some((s) => s.userId === user.id)

  return (
    <div className="space-y-4">
      {/* Control deck: Multi-LAN scope, Category, Axis & View Mode */}
      <div className="border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono-label text-accent flex items-center gap-1.5">
            <TrendingUp size={12} strokeWidth={1.5} /> {t('statsCurves.lolTitle')}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Axis toggle: Timeline vs By LAN */}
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

            {/* Value mode toggle (Cumulative avg vs Per-match) for Damage/KDA in timeline */}
            {axisMode === 'timeline' && (gridView || currentMeta.supportsPerMatch) && (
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

            {/* Single focus vs 2x2 SC2 Grid */}
            <button
              type="button"
              onClick={() => setGridView((v) => !v)}
              aria-pressed={gridView}
              className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 border border-border font-mono-label text-[10px] text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
            >
              {gridView ? <Maximize2 size={11} /> : <LayoutGrid size={11} />}
              {gridView ? t('statsCurves.singleView') : t('statsCurves.gridView')}
            </button>
          </div>
        </div>

        {/* Multi-event scope selector (Global or 1..N LANs) */}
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
            {t('tournaments.stats.scopeGlobal')}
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

        {/* LoL Category filter */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('games.lol.title')}>
          {[null, ...CATEGORIES].map((c) => (
            <button
              key={c ?? 'all'}
              type="button"
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className={`px-2.5 py-1 border font-mono-label text-[10px] transition-colors ${
                category === c
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(`games.lol.category.${c ?? 'all'}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Metric selector (when not in 2×2 overview grid) */}
      {!gridView && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-border border border-border" role="tablist">
          {(['winRate', 'games', 'damage', 'kda'] as LolMetricKey[]).map((key) => {
            const meta = metricMeta[key]
            const Icon = meta.icon
            const active = metric === key
            const mine = user?.id ? datasets[key].series.find((s) => s.userId === user.id) : null
            const top = datasets[key].series.reduce(
              (best, cur) =>
                cur.latestValue != null && (best == null || cur.latestValue > (best.latestValue ?? -Infinity))
                  ? cur
                  : best,
              null as (typeof datasets.winRate.series)[number] | null,
            )
            const preview = mine?.latestValue ?? top?.latestValue
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMetric(key)}
                className={`p-3.5 text-left transition-colors flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-accent/15 text-foreground border-b-2 border-b-accent'
                    : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon size={14} strokeWidth={1.6} className={active ? 'text-accent flex-shrink-0' : 'flex-shrink-0'} />
                  <span className="font-bold text-xs sm:text-sm truncate">{meta.label}</span>
                </div>
                {preview != null && (
                  <span className={`font-mono text-xs font-bold tabular-nums flex-shrink-0 ${active ? 'text-accent' : 'text-muted-foreground'}`}>
                    {meta.formatValue(preview)}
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
            {(['winRate', 'games', 'damage', 'kda'] as LolMetricKey[]).map((key) => {
              const meta = metricMeta[key]
              return (
                <EvolutionChart
                  key={key}
                  dataset={datasets[key]}
                  title={meta.label}
                  subtitle={meta.subtitle}
                  formatValue={meta.formatValue}
                  formatDelta={meta.formatDelta}
                  currentUserId={user?.id}
                  fixedMin={meta.fixedMin}
                  fixedMax={meta.fixedMax}
                  visibleIds={activeVisible}
                  compact
                />
              )
            })}
          </div>
          {/* Shared crew legend under the 2×2 grid */}
          {activeSeries.length > 0 && (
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
                  {activeSeries.length > 5 && (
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
                {activeSeries.map((s) => {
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
          dataset={datasets[metric]}
          title={currentMeta.label}
          subtitle={currentMeta.subtitle}
          formatValue={currentMeta.formatValue}
          formatDelta={currentMeta.formatDelta}
          currentUserId={user?.id}
          fixedMin={currentMeta.fixedMin}
          fixedMax={currentMeta.fixedMax}
          visibleIds={activeVisible}
          onToggleUser={toggleUser}
          onSelectPreset={selectPreset}
        />
      )}
    </div>
  )
}
