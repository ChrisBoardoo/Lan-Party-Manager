import { describe, expect, it } from 'vitest'
import { lanGroup } from './lanGroup'
import type { EventAttendee, LanEvent } from '../types'

function who(user_id: number, arrival_date: string | null = null, departure_date: string | null = null): EventAttendee {
  return { user_id, username: `u${user_id}`, avatar_url: null, arrival_date, departure_date }
}

function lan(id: number, start: string, end: string, attendees: EventAttendee[]): LanEvent {
  return { id, title: `LAN ${id}`, start_date: start, end_date: end, attendees } as LanEvent
}

const ROSTER = new Set([1, 2, 3, 4, 5])

describe('lanGroup', () => {
  it('takes the LAN running today, with only those there today', () => {
    const live = lan(1, '2026-10-14', '2026-10-18', [
      who(1), // no dates given: the LAN's own
      who(2, '2026-10-14', '2026-10-16'),
      who(3, '2026-10-17', '2026-10-18'), // arrives on Saturday
      who(4, '2026-10-14', '2026-10-15'), // left on Thursday
    ])
    const next = lan(2, '2027-03-10', '2027-03-14', [who(5), who(1)])
    expect(lanGroup([next, live], ROSTER, '2026-10-16')).toEqual({ event: live, live: true, userIds: [1, 2] })
  })

  it('takes the next LAN otherwise, with everyone signed up', () => {
    const past = lan(1, '2026-10-14', '2026-10-18', [who(1), who(2)])
    const later = lan(3, '2027-06-01', '2027-06-05', [who(3), who(4)])
    const next = lan(2, '2027-03-10', '2027-03-14', [who(5, '2027-03-12', '2027-03-14'), who(1)])
    expect(lanGroup([past, later, next], ROSTER, '2026-11-27')).toEqual({ event: next, live: false, userIds: [5, 1] })
  })

  it('keeps only members of the roster, and needs two of them', () => {
    const next = lan(2, '2027-03-10', '2027-03-14', [who(1), who(99)])
    expect(lanGroup([next], ROSTER, '2026-11-27')).toBeNull()
    expect(lanGroup([], ROSTER, '2026-11-27')).toBeNull()
  })

  it('does not fall back to the next LAN when too few are there today', () => {
    const live = lan(1, '2026-10-14', '2026-10-18', [who(1), who(2, '2026-10-17', '2026-10-18')])
    const next = lan(2, '2027-03-10', '2027-03-14', [who(1), who(2)])
    expect(lanGroup([live, next], ROSTER, '2026-10-15')).toBeNull()
  })
})
