// Shared date helpers for LanEvent-shaped objects — pulled out of the several
// copies that had each grown their own `isUpcoming` (Events.tsx, PlayerProfile.tsx,
// EventDetailPage.tsx) so the Hub's "next event" card uses the exact same
// definition of "upcoming" as the rest of the app instead of a 4th copy.

const DAY_MS = 86400000

export function isUpcoming(endDate: string): boolean {
  return new Date(endDate) >= new Date(new Date().toDateString())
}

export function daysUntil(startDate: string): number {
  const start = new Date(`${startDate}T00:00:00`)
  const today = new Date(new Date().toDateString())
  return Math.round((start.getTime() - today.getTime()) / DAY_MS)
}

/** The Craving Chat window, as an admin set it (Settings → Craving Chat;
 *  served by /public-config). */
// Today as YYYY-MM-DD in the browser's timezone — the same shape as an
// event's start_date/end_date, so the two compare as plain strings.
export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// The LAN running today, whole days from start to end — the latest-starting
// one if two overlap. Same rule as backend/event_utils.py's `lan_in_progress`
// minus its RSVP check: this only picks what the LoL tracker and the game time
// tab show by default, the server still decides which LAN a capture belongs to.
export function eventInProgress<T extends { start_date: string; end_date: string }>(
  events: T[],
  today: string = todayIso(),
): T | undefined {
  return events
    .filter((e) => e.start_date.slice(0, 10) <= today && e.end_date.slice(0, 10) >= today)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0]
}
