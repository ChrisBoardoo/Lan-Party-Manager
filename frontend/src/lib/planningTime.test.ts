import { describe, expect, it } from 'vitest'
import {
  START_OFFSETS, addDaysISO, answerDayAllowed, blockSlot, daysBetween, endOffsetsAfter, fitsOnePlanningDay, slotLabel,
  offsetLabel, planningDayOf, slotISO, slotOffsetOf, suggestedSlot, toNaiveISO,
} from './planningTime'

const days = ['2026-11-13', '2026-11-14', '2026-11-15']
const at = (iso: string) => {
  const [d, t] = iso.split('T')
  const [y, m, dd] = d.split('-').map(Number)
  const [h, mi] = t.split(':').map(Number)
  return new Date(y, m - 1, dd, h, mi)
}

describe('planningTime', () => {
  it('formats a local date without any timezone shift', () => {
    expect(toNaiveISO(at('2026-11-14T23:30'))).toBe('2026-11-14T23:30:00')
  })

  it('adds days across a month end', () => {
    expect(addDaysISO('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDaysISO('2026-12-01', -1)).toBe('2026-11-30')
  })

  it('zero-pads every field of a naive time', () => {
    expect(toNaiveISO(new Date(2026, 0, 2, 3, 4, 0))).toBe('2026-01-02T03:04:00')
  })

  it('lists the days of an event, bounded', () => {
    expect(daysBetween('2026-10-03', '2026-10-03')).toEqual(['2026-10-03'])
    expect(daysBetween('2026-11-30', '2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
    expect(daysBetween('2026-11-14', '2026-11-13')).toEqual([])
    expect(daysBetween('2026-01-01', '2099-01-01')).toHaveLength(366)
  })

  it('counts the small hours in the previous planning day', () => {
    expect(planningDayOf(at('2026-11-15T01:30'))).toBe('2026-11-14')
    expect(planningDayOf(at('2026-11-15T04:00'))).toBe('2026-11-15')
    expect(planningDayOf(at('2026-11-14T10:00'))).toBe('2026-11-14')
  })

  it('accepts a 23:00 → 02:00 block as one planning day', () => {
    expect(fitsOnePlanningDay(at('2026-11-14T23:00'), at('2026-11-15T02:00'), days)).toBe(true)
  })

  it('refuses a block that crosses 04:00, starts before 10:00 or leaves the LAN', () => {
    expect(fitsOnePlanningDay(at('2026-11-14T22:00'), at('2026-11-15T10:30'), days)).toBe(false)
    expect(fitsOnePlanningDay(at('2026-11-14T08:00'), at('2026-11-14T09:00'), days)).toBe(false)
    expect(fitsOnePlanningDay(at('2026-11-16T12:00'), at('2026-11-16T13:00'), days)).toBe(false)
    // The last night still runs to 04:00 the day after the LAN's end date.
    expect(fitsOnePlanningDay(at('2026-11-15T23:00'), at('2026-11-16T03:00'), days)).toBe(true)
  })
})

describe('slot offsets', () => {
  it('turns an offset into a naive time, past midnight on the next date', () => {
    expect(slotISO('2026-11-14', 0)).toBe('2026-11-14T10:00:00')
    expect(slotISO('2026-11-14', 810)).toBe('2026-11-14T23:30:00')
    expect(slotISO('2026-11-14', 840)).toBe('2026-11-15T00:00:00')
    expect(slotISO('2026-11-30', 1080)).toBe('2026-12-01T04:00:00')
  })

  it('reads an offset back, 04:00 being the previous day\'s last end', () => {
    expect(slotOffsetOf('2026-11-14T10:00:00')).toEqual({ day: '2026-11-14', offset: 0 })
    expect(slotOffsetOf('2026-11-15T02:00:00')).toEqual({ day: '2026-11-14', offset: 960 })
    expect(slotOffsetOf('2026-11-15T04:00:00')).toEqual({ day: '2026-11-14', offset: 1080 })
    expect(slotOffsetOf('2026-11-15T06:00:00')).toBeNull()
    for (const o of [0, 30, 839, 840, 1050, 1080]) expect(slotOffsetOf(slotISO('2026-11-14', o))?.offset).toBe(o)
  })

  it('labels offsets on a 24 h clock', () => {
    expect(offsetLabel(0)).toBe('10:00')
    expect(offsetLabel(870)).toBe('00:30')
    expect(offsetLabel(1080)).toBe('04:00')
  })

  it('offers starts from 10:00 to 03:30 and ends up to 04:00', () => {
    expect(START_OFFSETS).toHaveLength(36)
    expect(offsetLabel(START_OFFSETS[START_OFFSETS.length - 1])).toBe('03:30')
    expect(endOffsetsAfter(1050)).toEqual([1080])
    expect(endOffsetsAfter(0)[0]).toBe(30)
    expect(endOffsetsAfter(0)).toHaveLength(36)
  })

  it('suggests the next half hour while the LAN runs, else 20:00 on its first day', () => {
    expect(suggestedSlot(days, at('2026-11-14T21:10'))).toEqual({ day: '2026-11-14', start: 690, end: 810 })
    // After midnight: still Saturday night, cut at 04:00.
    expect(suggestedSlot(days, at('2026-11-15T03:10'))).toEqual({ day: '2026-11-14', start: 1050, end: 1080 })
    expect(suggestedSlot(days, at('2026-11-01T12:00'))).toEqual({ day: '2026-11-13', start: 600, end: 720 })
  })
})

describe('blocks', () => {
  const base = { proposed_start: null, proposed_end: null, locked_start: null, locked_end: null }

  it('takes the locked slot of a locked block and nothing for one to place', () => {
    expect(blockSlot({ ...base, status: 'locked', proposed_start: 'a', proposed_end: 'b', locked_start: 'c', locked_end: 'd' }))
      .toEqual({ start: 'c', end: 'd' })
    expect(blockSlot({ ...base, status: 'proposed', proposed_start: 'a', proposed_end: 'b' })).toEqual({ start: 'a', end: 'b' })
    expect(blockSlot({ ...base, status: 'proposed' })).toBeNull()
  })

  it('lets a member answer only within their own arrival and departure days', () => {
    const window = { event_start: '2026-11-13', event_end: '2026-11-15', my_arrival_date: '2026-11-14', my_departure_date: null }
    expect(answerDayAllowed('2026-11-13T20:00:00', window)).toBe(false)
    expect(answerDayAllowed('2026-11-14T20:00:00', window)).toBe(true)
    // Sunday 01:00 is Saturday night: allowed for someone leaving Saturday.
    expect(answerDayAllowed('2026-11-15T01:00:00', { ...window, my_departure_date: '2026-11-14' })).toBe(true)
  })
})

describe('labels', () => {
  it('files a slot after midnight under the evening it belongs to', () => {
    const label = slotLabel('2026-11-15T01:00:00', '2026-11-15T03:00:00', 'en-GB')
    expect(label).toContain('14')
    expect(label).toContain('01:00–03:00')
  })
})
