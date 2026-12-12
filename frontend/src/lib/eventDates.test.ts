import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { isUpcoming, daysUntil, eventInProgress } from './eventDates'

// A fixed "now" so every test is independent of the machine's real clock and
// timezone. Local noon keeps every date comparison well clear of a UTC
// day-boundary flip on any CI runner's timezone.
const NOW = new Date(2026, 8, 14, 12, 0, 0) // 2026-09-14 local

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('isUpcoming', () => {
  it('is true for an event ending today', () => {
    expect(isUpcoming('2026-09-14')).toBe(true)
  })

  it('is true for an event ending in the future', () => {
    expect(isUpcoming('2026-09-20')).toBe(true)
  })

  it('is false for an event that already ended', () => {
    expect(isUpcoming('2026-09-13')).toBe(false)
  })
})

describe('daysUntil', () => {
  it('is 0 for an event starting today', () => {
    expect(daysUntil('2026-09-14')).toBe(0)
  })

  it('counts whole days forward', () => {
    expect(daysUntil('2026-09-17')).toBe(3)
  })

  it('counts whole days in the past as negative', () => {
    expect(daysUntil('2026-09-10')).toBe(-4)
  })

  it('crosses a month boundary correctly', () => {
    expect(daysUntil('2026-10-01')).toBe(17)
  })
})

describe('eventInProgress', () => {
  const lan = (id: number, start_date: string, end_date: string) => ({ id, start_date, end_date })

  it('picks the LAN running today, first and last day included', () => {
    expect(eventInProgress([lan(1, '2026-09-14', '2026-09-18')])?.id).toBe(1)
    expect(eventInProgress([lan(1, '2026-09-10', '2026-09-14')])?.id).toBe(1)
  })

  it('is undefined before a LAN starts and after it ends — the tracker stays global', () => {
    expect(eventInProgress([lan(1, '2026-09-15', '2026-09-18'), lan(2, '2026-09-01', '2026-09-13')])).toBeUndefined()
    expect(eventInProgress([])).toBeUndefined()
  })

  it('prefers the latest-starting LAN when two overlap', () => {
    expect(eventInProgress([lan(1, '2026-09-10', '2026-09-20'), lan(2, '2026-09-13', '2026-09-15')])?.id).toBe(2)
  })
})


