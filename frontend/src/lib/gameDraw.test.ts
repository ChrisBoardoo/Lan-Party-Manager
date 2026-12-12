import { describe, expect, it } from 'vitest'
import { REEL_LENGTH, randomIndex, reel } from './gameDraw'

// Pick randomly (2026-11-27): a fair draw, and a reel of bounded size that
// ends on the game drawn.
describe('randomIndex', () => {
  it('stays in [0, n) with the real crypto', () => {
    for (let i = 0; i < 500; i++) {
      const v = randomIndex(7)
      expect(Number.isInteger(v) && v >= 0 && v < 7).toBe(true)
    }
  })

  it('draws again past the last whole multiple of n, so no index is likelier', () => {
    // n = 3: 2^32 = 3 × 1431655765 + 1, so 4294967295 is the one value past the limit.
    const values = [4294967295, 4294967294, 5]
    const fill = (a: Uint32Array) => {
      a[0] = values.shift()!
      return a
    }
    expect(randomIndex(3, fill)).toBe(4294967294 % 3)
    expect(randomIndex(3, fill)).toBe(5 % 3)
  })

  it('refuses an empty or odd pool size', () => {
    expect(() => randomIndex(0)).toThrow(RangeError)
    expect(() => randomIndex(2.5)).toThrow(RangeError)
  })
})

describe('reel', () => {
  const pool = ['Valorant', 'Rocket League', 'Lethal Company', 'Among Us']

  it('has a fixed length, whatever the pool, and ends on the winner', () => {
    const big = Array.from({ length: 300 }, (_, i) => `Game ${i}`)
    const strip = reel(big, 'Game 42')
    expect(strip).toHaveLength(REEL_LENGTH)
    expect(strip[strip.length - 1]).toBe('Game 42')
    expect(reel(pool, 'Among Us', 10)).toHaveLength(10)
  })

  it('never shows the same game twice in a row while there is a choice', () => {
    // A picker stuck on index 0 would otherwise show "Valorant" 27 times.
    for (const winner of pool) {
      const strip = reel(pool, winner, REEL_LENGTH, () => 0)
      for (let i = 1; i < strip.length; i++) expect(strip[i]).not.toBe(strip[i - 1])
      expect(strip[strip.length - 1]).toBe(winner)
    }
    const two = reel(['A', 'B'], 'A', 12, () => 0)
    for (let i = 1; i < two.length; i++) expect(two[i]).not.toBe(two[i - 1])
  })

  it('repeats the one game left when only one is in play', () => {
    expect(reel(['Solo'], 'Solo', 5)).toEqual(['Solo', 'Solo', 'Solo', 'Solo', 'Solo'])
  })
})
