import { describe, expect, it } from 'vitest'
import { Position, START_FEN } from './rules'
import { chooseMove, evaluate } from './engine'
import { BOT_LEVELS, BOT_MAX, BOT_MIN, BOT_START, profileFor } from './profile'

/** Seeded generator: the same seed, the same game. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('profile', () => {
  it('climbs from 400 to 1600 in steps of 100, starting at 600', () => {
    expect(BOT_LEVELS[0]).toBe(BOT_MIN)
    expect(BOT_LEVELS[BOT_LEVELS.length - 1]).toBe(BOT_MAX)
    expect(BOT_LEVELS).toHaveLength(13)
    expect(BOT_LEVELS).toContain(BOT_START)
  })

  it('makes fewer mistakes as the Elo rises', () => {
    const profiles = BOT_LEVELS.map(profileFor)
    for (let i = 1; i < profiles.length; i++) {
      const [a, b] = [profiles[i - 1], profiles[i]]
      expect(b.depth).toBeGreaterThanOrEqual(a.depth)
      expect(b.attention).toBeGreaterThanOrEqual(a.attention)
      expect(b.noise).toBeLessThanOrEqual(a.noise)
      expect(b.distraction).toBeLessThanOrEqual(a.distraction)
      expect(b.nodes).toBeGreaterThanOrEqual(a.nodes)
    }
  })

  it('clamps an Elo outside the ladder', () => {
    expect(profileFor(100).elo).toBe(BOT_MIN)
    expect(profileFor(3000)).toEqual(profileFor(BOT_MAX))
  })
})

describe('chooseMove', () => {
  it('plays a legal move at every level and leaves the position untouched', () => {
    for (const elo of BOT_LEVELS) {
      const pos = new Position()
      pos.play('e2e4')
      const fen = pos.fen()
      const choice = chooseMove(pos, profileFor(elo), { random: seeded(elo) })
      expect(pos.fen()).toBe(fen)
      expect(pos.play(choice.uci)).not.toBeNull()
    }
  })

  it('plays the only legal move without searching', () => {
    const pos = new Position('7k/8/8/8/8/8/6q1/7K w - - 0 1')
    expect(chooseMove(pos, profileFor(1600))).toMatchObject({ uci: 'h1g2', kind: 'only' })
  })

  it('once its mate sight is full, never misses a mate in one', () => {
    for (const elo of BOT_LEVELS.filter((e) => profileFor(e).mateSight >= 1)) {
      for (let seed = 1; seed <= 10; seed++) {
        const pos = new Position('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1')
        const choice = chooseMove(pos, profileFor(elo), { random: seeded(seed) })
        pos.play(choice.uci)
        expect(pos.status()).toMatchObject({ reason: 'checkmate', winner: 1 })
      }
    }
  })

  // 1.e4 e5 2.Qh5 d6: Qxe5+ (d6 takes back) and Qxf7+ (the king takes back)
  // both win a pawn and lose the queen.
  const QUEEN_TRAP = 'rnbqkbnr/ppp2ppp/3p4/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3'
  const BLUNDERS = ['h5e5', 'h5f7']

  it("without attention it takes a defended pawn with its queen; looking at the reply, it doesn't", () => {
    const exact = { ...profileFor(400), noise: 0, distraction: 0, mateSight: 0, depth: 2, quiescence: 0 }
    expect(BLUNDERS).toContain(chooseMove(new Position(QUEEN_TRAP), { ...exact, attention: 0 }).uci)
    expect(BLUNDERS).not.toContain(chooseMove(new Position(QUEEN_TRAP), { ...exact, attention: 1 }).uci)
  })

  it('at the top of the ladder, never loses its queen for a pawn whatever the dice', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(BLUNDERS).not.toContain(chooseMove(new Position(QUEEN_TRAP), profileFor(BOT_MAX), { random: seeded(seed) }).uci)
    }
  })

  it('at 1600 takes a queen left hanging', () => {
    // Black's queen on g4, undefended, in front of White's queen.
    const pos = new Position('rnb1kbnr/pppp1ppp/8/4p3/4P1q1/8/PPPP1PPP/RNBQKBNR w KQkq - 2 3')
    expect(chooseMove(pos, profileFor(1600), { random: seeded(7) }).uci).toBe('d1g4')
  })

  it('stops at its node budget and still answers', () => {
    const pos = new Position(START_FEN)
    const profile = { ...profileFor(1600), nodes: 500 }
    const choice = chooseMove(pos, profile, { random: seeded(3) })
    expect(choice.nodes).toBeLessThanOrEqual(501)
    expect(pos.play(choice.uci)).not.toBeNull()
  })
})

describe('evaluate', () => {
  it('is balanced at the start and symmetric for the side to move', () => {
    expect(evaluate(new Position())).toBe(0)
    const pos = new Position('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1')
    const white = evaluate(pos)
    pos.side = -1
    expect(evaluate(pos)).toBe(-white)
    expect(white).toBeLessThan(-400)
  })
})
