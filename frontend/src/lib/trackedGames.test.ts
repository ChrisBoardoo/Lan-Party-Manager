import { describe, expect, it } from 'vitest'
import {
  TRACKED_GAME_DISPLAY, appendMatches, averageFormat, boardFormat, boardValue, boardsHaveResults, codeFallback,
  codeLabelKey, defaultTrackingEventId, formatStat, groupByTeam, prettifyCode, statFormat, statLabelKey, toRoman,
  visibleGames,
} from './trackedGames'
import { todayIso } from './eventDates'
import type { TrackedGameInfo, TrackingBoard, TrackingMatch, TrackingMatchPlayer } from '../types'

const game = (key: string, enabled: boolean): TrackedGameInfo => ({
  key, name: key, enabled, identity: 'account', regions: [], categories: [], stats: [], sort: 'games',
  catalog_game_id: null,
})

describe('trackedGames', () => {
  it('formats every kind of stat, and a missing value as a dash', () => {
    expect(formatStat(85432, 'thousands')).toBe('85.4k')
    expect(formatStat(950, 'thousands')).toBe('950')
    expect(formatStat(7.25, 'decimal1')).toBe('7.3')
    expect(formatStat(0.666, 'percent')).toBe('67%')
    expect(formatStat(1140, 'duration')).toBe('19:00')
    expect(formatStat(12.4)).toBe('12')
    expect(formatStat(null)).toBe('—')
    expect(formatStat(Number.NaN)).toBe('—')
  })

  it('falls back on the stat kind when a game declares no format', () => {
    expect(statFormat('unknown', 'rating', 'float')).toBe('decimal1')
    expect(statFormat('unknown', 'kills', 'int')).toBe('int')
    TRACKED_GAME_DISPLAY.demo = { formats: { damage: 'thousands' } }
    try {
      expect(statFormat('demo', 'damage', 'int')).toBe('thousands')
    } finally {
      delete TRACKED_GAME_DISPLAY.demo
    }
  })

  it('keeps the labels under one translation branch', () => {
    expect(statLabelKey('wows', 'damage')).toBe('tracking.games.wows.stats.damage')
  })

  it('shows members the games that are on, in the server order, and admins all of them', () => {
    const games = [game('wows', true), game('cs2', false), game('rl', true)]
    expect(visibleGames(games, false).map((g) => g.key)).toEqual(['wows', 'rl'])
    expect(visibleGames(games, true).map((g) => g.key)).toEqual(['wows', 'cs2', 'rl'])
  })

  it('shows a total for a stat that adds up, an average otherwise, with a decimal', () => {
    const frags = { key: 'frags', kind: 'int' as const, total: true, record: true }
    const rank = { key: 'rank', kind: 'int' as const, total: false, record: false }
    const rating = { key: 'rating', kind: 'float' as const, total: false, record: false }
    const board: TrackingBoard = {
      user_id: 1, username: 'bob', avatar_url: null, games: 2, wins: 1, losses: 1, draws: 0, win_rate: null,
      totals: { frags: 3 }, averages: { frags: 1.5, rank: 2.5, rating: 7.25 }, top_picks: [],
    }
    expect(boardValue(board, frags)).toBe(3)
    expect(boardValue(board, rank)).toBe(2.5)
    expect(boardValue(board, { ...rating, key: 'missing' })).toBeNull()
    expect(boardFormat('unknown', frags)).toBe('int')
    expect(boardFormat('unknown', rank)).toBe('decimal1')
    expect(boardFormat('unknown', rating)).toBe('decimal1')
    expect(averageFormat('unknown', frags)).toBe('decimal1')
  })

  it('opens on the LAN running today, else the latest started one, else everything', () => {
    const shift = (days: number) => {
      const d = new Date(`${todayIso()}T12:00:00`)
      d.setDate(d.getDate() + days)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const lan = (id: number, from: number, to: number) => ({ id, start_date: shift(from), end_date: shift(to) })
    expect(defaultTrackingEventId([lan(1, -40, -38), lan(2, -1, 1), lan(3, 20, 22)])).toBe(2)
    expect(defaultTrackingEventId([lan(1, -40, -38), lan(4, -10, -8), lan(3, 20, 22)])).toBe(4)
    expect(defaultTrackingEventId([lan(3, 20, 22)])).toBeUndefined()
    expect(defaultTrackingEventId([])).toBeUndefined()
  })

  it('groups players by team, with the result the team agrees on', () => {
    const p = (name: string, team: number | null, result: TrackingMatchPlayer['result']): TrackingMatchPlayer => ({
      user_id: null, username: null, player_name: name, team, result, stats: {}, pick: null, pick_info: null,
    })
    const groups = groupByTeam([p('a', 0, 'win'), p('b', 0, null), p('c', 1, 'loss'), p('d', 1, 'win')])
    expect(groups.map((g) => [g.team, g.result, g.players.map((x) => x.player_name)])).toEqual([
      [0, 'win', ['a', 'b']],
      [1, null, ['c', 'd']],
    ])
    expect(groupByTeam([p('solo', null, 'draw')])).toEqual([{ team: null, result: 'draw', players: [p('solo', null, 'draw')] }])
  })

  it('appends a page without showing a match twice', () => {
    const m = (id: number) => ({ id } as TrackingMatch)
    expect(appendMatches([m(9), m(8)], [m(8), m(7)]).map((x) => x.id)).toEqual([9, 8, 7])
  })

  it('reads a game code as words when no translation names it', () => {
    expect(prettifyCode('19_OC_prey')).toBe('Prey')
    expect(prettifyCode('domination_3point')).toBe('Domination')
    expect(prettifyCode('16_OC_bees_to_honey')).toBe('Bees to honey')
    expect(prettifyCode('arms_race')).toBe('Arms race')
    expect(prettifyCode('42')).toBe('42') // nothing left: the code itself
    // Only for a game that asks for it: another game's codes show as they are.
    expect(codeFallback('wows', '19_OC_prey')).toBe('Prey')
    expect(codeFallback('cs2', 'de_dust2')).toBe('de_dust2')
  })

  it('looks a mode or map up only when i18next can read its code as a key', () => {
    expect(codeLabelKey('wows', 'maps', '19_OC_prey')).toBe('tracking.games.wows.maps.19_OC_prey')
    expect(codeLabelKey('wows', 'modes', 'domination_3point')).toBe('tracking.games.wows.modes.domination_3point')
    expect(codeLabelKey('wows', 'maps', 'spaces/19.prey')).toBeNull()
    expect(codeLabelKey('wows', 'maps', 'ns:key')).toBeNull()
  })

  it('writes a tier in Roman numerals', () => {
    expect([1, 4, 8, 9, 10, 11].map(toRoman)).toEqual(['I', 'IV', 'VIII', 'IX', 'X', 'XI'])
    expect(toRoman(0)).toBe('0')
    expect(toRoman(2.5)).toBe('2.5')
  })

  it('knows whether a board has any result to rate', () => {
    const board = (wins: number, losses: number, draws: number): TrackingBoard => ({
      user_id: 1, username: 'bob', avatar_url: null, games: 3, wins, losses, draws, win_rate: null,
      totals: {}, averages: {}, top_picks: [],
    })
    expect(boardsHaveResults([board(0, 0, 0), board(0, 0, 0)])).toBe(false)
    expect(boardsHaveResults([board(0, 0, 0), board(0, 0, 1)])).toBe(true)
    expect(boardsHaveResults([])).toBe(false)
  })
})
