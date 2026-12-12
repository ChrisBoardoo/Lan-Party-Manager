import { eventInProgress, todayIso } from './eventDates'
import type { EventAttendee, LanEvent } from '../types'

export interface LanGroup {
  event: LanEvent
  /** The LAN runs today: only those there today are in the group. */
  live: boolean
  userIds: number[]
}

const day = (iso: string) => iso.slice(0, 10)

/** "The players of the LAN", one tap in Games › What do we play? (1.6.0-rc5):
 *  the LAN running today with whoever is there today (their stay, the LAN's
 *  own dates when they gave none), else the next LAN with everyone signed up.
 *  `members` (the active roster) keeps only accounts a session can take. Null
 *  without such a LAN, or with fewer than two of them: one player needs no
 *  shortcut. */
export function lanGroup(
  events: LanEvent[],
  members: ReadonlySet<number>,
  today: string = todayIso(),
): LanGroup | null {
  const build = (event: LanEvent, live: boolean, people: EventAttendee[]): LanGroup | null => {
    const userIds = [...new Set(people.map((a) => a.user_id))].filter((id) => members.has(id))
    return userIds.length >= 2 ? { event, live, userIds } : null
  }

  const running = eventInProgress(events, today)
  if (running) {
    const here = running.attendees.filter(
      (a) => day(a.arrival_date ?? running.start_date) <= today && day(a.departure_date ?? running.end_date) >= today,
    )
    return build(running, true, here)
  }
  const next = events
    .filter((e) => day(e.start_date) > today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
  return next ? build(next, false, next.attendees) : null
}
