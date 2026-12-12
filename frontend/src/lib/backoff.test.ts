import { describe, it, expect } from 'vitest'
import { reconnectDelay, RECONNECT_MAX_MS, RECONNECT_MIN_MS } from './backoff'

const low = () => 0
const high = () => 1

describe('reconnectDelay', () => {
  it('retries the first time within a second', () => {
    expect(reconnectDelay(0, low)).toBe(RECONNECT_MIN_MS / 2)
    expect(reconnectDelay(0, high)).toBe(RECONNECT_MIN_MS)
  })

  it('doubles its ceiling at each failed attempt', () => {
    expect([0, 1, 2, 3, 4].map((n) => reconnectDelay(n, high))).toEqual([1_000, 2_000, 4_000, 8_000, 16_000])
  })

  it('never waits more than 30 s, however many attempts failed', () => {
    for (const n of [5, 6, 10, 100, 10_000]) expect(reconnectDelay(n, high)).toBe(RECONNECT_MAX_MS)
  })

  it('keeps a spread at the cap, so clients stuck there do not line up again', () => {
    expect(reconnectDelay(50, low)).toBe(RECONNECT_MAX_MS / 2)
    expect(reconnectDelay(50, () => 0.5)).toBe(22_500)
  })

  it('stays inside [ceiling / 2, ceiling] for any draw', () => {
    for (let n = 0; n < 8; n++) {
      const ceiling = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** n)
      for (let i = 0; i < 50; i++) {
        const d = reconnectDelay(n)
        expect(d).toBeGreaterThanOrEqual(ceiling / 2)
        expect(d).toBeLessThanOrEqual(ceiling)
      }
    }
  })

  it('treats a nonsense attempt number as the first one', () => {
    expect(reconnectDelay(-3, high)).toBe(RECONNECT_MIN_MS)
    expect(reconnectDelay(Number.NaN, high)).toBe(RECONNECT_MIN_MS)
  })
})
