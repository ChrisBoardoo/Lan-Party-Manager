import type { LanEvent, LolCategory, LolMatch, TrackedGameInfo, TrackingMatch } from '../types'
import { parseUtc } from './formatDate'

/** High-contrast StarCraft II–inspired dark-theme palette for crew series. */
export const CURVE_PALETTE = [
  '#FF3D00', // LPM Orange
  '#38BDF8', // Cyan
  '#22C55E', // Emerald
  '#FACC15', // Amber Gold
  '#C084FC', // Violet
  '#FB7185', // Rose
  '#2DD4BF', // Teal
  '#F97316', // Solar Orange
  '#818CF8', // Indigo
  '#A3E635', // Lime
] as const

export type CurveAxisMode = 'timeline' | 'byEvent'
export type CurveValueMode = 'cumulative' | 'perMatch'

export type LolMetricKey = 'winRate' | 'games' | 'damage' | 'kda'

/** Minimum matches before a cumulative rate/average counts toward Peak (avoids
 *  1-0 = 100% winrate or 0-death first-match KDA distorting the Peak KPI). */
export const MIN_STABLE_GAMES = 3

export interface CurvePoint {
  /** Y-axis value (null = player had not started yet or didn't play in perMatch/byEvent mode). */
  value: number | null
  /** True when the player actually participated in this step (vs carrying cumulative state). */
  active: boolean
  /** True while the sample size is still under MIN_STABLE_GAMES (shown on curve, excluded from Peak). */
  calibrating?: boolean
  /** Optional short detail shown in tooltip (e.g. "12V–5D", "Ahri · 14/2/8"). */
  detail?: string
}

export interface CurveSeries {
  userId: number
  username: string
  color: string
  /** Total matches played by this player in the filtered dataset (for default Top-N sorting). */
  totalGames: number
  /** Latest non-null value on the curve. */
  latestValue: number | null
  /** First non-null value on the curve (for delta trend badge). */
  firstValue: number | null
  /** Peak value reached on the curve. */
  peakValue: number | null
  points: CurvePoint[]
}

export interface EventBoundary {
  index: number
  label: string
}

export interface CurveDataset {
  labels: string[]
  sublabels: string[]
  series: CurveSeries[]
  /** Vertical dashed markers where a new LAN starts in timeline mode. */
  boundaries: EventBoundary[]
  /** Optional horizontal reference line (e.g. 50% winrate). */
  referenceLine?: { value: number; label: string }
  /** Total matches included after scope + category filtering. */
  matchCount: number
  /** When set, Peak KPI ignores early warm-up points with fewer than this many games. */
  minPeakGames?: number
}

function shortDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—'
  try {
    return parseUtc(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  } catch {
    return '—'
  }
}

function shortDateTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—'
  try {
    return parseUtc(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  } catch {
    return '—'
  }
}

/** Filters matches by Global (`selectedEventIds.length === 0`) or a set of selected LAN IDs. */
export function filterByEventScope<T extends { event_id: number | null }>(
  matches: T[],
  selectedEventIds: number[],
): T[] {
  if (selectedEventIds.length === 0) return matches
  const set = new Set(selectedEventIds)
  return matches.filter((m) => m.event_id != null && set.has(m.event_id))
}

/** Returns unique event IDs present in a match list, sorted chronologically using `events`. */
export function eventsWithMatches(
  matches: { event_id: number | null }[],
  events: LanEvent[],
): LanEvent[] {
  const present = new Set<number>()
  for (const m of matches) {
    if (m.event_id != null) present.add(m.event_id)
  }
  return [...events]
    .filter((e) => present.has(e.id))
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
}

function finalizeSeries(
  raw: Omit<CurveSeries, 'color' | 'latestValue' | 'firstValue' | 'peakValue'>[],
): CurveSeries[] {
  const sorted = [...raw].sort((a, b) => {
    if (b.totalGames !== a.totalGames) return b.totalGames - a.totalGames
    return a.username.localeCompare(b.username)
  })
  return sorted.map((s, idx) => {
    let firstStable: number | null = null
    let firstAny: number | null = null
    let latestValue: number | null = null
    let peakValue: number | null = null
    for (const pt of s.points) {
      if (pt.value == null) continue
      if (firstAny == null) firstAny = pt.value
      latestValue = pt.value
      if (!pt.calibrating) {
        if (firstStable == null) firstStable = pt.value
        if (peakValue == null || pt.value > peakValue) peakValue = pt.value
      }
    }
    return {
      ...s,
      color: CURVE_PALETTE[idx % CURVE_PALETTE.length],
      firstValue: firstStable ?? firstAny,
      latestValue,
      peakValue,
    }
  })
}

function buildBoundaries(eventIds: (number | null)[], eventMap: Map<number, LanEvent>, offLanLabel: string): EventBoundary[] {
  const distinct = new Set(eventIds)
  if (distinct.size <= 1) return []
  const out: EventBoundary[] = []
  let prev: number | null | undefined = undefined
  for (let i = 0; i < eventIds.length; i += 1) {
    const cur = eventIds[i]
    if (cur !== prev) {
      const label = cur != null ? (eventMap.get(cur)?.title ?? `LAN #${cur}`) : offLanLabel
      out.push({ index: i, label })
      prev = cur
    }
  }
  return out
}

// ── League of Legends curves ────────────────────────────────────────────────

export interface BuildLolCurvesOpts {
  matches: LolMatch[]
  events: LanEvent[]
  selectedEventIds: number[]
  category: LolCategory | null
  metric: LolMetricKey
  axisMode: CurveAxisMode
  valueMode: CurveValueMode
  locale: string
  offLanLabel: string
  winShort: string
  lossShort: string
}

export function buildLolCurves(opts: BuildLolCurvesOpts): CurveDataset {
  const {
    matches, events, selectedEventIds, category, metric, axisMode, valueMode, locale, offLanLabel,
    winShort, lossShort,
  } = opts
  const eventMap = new Map(events.map((e) => [e.id, e]))

  const scoped = filterByEventScope(matches, selectedEventIds)
    .filter((m) => (category ? m.category === category : true))
    .sort((a, b) => {
      const dt = a.played_at.localeCompare(b.played_at)
      return dt !== 0 ? dt : a.id - b.id
    })

  // Discover all linked crew members who played at least once in the scoped matches.
  const memberNames = new Map<number, string>()
  for (const m of scoped) {
    for (const p of m.players) {
      if (p.user_id != null && p.username) {
        memberNames.set(p.user_id, p.username)
      }
    }
  }

  const refLine = metric === 'winRate' ? { value: 50, label: '50%' } : undefined

  if (scoped.length === 0 || memberNames.size === 0) {
    return { labels: [], sublabels: [], series: [], boundaries: [], referenceLine: refLine, matchCount: scoped.length }
  }

  if (axisMode === 'byEvent') {
    // Group chronologically by event_id (plus off-LAN bucket if present).
    const buckets = new Map<number | 'off', LolMatch[]>()
    for (const m of scoped) {
      const key = m.event_id ?? 'off'
      const list = buckets.get(key)
      if (list) list.push(m)
      else buckets.set(key, [m])
    }
    const orderedKeys: (number | 'off')[] = [...buckets.keys()].sort((a, b) => {
      if (a === 'off') return 1
      if (b === 'off') return -1
      const ea = eventMap.get(a)
      const eb = eventMap.get(b)
      if (ea && eb) return ea.start_date.localeCompare(eb.start_date)
      return a - b
    })

    const labels = orderedKeys.map((k) => (k === 'off' ? offLanLabel : (eventMap.get(k)?.title ?? `LAN #${k}`)))
    const sublabels = orderedKeys.map((k) => {
      const n = buckets.get(k)?.length ?? 0
      return `${n}`
    })

    const rawSeries = [...memberNames.entries()].map(([userId, username]) => {
      let totalGames = 0
      const points: CurvePoint[] = orderedKeys.map((k) => {
        const list = buckets.get(k) ?? []
        let games = 0
        let wins = 0
        let kills = 0
        let deaths = 0
        let assists = 0
        let damage = 0
        for (const m of list) {
          const line = m.players.find((p) => p.user_id === userId)
          if (!line) continue
          games += 1
          if (line.win) wins += 1
          kills += line.kills
          deaths += line.deaths
          assists += line.assists
          damage += line.damage
        }
        totalGames += games
        if (games === 0) return { value: null, active: false }
        const losses = games - wins
        const detail = `${wins}${winShort}–${losses}${lossShort}`
        const calibrating = metric !== 'games' && games < MIN_STABLE_GAMES
        if (metric === 'games') return { value: games, active: true, detail }
        if (metric === 'winRate') return { value: (wins / games) * 100, active: true, calibrating, detail }
        if (metric === 'damage') return { value: damage / games, active: true, calibrating, detail: `${games}g` }
        const kda = (kills + assists) / Math.max(1, deaths)
        return { value: kda, active: true, calibrating, detail: `${(kills / games).toFixed(1)}/${(deaths / games).toFixed(1)}/${(assists / games).toFixed(1)}` }
      })
      return { userId, username, totalGames, points }
    })

    return {
      labels,
      sublabels,
      series: finalizeSeries(rawSeries),
      boundaries: [],
      referenceLine: refLine,
      matchCount: scoped.length,
      minPeakGames: metric !== 'games' ? MIN_STABLE_GAMES : undefined,
    }
  }

  // Timeline mode: one X point per chronological match.
  const labels = scoped.map((m, i) => `#${i + 1}`)
  const sublabels = scoped.map((m) => {
    const ev = m.event_id != null ? eventMap.get(m.event_id)?.title : null
    const dt = shortDateTime(m.played_at, locale)
    return ev ? `${ev} · ${dt}` : dt
  })
  const boundaries = buildBoundaries(scoped.map((m) => m.event_id), eventMap, offLanLabel)

  // Always cumulative for `games` and `winRate`; damage & kda respect `valueMode`.
  const useCumulative = metric === 'games' || metric === 'winRate' || valueMode === 'cumulative'
  const usesCalibration = useCumulative && metric !== 'games'

  const rawSeries = [...memberNames.entries()].map(([userId, username]) => {
    let games = 0
    let wins = 0
    let kills = 0
    let deaths = 0
    let assists = 0
    let damage = 0

    const points: CurvePoint[] = scoped.map((m) => {
      const line = m.players.find((p) => p.user_id === userId)
      if (!line) {
        if (!useCumulative || games === 0) return { value: null, active: false }
        const losses = games - wins
        const detail = `${wins}${winShort}–${losses}${lossShort}`
        const calibrating = usesCalibration && games < MIN_STABLE_GAMES
        if (metric === 'games') return { value: games, active: false, detail }
        if (metric === 'winRate') return { value: (wins / games) * 100, active: false, calibrating, detail }
        if (metric === 'damage') return { value: damage / games, active: false, calibrating }
        return { value: (kills + assists) / Math.max(1, deaths), active: false, calibrating }
      }

      games += 1
      if (line.win) wins += 1
      kills += line.kills
      deaths += line.deaths
      assists += line.assists
      damage += line.damage

      const losses = games - wins
      const champPrefix = line.champion ? `${line.champion} · ` : ''
      const calibrating = usesCalibration && games < MIN_STABLE_GAMES
      if (metric === 'games') {
        return { value: games, active: true, detail: `${champPrefix}${wins}${winShort}–${losses}${lossShort}` }
      }
      if (metric === 'winRate') {
        return { value: (wins / games) * 100, active: true, calibrating, detail: `${champPrefix}${wins}${winShort}–${losses}${lossShort}` }
      }
      if (metric === 'damage') {
        const val = useCumulative ? damage / games : line.damage
        return { value: val, active: true, calibrating, detail: `${champPrefix}${line.kills}/${line.deaths}/${line.assists}` }
      }
      const val = useCumulative
        ? (kills + assists) / Math.max(1, deaths)
        : (line.kills + line.assists) / Math.max(1, line.deaths)
      return { value: val, active: true, calibrating, detail: `${champPrefix}${line.kills}/${line.deaths}/${line.assists}` }
    })

    return { userId, username, totalGames: games, points }
  })

  return {
    labels,
    sublabels,
    series: finalizeSeries(rawSeries),
    boundaries,
    referenceLine: refLine,
    matchCount: scoped.length,
    minPeakGames: usesCalibration ? MIN_STABLE_GAMES : undefined,
  }
}

// ── Generic Tracked Games curves (CS2, Rocket League, WoWS, …) ──────────────

export interface BuildTrackedCurvesOpts {
  game: TrackedGameInfo
  matches: TrackingMatch[]
  events: LanEvent[]
  selectedEventIds: number[]
  /** 'games' | 'winRate' | any `stat.key` declared on `game.stats`. */
  metric: string
  axisMode: CurveAxisMode
  valueMode: CurveValueMode
  locale: string
  offLanLabel: string
  winShort: string
  lossShort: string
}

export function trackedMatchesHaveResults(matches: TrackingMatch[]): boolean {
  return matches.some((m) => m.players.some((p) => p.result === 'win' || p.result === 'loss'))
}

export function buildTrackedCurves(opts: BuildTrackedCurvesOpts): CurveDataset {
  const {
    game, matches, events, selectedEventIds, metric, axisMode, valueMode, locale, offLanLabel,
    winShort, lossShort,
  } = opts
  const eventMap = new Map(events.map((e) => [e.id, e]))
  const statField = game.stats.find((s) => s.key === metric)

  const scoped = filterByEventScope(matches, selectedEventIds).sort((a, b) => {
    const da = a.played_at ?? ''
    const db = b.played_at ?? ''
    const dt = da.localeCompare(db)
    return dt !== 0 ? dt : a.id - b.id
  })

  const memberNames = new Map<number, string>()
  for (const m of scoped) {
    for (const p of m.players) {
      if (p.user_id != null) {
        memberNames.set(p.user_id, p.username ?? p.player_name)
      }
    }
  }

  const refLine = metric === 'winRate' ? { value: 50, label: '50%' } : undefined

  if (scoped.length === 0 || memberNames.size === 0) {
    return { labels: [], sublabels: [], series: [], boundaries: [], referenceLine: refLine, matchCount: scoped.length }
  }

  if (axisMode === 'byEvent') {
    const buckets = new Map<number | 'off', TrackingMatch[]>()
    for (const m of scoped) {
      const key = m.event_id ?? 'off'
      const list = buckets.get(key)
      if (list) list.push(m)
      else buckets.set(key, [m])
    }
    const orderedKeys: (number | 'off')[] = [...buckets.keys()].sort((a, b) => {
      if (a === 'off') return 1
      if (b === 'off') return -1
      const ea = eventMap.get(a)
      const eb = eventMap.get(b)
      if (ea && eb) return ea.start_date.localeCompare(eb.start_date)
      return a - b
    })

    const labels = orderedKeys.map((k) => (k === 'off' ? offLanLabel : (eventMap.get(k)?.title ?? `LAN #${k}`)))
    const sublabels = orderedKeys.map((k) => `${buckets.get(k)?.length ?? 0}`)

    const rawSeries = [...memberNames.entries()].map(([userId, username]) => {
      let totalGames = 0
      const points: CurvePoint[] = orderedKeys.map((k) => {
        const list = buckets.get(k) ?? []
        let games = 0
        let wins = 0
        let decided = 0
        let statSum = 0
        let statCount = 0
        for (const m of list) {
          const line = m.players.find((p) => p.user_id === userId)
          if (!line) continue
          games += 1
          if (line.result === 'win') {
            wins += 1
            decided += 1
          } else if (line.result === 'loss') {
            decided += 1
          }
          if (statField && line.stats[statField.key] != null) {
            statSum += line.stats[statField.key]
            statCount += 1
          }
        }
        totalGames += games
        if (games === 0) return { value: null, active: false }
        if (metric === 'games') return { value: games, active: true }
        if (metric === 'winRate') {
          if (decided === 0) return { value: null, active: false }
          return {
            value: (wins / decided) * 100,
            active: true,
            calibrating: decided < MIN_STABLE_GAMES,
            detail: `${wins}${winShort}–${decided - wins}${lossShort}`,
          }
        }
        if (statCount === 0) return { value: null, active: false }
        return { value: statSum / statCount, active: true, calibrating: statCount < MIN_STABLE_GAMES, detail: `${statCount}g` }
      })
      return { userId, username, totalGames, points }
    })

    return {
      labels,
      sublabels,
      series: finalizeSeries(rawSeries),
      boundaries: [],
      referenceLine: refLine,
      matchCount: scoped.length,
      minPeakGames: metric !== 'games' ? MIN_STABLE_GAMES : undefined,
    }
  }

  const labels = scoped.map((_, i) => `#${i + 1}`)
  const sublabels = scoped.map((m) => {
    const ev = m.event_id != null ? eventMap.get(m.event_id)?.title : null
    const dt = shortDate(m.played_at, locale)
    return ev ? `${ev} · ${dt}` : dt
  })
  const boundaries = buildBoundaries(scoped.map((m) => m.event_id), eventMap, offLanLabel)
  const useCumulative = metric === 'games' || metric === 'winRate' || valueMode === 'cumulative'
  const usesCalibration = useCumulative && metric !== 'games'

  const rawSeries = [...memberNames.entries()].map(([userId, username]) => {
    let games = 0
    let wins = 0
    let decided = 0
    let statSum = 0
    let statCount = 0

    const points: CurvePoint[] = scoped.map((m) => {
      const line = m.players.find((p) => p.user_id === userId)
      if (!line) {
        if (!useCumulative || games === 0) return { value: null, active: false }
        if (metric === 'games') return { value: games, active: false }
        if (metric === 'winRate') {
          return decided > 0
            ? {
                value: (wins / decided) * 100,
                active: false,
                calibrating: decided < MIN_STABLE_GAMES,
                detail: `${wins}${winShort}–${decided - wins}${lossShort}`,
              }
            : { value: null, active: false }
        }
        return statCount > 0
          ? { value: statSum / statCount, active: false, calibrating: usesCalibration && statCount < MIN_STABLE_GAMES }
          : { value: null, active: false }
      }

      games += 1
      if (line.result === 'win') {
        wins += 1
        decided += 1
      } else if (line.result === 'loss') {
        decided += 1
      }

      const pickLabel = line.pick_info?.label ? `${line.pick_info.label} · ` : ''
      if (metric === 'games') {
        return {
          value: games,
          active: true,
          detail: decided > 0 ? `${pickLabel}${wins}${winShort}–${decided - wins}${lossShort}` : line.pick_info?.label,
        }
      }
      if (metric === 'winRate') {
        if (decided === 0) return { value: null, active: false }
        return {
          value: (wins / decided) * 100,
          active: true,
          calibrating: decided < MIN_STABLE_GAMES,
          detail: `${pickLabel}${wins}${winShort}–${decided - wins}${lossShort}`,
        }
      }
      const rawVal = statField ? line.stats[statField.key] : undefined
      if (rawVal == null) {
        if (!useCumulative || statCount === 0) return { value: null, active: false }
        return { value: statSum / statCount, active: false, calibrating: usesCalibration && statCount < MIN_STABLE_GAMES }
      }
      statSum += rawVal
      statCount += 1
      const val = useCumulative ? statSum / statCount : rawVal
      return { value: val, active: true, calibrating: usesCalibration && statCount < MIN_STABLE_GAMES, detail: line.pick_info?.label }
    })

    return { userId, username, totalGames: games, points }
  })

  return {
    labels,
    sublabels,
    series: finalizeSeries(rawSeries),
    boundaries,
    referenceLine: refLine,
    matchCount: scoped.length,
    minPeakGames: usesCalibration ? MIN_STABLE_GAMES : undefined,
  }
}
