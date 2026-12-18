import type { TrackedGameInfo, TrackedStatField, TrackingBoard, TrackingMatch, TrackingMatchPlayer } from '../types'
import { eventInProgress, todayIso } from './eventDates'

/**
 * Display side of the tracked games (1.6.0, roadmap 1.1). The rules live in
 * backend/tracked_games.py — parsing, bounds, which stats add up — and the
 * server lists the games and their stats (GET /api/tracking/games) in the
 * tab's order. This file only says how a game's numbers read: each stat's
 * format, and where its label sits in the translations. A stat it doesn't
 * know still shows, as a plain number.
 */
export type StatFormat = 'int' | 'thousands' | 'decimal1' | 'percent' | 'duration'

export interface TrackedGameDisplay {
  formats?: Record<string, StatFormat>
  /** The game's mode and map codes ("19_OC_prey") read as words when no
   *  translation names them (prettifyCode). Off: the code shows as it is. */
  prettifyCodes?: boolean
}

/** Filled game by game from roadmap 2.2 on (World of Warships first). */
export const TRACKED_GAME_DISPLAY: Record<string, TrackedGameDisplay> = {
  wows: { formats: { damage: 'thousands' }, prettifyCodes: true },
  cs2: { formats: { kda: 'decimal1' } },
}

export function statLabelKey(game: string, stat: string): string {
  return `tracking.games.${game}.stats.${stat}`
}

/** Where a mode's or a map's name sits in the translations, or null for a
 *  code i18next would misread (a '.' is a path, a ':' a namespace). */
export function codeLabelKey(game: string, kind: 'modes' | 'maps', code: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(code) ? `tracking.games.${game}.${kind}.${code}` : null
}

/** A game code as words, for a mode or map no translation names yet:
 *  "19_OC_prey" → "Prey", "domination_3point" → "Domination",
 *  "arms_race" → "Arms race". Words holding a digit (a map's number,
 *  "3point") and a two-letter upper-case tag ("OC") are dropped; the code
 *  itself when nothing is left. */
export function prettifyCode(code: string): string {
  const words = code.split(/[_\s]+/).filter((w) => w && !/\d/.test(w) && !/^[A-Z]{2}$/.test(w))
  if (words.length === 0) return code
  const text = words.join(' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The text a mode or map code falls back on, per the game's display rule. */
export function codeFallback(game: string, code: string): string {
  return TRACKED_GAME_DISPLAY[game]?.prettifyCodes ? prettifyCode(code) : code
}

/** A ship's tier as the game writes it: VIII. Out of range: the number. */
export function toRoman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 39) return String(n)
  const tens = ['', 'X', 'XX', 'XXX'][Math.floor(n / 10)]
  const ones = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][n % 10]
  return tens + ones
}

/** Whether a board has any decided match: a game whose source gives no
 *  result (World of Warships, level 1) shows no win-rate column. */
export function boardsHaveResults(boards: TrackingBoard[]): boolean {
  return boards.some((b) => b.wins + b.losses + b.draws > 0)
}

export function statFormat(game: string, stat: string, kind: 'int' | 'float'): StatFormat {
  return TRACKED_GAME_DISPLAY[game]?.formats?.[stat] ?? (kind === 'float' ? 'decimal1' : 'int')
}

export function formatStat(value: number | null | undefined, format: StatFormat = 'int', locale = 'en'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  switch (format) {
    case 'thousands':
      return value >= 1000
        ? `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })}k`
        : Math.round(value).toLocaleString(locale)
    case 'decimal1':
      return value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    case 'percent':
      return `${Math.round(value * 100)}%`
    case 'duration': {
      const minutes = Math.floor(value / 60)
      const seconds = Math.round(value % 60)
      return `${minutes}:${String(seconds).padStart(2, '0')}`
    }
    default:
      return Math.round(value).toLocaleString(locale)
  }
}

/** The games someone sees in the tab: those switched on, in the server's
 *  order. An admin also sees the others, to look before switching them on
 *  (the API lets them, like every feature flag). */
export function visibleGames(games: TrackedGameInfo[], isAdmin: boolean): TrackedGameInfo[] {
  return games.filter((g) => g.enabled || isAdmin)
}

/** How a board shows a stat. A stat that adds up (kills) shows its total; one
 *  that doesn't (a rating) its average per game — which for a whole-number
 *  stat needs its decimal, or 1.5 frags a game would read as 2. */
export function boardFormat(game: string, stat: TrackedStatField): StatFormat {
  const format = statFormat(game, stat.key, stat.kind)
  return !stat.total && format === 'int' ? 'decimal1' : format
}

/** The format of a stat's average per game (a tooltip on a total). */
export function averageFormat(game: string, stat: TrackedStatField): StatFormat {
  const format = statFormat(game, stat.key, stat.kind)
  return format === 'int' ? 'decimal1' : format
}

/** The number a board shows for a stat: the total of a stat that adds up,
 *  else the average — the value the server sorts its board by
 *  (backend tracked_games.player_boards). null when no game reported it. */
export function boardValue(board: TrackingBoard, stat: TrackedStatField): number | null {
  return (stat.total ? board.totals[stat.key] : board.averages[stat.key]) ?? null
}

/** The scope the tab opens on: the LAN running today, else the latest one that
 *  has started (a future LAN has nothing yet), else every match (undefined). */
export function defaultTrackingEventId<T extends { id: number; start_date: string; end_date: string }>(
  events: T[],
): number | undefined {
  const live = eventInProgress(events)
  if (live) return live.id
  const today = todayIso()
  return [...events]
    .filter((e) => e.start_date.slice(0, 10) <= today)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0]?.id
}

export interface TeamGroup {
  /** The game's own team number; null for players the game gave none. */
  team: number | null
  /** The team's result when its players agree on one, else null. */
  result: TrackingMatchPlayer['result']
  players: TrackingMatchPlayer[]
}

/** A match's players by team, in the order the server sends them (by team). */
export function groupByTeam(players: TrackingMatchPlayer[]): TeamGroup[] {
  const groups = new Map<number | null, TrackingMatchPlayer[]>()
  for (const p of players) {
    const list = groups.get(p.team)
    if (list) list.push(p)
    else groups.set(p.team, [p])
  }
  return [...groups].map(([team, list]) => {
    const results = new Set(list.map((p) => p.result).filter((r) => r !== null))
    return { team, result: results.size === 1 ? [...results][0] : null, players: list }
  })
}

/** Matches come a page at a time, newest first. A match recorded while the
 *  list was open shifts the next page by one: what's already shown is kept
 *  once. */
export function appendMatches(shown: TrackingMatch[], page: TrackingMatch[]): TrackingMatch[] {
  const ids = new Set(shown.map((m) => m.id))
  return [...shown, ...page.filter((m) => !ids.has(m.id))]
}
