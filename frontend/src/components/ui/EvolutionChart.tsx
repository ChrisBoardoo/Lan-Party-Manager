import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TrendingDown, TrendingUp } from 'lucide-react'
import type { CurveDataset, CurveSeries } from '../../lib/statsCurves'

/** Monotonic cubic spline (Fritsch-Carlson) so curves look SC2-smooth
 *  without ever overshooting above 100% or below 0%. */
function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`
  }

  const n = pts.length
  const dx: number[] = []
  const dy: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(pts[i + 1].x - pts[i].x)
    dy.push(pts[i + 1].y - pts[i].y)
    m.push(dx[i] !== 0 ? dy[i] / dx[i] : 0)
  }

  const tangents: number[] = new Array(n).fill(0)
  tangents[0] = m[0]
  tangents[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2
    }
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (m[i] === 0) {
      tangents[i] = 0
      tangents[i + 1] = 0
    } else {
      const a = tangents[i] / m[i]
      const b = tangents[i + 1] / m[i]
      const sq = a * a + b * b
      if (sq > 9) {
        const tau = 3 / Math.sqrt(sq)
        tangents[i] = tau * a * m[i]
        tangents[i + 1] = tau * b * m[i]
      }
    }
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3
    const cx1 = pts[i].x + h
    const cy1 = pts[i].y + tangents[i] * h
    const cx2 = pts[i + 1].x - h
    const cy2 = pts[i + 1].y - tangents[i + 1] * h
    d += ` C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`
  }
  return d
}

function niceDomain(minVal: number, maxVal: number, fixedMin?: number, fixedMax?: number): [number, number] {
  const lo = fixedMin != null ? fixedMin : Math.min(0, minVal)
  let hi = fixedMax != null ? fixedMax : maxVal
  if (hi <= lo) hi = lo + 1
  if (fixedMax == null) {
    const pad = (hi - lo) * 0.12
    hi += pad
  }
  return [lo, hi]
}

export interface EvolutionChartProps {
  dataset: CurveDataset
  title: string
  subtitle?: string
  formatValue: (v: number) => string
  formatDelta?: (delta: number) => string
  currentUserId?: number
  fixedMin?: number
  fixedMax?: number
  /** Compact mode (used inside 2×2 overview grid): hides KPI strip and legend controls. */
  compact?: boolean
  /** Externally controlled visible user IDs (optional — syncs all 4 charts in 2×2 grid). */
  visibleIds?: Set<number>
  onToggleUser?: (userId: number) => void
  onSelectPreset?: (preset: 'me' | 'top5' | 'all') => void
  emptyLabel?: string
}

const VB_W = 860
const VB_H = 310
const PAD_L = 56
const PAD_R = 20
const PAD_T = 26
const PAD_B = 38

export default function EvolutionChart({
  dataset,
  title,
  subtitle,
  formatValue,
  formatDelta,
  currentUserId,
  fixedMin,
  fixedMax,
  compact = false,
  visibleIds: externalVisibleIds,
  onToggleUser,
  onSelectPreset,
  emptyLabel,
}: EvolutionChartProps) {
  const { t } = useTranslation()
  const gradPrefix = useId().replace(/:/g, '')
  const svgRef = useRef<SVGSVGElement | null>(null)

  const [internalVisible, setInternalVisible] = useState<Set<number> | null>(null)
  const [hoveredUser, setHoveredUser] = useState<number | null>(null)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  // Default visibility: top 5 players + always include current user if present.
  const defaultVisible = useMemo(() => {
    const set = new Set<number>(dataset.series.slice(0, 5).map((s) => s.userId))
    if (currentUserId && dataset.series.some((s) => s.userId === currentUserId)) {
      set.add(currentUserId)
    }
    return set
  }, [dataset.series, currentUserId])

  const activeVisible = externalVisibleIds ?? internalVisible ?? defaultVisible
  const visibleSeries = useMemo(
    () => dataset.series.filter((s) => activeVisible.has(s.userId)),
    [dataset.series, activeVisible],
  )

  const toggleUser = (uid: number) => {
    if (onToggleUser) {
      onToggleUser(uid)
      return
    }
    setInternalVisible((prev) => {
      const next = new Set(prev ?? defaultVisible)
      if (next.has(uid) && next.size > 1) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  const applyPreset = (preset: 'me' | 'top5' | 'all') => {
    if (onSelectPreset) {
      onSelectPreset(preset)
      return
    }
    if (preset === 'me' && currentUserId) {
      setInternalVisible(new Set([currentUserId]))
    } else if (preset === 'top5') {
      setInternalVisible(new Set(dataset.series.slice(0, 5).map((s) => s.userId)))
    } else {
      setInternalVisible(new Set(dataset.series.map((s) => s.userId)))
    }
  }

  const plotW = VB_W - PAD_L - PAD_R
  const plotH = VB_H - PAD_T - PAD_B
  const count = dataset.labels.length

  const { yMin, yMax, yTicks } = useMemo(() => {
    let minV = Infinity
    let maxV = -Infinity
    for (const s of visibleSeries) {
      for (const p of s.points) {
        if (p.value == null) continue
        if (p.value < minV) minV = p.value
        if (p.value > maxV) maxV = p.value
      }
    }
    if (dataset.referenceLine) {
      minV = Math.min(minV, dataset.referenceLine.value)
      maxV = Math.max(maxV, dataset.referenceLine.value)
    }
    if (!Number.isFinite(minV)) {
      minV = 0
      maxV = 1
    }
    const [lo, hi] = niceDomain(minV, maxV, fixedMin, fixedMax)
    const steps = 4
    const ticks: number[] = []
    for (let i = 0; i <= steps; i += 1) {
      ticks.push(lo + ((hi - lo) * i) / steps)
    }
    return { yMin: lo, yMax: hi, yTicks: ticks }
  }, [visibleSeries, dataset.referenceLine, fixedMin, fixedMax])

  const xOf = (i: number) => (count <= 1 ? PAD_L + plotW / 2 : PAD_L + (i / (count - 1)) * plotW)
  const yOf = (v: number) => PAD_T + plotH - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * plotH

  // Compute summary KPIs across visible series.
  const kpis = useMemo(() => {
    let leader: CurveSeries | null = null
    let peak: { value: number; username: string; color: string } | null = null
    for (const s of visibleSeries) {
      if (s.latestValue != null && (!leader || s.latestValue > (leader.latestValue ?? -Infinity))) {
        leader = s
      }
      if (s.peakValue != null && (!peak || s.peakValue > peak.value)) {
        peak = { value: s.peakValue, username: s.username, color: s.color }
      }
    }
    const mine = currentUserId ? dataset.series.find((s) => s.userId === currentUserId) ?? null : null
    const myDelta =
      mine && mine.latestValue != null && mine.firstValue != null && mine.points.filter((p) => p.active).length >= 2
        ? mine.latestValue - mine.firstValue
        : null
    return { leader, peak, mine, myDelta }
  }, [visibleSeries, dataset.series, currentUserId])

  const handlePointer = (clientX: number) => {
    if (!svgRef.current || count === 0) return
    const rect = svgRef.current.getBoundingClientRect()
    if (rect.width <= 0) return
    const relX = ((clientX - rect.left) / rect.width) * VB_W
    const ratio = Math.max(0, Math.min(1, (relX - PAD_L) / plotW))
    const idx = count <= 1 ? 0 : Math.round(ratio * (count - 1))
    setHoverIdx(idx)
  }

  // Pick evenly spaced X-axis labels so they never overlap.
  const xTickIndices = useMemo(() => {
    if (count === 0) return []
    const maxTicks = compact ? 5 : 8
    if (count <= maxTicks) return Array.from({ length: count }, (_, i) => i)
    const step = (count - 1) / (maxTicks - 1)
    return Array.from({ length: maxTicks }, (_, k) => Math.round(k * step))
  }, [count, compact])

  const hoverRows = useMemo(() => {
    if (hoverIdx == null || hoverIdx < 0 || hoverIdx >= count) return []
    return visibleSeries
      .map((s) => ({ series: s, point: s.points[hoverIdx] }))
      .filter((row) => row.point && row.point.value != null)
      .sort((a, b) => (b.point.value ?? -Infinity) - (a.point.value ?? -Infinity))
  }, [hoverIdx, count, visibleSeries])

  const hasMe = !!currentUserId && dataset.series.some((s) => s.userId === currentUserId)

  // Highlighted area fill: hovered player, or single visible player, or top player when <= 2 series.
  const areaUserId = hoveredUser ?? (visibleSeries.length === 1 ? visibleSeries[0].userId : null)

  return (
    <div className="border border-border bg-card">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 className="font-black text-sm sm:text-base tracking-tight text-foreground truncate">{title}</h4>
          {subtitle && (
            <p className="font-mono-label text-[10px] text-muted-foreground mt-0.5 truncate">{subtitle}</p>
          )}
        </div>
        <span className="font-mono-label text-[10px] text-muted-foreground tabular-nums">
          {t('statsCurves.matchesAnalyzed', { count: dataset.matchCount })}
        </span>
      </div>

      {/* KPI Strip (full mode only) */}
      {!compact && dataset.series.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-border border-b border-border">
          <div className="bg-background/60 px-4 py-3 min-w-0">
            <p className="font-mono-label text-[10px] text-muted-foreground">{t('statsCurves.kpiLeader')}</p>
            {kpis.leader && kpis.leader.latestValue != null ? (
              <>
                <p className="text-xl font-black tracking-tight text-foreground tabular-nums mt-0.5">
                  {formatValue(kpis.leader.latestValue)}
                </p>
                <p className="text-xs text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 flex-shrink-0" style={{ backgroundColor: kpis.leader.color }} />
                  <span className="truncate">{kpis.leader.username}</span>
                </p>
              </>
            ) : (
              <p className="text-xl font-black text-muted-foreground mt-0.5">—</p>
            )}
          </div>

          <div className="bg-background/60 px-4 py-3 min-w-0">
            <p className="font-mono-label text-[10px] text-muted-foreground">{t('statsCurves.kpiMine')}</p>
            {kpis.mine && kpis.mine.latestValue != null ? (
              <>
                <p className="text-xl font-black tracking-tight text-accent tabular-nums mt-0.5">
                  {formatValue(kpis.mine.latestValue)}
                </p>
                <p className="font-mono-label text-[10px] mt-0.5 flex items-center gap-1">
                  {kpis.myDelta != null ? (
                    <span className={kpis.myDelta >= 0 ? 'text-green-400 flex items-center gap-1' : 'text-red-400 flex items-center gap-1'}>
                      {kpis.myDelta >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                      {kpis.myDelta >= 0 ? '+' : ''}
                      {formatDelta ? formatDelta(kpis.myDelta) : formatValue(kpis.myDelta)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{t('statsCurves.kpiStart')}</span>
                  )}
                </p>
              </>
            ) : (
              <p className="text-xl font-black text-muted-foreground mt-0.5">—</p>
            )}
          </div>

          <div className="bg-background/60 px-4 py-3 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <p className="font-mono-label text-[10px] text-muted-foreground">{t('statsCurves.kpiPeak')}</p>
              {dataset.minPeakGames != null && (
                <span className="font-mono text-[9px] text-muted-foreground/80">
                  {t('statsCurves.minMatchesHint', { count: dataset.minPeakGames })}
                </span>
              )}
            </div>
            {kpis.peak ? (
              <>
                <p className="text-xl font-black tracking-tight text-foreground tabular-nums mt-0.5">
                  {formatValue(kpis.peak.value)}
                </p>
                <p className="text-xs text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 flex-shrink-0" style={{ backgroundColor: kpis.peak.color }} />
                  <span className="truncate">{kpis.peak.username}</span>
                </p>
              </>
            ) : (
              <p className="text-xl font-black text-muted-foreground mt-0.5">—</p>
            )}
          </div>

          <div className="bg-background/60 px-4 py-3 min-w-0">
            <p className="font-mono-label text-[10px] text-muted-foreground">{t('statsCurves.kpiCrew')}</p>
            <p className="text-xl font-black tracking-tight text-foreground tabular-nums mt-0.5">
              {visibleSeries.length}/{dataset.series.length}
            </p>
            <p className="font-mono-label text-[10px] text-muted-foreground mt-0.5">
              {t('statsCurves.pointsCount', { count })}
            </p>
          </div>
        </div>
      )}

      {/* Plot area */}
      {count === 0 || visibleSeries.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <p className="font-mono-label text-muted-foreground">
            {emptyLabel ?? t('statsCurves.empty')}
          </p>
        </div>
      ) : (
        <div className="relative bg-background/70 px-2 sm:px-4 pt-3 pb-2 select-none">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="w-full h-auto overflow-visible touch-pan-y"
            role="img"
            aria-label={title}
            onPointerMove={(e) => handlePointer(e.clientX)}
            onPointerDown={(e) => handlePointer(e.clientX)}
            onPointerLeave={() => setHoverIdx(null)}
          >
            <defs>
              {visibleSeries.map((s) => (
                <linearGradient
                  key={s.userId}
                  id={`${gradPrefix}-g-${s.userId}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
                </linearGradient>
              ))}
            </defs>

            {/* Horizontal grid lines + Y ticks */}
            {yTicks.map((tv, i) => {
              const y = yOf(tv)
              return (
                <g key={i}>
                  <line
                    x1={PAD_L}
                    x2={VB_W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="#242424"
                    strokeDasharray={i === 0 ? undefined : '3 4'}
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_L - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#888888"
                    fontSize={10}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {formatValue(tv)}
                  </text>
                </g>
              )
            })}

            {/* Optional horizontal reference line (e.g., 50% Winrate) */}
            {dataset.referenceLine && (
              <g>
                <line
                  x1={PAD_L}
                  x2={VB_W - PAD_R}
                  y1={yOf(dataset.referenceLine.value)}
                  y2={yOf(dataset.referenceLine.value)}
                  stroke="#FF3D00"
                  strokeOpacity={0.45}
                  strokeDasharray="6 4"
                  strokeWidth={1.2}
                />
                <text
                  x={VB_W - PAD_R - 4}
                  y={yOf(dataset.referenceLine.value) - 5}
                  textAnchor="end"
                  fill="#FF3D00"
                  fillOpacity={0.8}
                  fontSize={9}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {dataset.referenceLine.label}
                </text>
              </g>
            )}

            {/* Vertical LAN boundary markers in multi-event timeline mode */}
            {dataset.boundaries.map((b) => {
              const bx = xOf(b.index)
              return (
                <g key={`${b.index}-${b.label}`}>
                  <line
                    x1={bx}
                    x2={bx}
                    y1={PAD_T}
                    y2={PAD_T + plotH}
                    stroke="#FF3D00"
                    strokeOpacity={0.3}
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                  <text
                    x={Math.min(bx + 4, VB_W - PAD_R - 60)}
                    y={PAD_T - 8}
                    fill="#A3A3A3"
                    fontSize={9}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {b.label.slice(0, 18)}
                  </text>
                </g>
              )
            })}

            {/* Series curves (split into contiguous non-null segments) */}
            {visibleSeries.map((s) => {
              const segments: { x: number; y: number; active: boolean; idx: number }[][] = []
              let cur: { x: number; y: number; active: boolean; idx: number }[] = []
              s.points.forEach((pt, idx) => {
                if (pt.value == null) {
                  if (cur.length > 0) {
                    segments.push(cur)
                    cur = []
                  }
                  return
                }
                cur.push({ x: xOf(idx), y: yOf(pt.value), active: pt.active, idx })
              })
              if (cur.length > 0) segments.push(cur)

              const isHighlighted = hoveredUser === s.userId
              const isDimmed = hoveredUser != null && hoveredUser !== s.userId
              const strokeOpacity = isDimmed ? 0.18 : 1
              const strokeWidth = isHighlighted ? 3 : visibleSeries.length === 1 ? 2.6 : 2
              const showArea = areaUserId === s.userId

              return (
                <g key={s.userId}>
                  {segments.map((seg, si) => {
                    const linePath = buildSmoothPath(seg)
                    const areaPath =
                      showArea && seg.length >= 2
                        ? `${linePath} L ${seg[seg.length - 1].x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} L ${seg[0].x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} Z`
                        : null
                    return (
                      <g key={si}>
                        {areaPath && (
                          <path
                            d={areaPath}
                            fill={`url(#${gradPrefix}-g-${s.userId})`}
                            pointerEvents="none"
                          />
                        )}
                        <path
                          d={linePath}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={strokeWidth}
                          strokeOpacity={strokeOpacity}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          pointerEvents="none"
                        />
                        {/* Render dots for small datasets or isolated single points */}
                        {(count <= 24 || seg.length === 1) &&
                          seg.filter((p) => p.active).map((p) => {
                            const cal = Boolean(s.points[p.idx]?.calibrating)
                            return (
                              <circle
                                key={p.idx}
                                cx={p.x}
                                cy={p.y}
                                r={seg.length === 1 ? 4 : isHighlighted ? 3.5 : 2.5}
                                fill={cal ? '#0A0A0A' : s.color}
                                fillOpacity={strokeOpacity}
                                stroke={cal ? s.color : '#0A0A0A'}
                                strokeWidth={cal ? 1.5 : 1}
                                pointerEvents="none"
                              />
                            )
                          })}
                      </g>
                    )
                  })}
                </g>
              )
            })}

            {/* Hover vertical crosshair + active point rings */}
            {hoverIdx != null && hoverIdx < count && (
              <g pointerEvents="none">
                <line
                  x1={xOf(hoverIdx)}
                  x2={xOf(hoverIdx)}
                  y1={PAD_T}
                  y2={PAD_T + plotH}
                  stroke="#FFFFFF"
                  strokeOpacity={0.35}
                  strokeWidth={1}
                />
                {hoverRows.map(({ series: s, point }) => (
                  <circle
                    key={s.userId}
                    cx={xOf(hoverIdx)}
                    cy={yOf(point.value!)}
                    r={point.active ? 5 : 3.5}
                    fill={s.color}
                    stroke="#0A0A0A"
                    strokeWidth={1.5}
                  />
                ))}
              </g>
            )}

            {/* X-axis tick labels */}
            {xTickIndices.map((idx) => (
              <text
                key={idx}
                x={xOf(idx)}
                y={VB_H - 12}
                textAnchor={idx === 0 ? 'start' : idx === count - 1 ? 'end' : 'middle'}
                fill="#888888"
                fontSize={10}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {dataset.labels[idx].length > 14 ? `${dataset.labels[idx].slice(0, 13)}…` : dataset.labels[idx]}
              </text>
            ))}
          </svg>

          {/* Floating SC2 HUD tooltip */}
          {hoverIdx != null && hoverRows.length > 0 && (
            <div
              className={`pointer-events-none absolute top-4 z-20 w-56 sm:w-64 bg-card/95 backdrop-blur-sm border border-accent/60 p-3 shadow-2xl ${
                hoverIdx > count / 2 ? 'left-4 sm:left-16' : 'right-4 sm:right-6'
              }`}
            >
              <div className="border-b border-border pb-1.5 mb-2">
                <p className="font-mono-label text-[10px] text-accent truncate">
                  {dataset.labels[hoverIdx]}
                </p>
                {dataset.sublabels[hoverIdx] && (
                  <p className="font-mono-label text-[9px] text-muted-foreground truncate">
                    {dataset.sublabels[hoverIdx]}
                  </p>
                )}
              </div>
              <ul className="space-y-1">
                {hoverRows.slice(0, 8).map(({ series: s, point }) => (
                  <li key={s.userId} className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 flex-shrink-0"
                        style={{ backgroundColor: s.color, opacity: point.active ? 1 : 0.45 }}
                      />
                      <span className={`truncate ${point.active ? 'font-bold text-foreground' : 'text-muted-foreground'}`}>
                        {s.username}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 flex-shrink-0 font-mono tabular-nums">
                      {point.detail && (
                        <span className="text-[10px] text-muted-foreground hidden sm:inline truncate max-w-[78px]">
                          {point.detail}
                        </span>
                      )}
                      {point.calibrating && (
                        <span className="text-[9px] text-muted-foreground/75 hidden sm:inline">
                          ({t('statsCurves.calibrating')})
                        </span>
                      )}
                      <span className={`font-bold ${point.calibrating ? 'text-muted-foreground' : 'text-foreground'}`}>
                        {formatValue(point.value!)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Interactive Crew Legend */}
      {!compact && dataset.series.length > 0 && (
        <div className="px-4 py-3 border-t border-border bg-card/80 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-label text-[10px] text-muted-foreground">
              {t('statsCurves.playersLegend')}
            </span>
            <div className="flex items-center gap-1.5">
              {hasMe && (
                <button
                  type="button"
                  onClick={() => applyPreset('me')}
                  className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-colors"
                >
                  {t('statsCurves.presetMe')}
                </button>
              )}
              {dataset.series.length > 5 && (
                <button
                  type="button"
                  onClick={() => applyPreset('top5')}
                  className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
                >
                  {t('statsCurves.presetTop5')}
                </button>
              )}
              <button
                type="button"
                onClick={() => applyPreset('all')}
                className="font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
              >
                {t('statsCurves.presetAll')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {dataset.series.map((s) => {
              const on = activeVisible.has(s.userId)
              return (
                <button
                  key={s.userId}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleUser(s.userId)}
                  onMouseEnter={() => on && setHoveredUser(s.userId)}
                  onMouseLeave={() => setHoveredUser(null)}
                  className={`inline-flex items-center gap-2 px-2.5 py-1 border text-xs transition-all ${
                    on
                      ? 'border-border bg-background text-foreground hover:border-accent'
                      : 'border-border/50 bg-transparent text-muted-foreground/50 hover:text-muted-foreground'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 flex-shrink-0"
                    style={{ backgroundColor: on ? s.color : 'transparent', border: `1.5px solid ${s.color}` }}
                  />
                  <span className="font-bold truncate max-w-[110px]">{s.username}</span>
                  {s.latestValue != null && (
                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {formatValue(s.latestValue)}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
