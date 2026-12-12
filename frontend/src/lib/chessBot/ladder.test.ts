import { describe, expect, it } from 'vitest'
import { ladderChoices, signed } from './ladder'

// The ladder of § 3 (md/2.features/duels/ia_locale.md): up after a win, down
// after a loss, again after a draw; the server's levels are the bounds.

const LEVELS = [400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600]
const pick = (choices: ReturnType<typeof ladderChoices>) => choices.map((c) => `${c.kind}:${c.botElo}${c.primary ? '*' : ''}`)

describe('ladderChoices', () => {
  it('starts on the server\'s first bot', () => {
    expect(pick(ladderChoices(null, LEVELS, 600))).toEqual(['start:600*'])
  })

  it('climbs after a win, with the same bot as the other choice', () => {
    expect(pick(ladderChoices({ bot_elo: 600, result: 'win' }, LEVELS, 600))).toEqual(['up:700*', 'again:600'])
  })

  it('steps down after a loss, with a retry as the other choice', () => {
    expect(pick(ladderChoices({ bot_elo: 600, result: 'loss' }, LEVELS, 600))).toEqual(['down:500*', 'retry:600'])
  })

  it('offers the same bot after a draw, then up and down', () => {
    expect(pick(ladderChoices({ bot_elo: 900, result: 'draw' }, LEVELS, 600))).toEqual(['again:900*', 'up:1000', 'down:800'])
  })

  it('stops at both ends of the ladder', () => {
    expect(pick(ladderChoices({ bot_elo: 1600, result: 'win' }, LEVELS, 600))).toEqual(['again:1600*'])
    expect(pick(ladderChoices({ bot_elo: 400, result: 'loss' }, LEVELS, 600))).toEqual(['retry:400*'])
    expect(pick(ladderChoices({ bot_elo: 400, result: 'draw' }, LEVELS, 600))).toEqual(['again:400*', 'up:500'])
  })

  it('starts over when the last bot is no longer on the ladder', () => {
    expect(pick(ladderChoices({ bot_elo: 1700, result: 'win' }, LEVELS, 600))).toEqual(['start:600*'])
  })
})

describe('signed', () => {
  it('writes a change of Elo with its sign', () => {
    expect(signed(25)).toBe('+25')
    expect(signed(-15)).toBe('−15')
    expect(signed(0)).toBe('±0')
  })
})
