import { describe, expect, it } from 'vitest'
import {
  canRedraw, drawsAllowed, formatSettings, gamesOfMatch, parsePoints,
  seriesState, toGameInputs, winsNeeded,
} from './matchSeries'
import type { GameInput, Match, MatchGame } from '../types'

const g = (...winners: GameInput['winner'][]) => winners.map((winner) => ({ winner }))

describe('winsNeeded', () => {
  it('is a majority of the games', () => {
    expect(winsNeeded(1)).toBe(1)
    expect(winsNeeded(3)).toBe(2)
    expect(winsNeeded(5)).toBe(3)
  })
})

describe('seriesState', () => {
  it('a BO1 is decided by its only game, whatever the kills say', () => {
    const game: GameInput = { winner: 'a', points_a: 10, points_b: 11 }
    const s = seriesState([game], 1)
    expect(s).toMatchObject({ winsA: 1, winsB: 0, winner: 'a', decided: true, canAddGame: false, extraGames: 0 })
  })

  it('nothing entered: level, one game to play', () => {
    expect(seriesState([], 3)).toMatchObject({ winsA: 0, winsB: 0, winner: null, decided: false, leader: null, canAddGame: true })
  })

  it('a BO3 at 1–1 goes to a third game, and stops there', () => {
    const level = seriesState(g('a', 'b'), 3)
    expect(level).toMatchObject({ winsA: 1, winsB: 1, decided: false, leader: null, canAddGame: true })
    const done = seriesState(g('a', 'b', 'b'), 3)
    expect(done).toMatchObject({ winsA: 1, winsB: 2, winner: 'b', decided: true, canAddGame: false })
  })

  it('a BO3 won 2–0 offers no third game', () => {
    expect(seriesState(g('b', 'b'), 3)).toMatchObject({ winner: 'b', decided: true, canAddGame: false, extraGames: 0 })
  })

  it('says who leads before the match is decided', () => {
    expect(seriesState(g('a', 'b', 'a'), 5)).toMatchObject({ winsA: 2, winsB: 1, leader: 'a', decided: false, canAddGame: true })
  })

  it('a BO5 ends at three wins', () => {
    expect(seriesState(g('a', 'b', 'a', 'b', 'a'), 5)).toMatchObject({ winsA: 3, winsB: 2, winner: 'a', decided: true })
  })

  it('counts games entered after the decision (the server refuses them)', () => {
    const s = seriesState(g('a', 'a', 'b'), 3)
    expect(s).toMatchObject({ winsA: 2, winsB: 0, winner: 'a', extraGames: 1 })
  })

  it('a drawn BO1 is over, without a winner side', () => {
    expect(seriesState(g('draw'), 1)).toMatchObject({ winsA: 0, winsB: 0, winner: 'draw', decided: true, canAddGame: false })
  })

  it('a draw in a longer series decides nothing', () => {
    expect(seriesState(g('draw'), 3)).toMatchObject({ winner: null, decided: false, canAddGame: true })
  })
})

describe('gamesOfMatch', () => {
  it('turns team ids into sides, in game order, and a null winner into a draw', () => {
    const games: MatchGame[] = [
      { game_number: 2, winner_team_id: 7, points_a: null, points_b: null },
      { game_number: 1, winner_team_id: 4, points_a: 10, points_b: 11 },
      { game_number: 3, winner_team_id: null, points_a: 0, points_b: 0 },
    ]
    expect(gamesOfMatch({ team_a_id: 4, team_b_id: 7, games })).toEqual([
      { winner: 'a', points_a: 10, points_b: 11 },
      { winner: 'b', points_a: null, points_b: null },
      { winner: 'draw', points_a: 0, points_b: 0 },
    ])
  })
})

describe('drawsAllowed', () => {
  it('only in round-robin, with the option, in BO1', () => {
    expect(drawsAllowed({ bracket_type: 'round_robin', allow_draws: true }, { best_of: 1 })).toBe(true)
    expect(drawsAllowed({ bracket_type: 'round_robin', allow_draws: false }, { best_of: 1 })).toBe(false)
    expect(drawsAllowed({ bracket_type: 'round_robin', allow_draws: true }, { best_of: 3 })).toBe(false)
    expect(drawsAllowed({ bracket_type: 'single_elimination', allow_draws: true }, { best_of: 1 })).toBe(false)
  })
})

describe('canRedraw', () => {
  const m = (
    a: number | null,
    b: number | null,
    extra: { winner_id?: number | null; games?: MatchGame[]; status?: Match['status'] } = {},
  ) => ({
    team_a_id: a, team_b_id: b, winner_id: extra.winner_id ?? null, games: extra.games ?? [], status: extra.status ?? 'pending',
  })
  const game: MatchGame = { game_number: 1, winner_team_id: 1, points_a: null, points_b: null }

  it('needs a bracket', () => {
    expect(canRedraw([])).toBe(false)
  })

  it('ignores byes, which are decided by the generation itself', () => {
    expect(canRedraw([m(1, 2), m(3, null, { winner_id: 3, status: 'completed' }), m(null, null)])).toBe(true)
  })

  it('is over as soon as a match has a game, a winner or a result', () => {
    expect(canRedraw([m(1, 2, { games: [game] }), m(3, 4)])).toBe(false)
    expect(canRedraw([m(1, 2), m(3, 4, { winner_id: 4 })])).toBe(false)
    // A round-robin draw from before 1.6.0: completed, no winner, no games.
    expect(canRedraw([m(1, 2, { status: 'completed' })])).toBe(false)
  })
})

describe('parsePoints', () => {
  it('empty is no score, a whole number up to 9999 is one', () => {
    expect(parsePoints('')).toBeNull()
    expect(parsePoints('  ')).toBeNull()
    expect(parsePoints('0')).toBe(0)
    expect(parsePoints(' 11 ')).toBe(11)
    expect(parsePoints('9999')).toBe(9999)
  })

  it('refuses the rest', () => {
    expect(parsePoints('10000')).toBeUndefined()
    expect(parsePoints('-1')).toBeUndefined()
    expect(parsePoints('1.5')).toBeUndefined()
    expect(parsePoints('abc')).toBeUndefined()
  })
})

describe('toGameInputs', () => {
  it('leaves empty points out of the body', () => {
    expect(toGameInputs([
      { winner: 'a', points_a: null, points_b: null },
      { winner: 'b', points_a: 0, points_b: 3 },
      { winner: 'a', points_a: 5 },
    ])).toEqual([
      { winner: 'a' },
      { winner: 'b', points_a: 0, points_b: 3 },
      { winner: 'a', points_a: 5 },
    ])
  })
})

describe('formatSettings', () => {
  it('keeps a final BO in elimination', () => {
    expect(formatSettings('single_elimination', 3, 5, true)).toEqual({ best_of: 3, final_best_of: 5, allow_draws: false })
  })

  it('drops the final BO in round-robin, keeps draws in BO1 only', () => {
    expect(formatSettings('round_robin', 1, 5, true)).toEqual({ best_of: 1, final_best_of: null, allow_draws: true })
    expect(formatSettings('round_robin', 3, null, true)).toEqual({ best_of: 3, final_best_of: null, allow_draws: false })
  })
})
