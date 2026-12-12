// Time rules of the Planning calendar (md/1.plan/planning_refonte_google_calendar.md,
// "Contrat d'implémentation"). A LAN night doesn't end at midnight, so a
// "planning day" D runs from D 10:00 to D+1 04:00: a 23:00 → 02:00 session
// stays one block in D's column instead of being cut in two.
//
// Times are naive local ISO strings ("YYYY-MM-DDTHH:MM:SS", no offset), the
// instance's local time, exactly like the backend stores them. Never go
// through toISOString(): it converts to UTC and shifts every block by the
// browser's offset (the backend refuses a time with a timezone).
//
// Same constants as backend/router_planning.py (PLANNING_DAY_*_HOUR, also sent
// as planning_day_*_hour by GET /planning/events/{id}).

export const PLANNING_DAY_START_HOUR = 10
export const PLANNING_DAY_END_HOUR = 4
export const SLOT_STEP_MINUTES = 30
/** Length of a planning day: 10:00 → 04:00 = 18 h. */
export const PLANNING_DAY_MINUTES = (24 - PLANNING_DAY_START_HOUR + PLANNING_DAY_END_HOUR) * 60

const pad = (n: number) => String(n).padStart(2, '0')

export function dayISO(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function toNaiveISO(d: Date): string {
  return `${dayISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 'YYYY-MM-DD' + n days, computed on the calendar date (no DST drift). */
export function addDaysISO(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return dayISO(new Date(y, m - 1, d + n))
}

/** Every day from start to end, both included ('YYYY-MM-DD'). */
export function daysBetween(start: string, end: string): string[] {
  const days: string[] = []
  // Bounded: a LAN lasts days, but a typo'd end date must not spin forever.
  for (let day = start; day <= end && days.length < 366; day = addDaysISO(day, 1)) days.push(day)
  return days
}

/** The planning day a moment belongs to: 01:30 on Sunday is still Saturday night. */
export function planningDayOf(d: Date): string {
  const day = dayISO(d)
  return d.getHours() < PLANNING_DAY_END_HOUR ? addDaysISO(day, -1) : day
}

/** Start and end (exclusive bound) of planning day `day`, as local Dates. */
export function planningDayBounds(day: string): [Date, Date] {
  const [y, m, d] = day.split('-').map(Number)
  return [
    new Date(y, m - 1, d, PLANNING_DAY_START_HOUR),
    new Date(y, m - 1, d + 1, PLANNING_DAY_END_HOUR),
  ]
}

/** A block must sit inside a single planning day of the LAN (the backend
 *  answers 400 otherwise); the calendar refuses such a selection or drop
 *  up front rather than letting the request fail. */
export function fitsOnePlanningDay(start: Date, end: Date, days: string[]): boolean {
  if (end <= start) return false
  const day = planningDayOf(start)
  if (!days.includes(day)) return false
  const [lo, hi] = planningDayBounds(day)
  return start >= lo && end <= hi
}

// ── Slots as (planning day, minutes after its 10:00) ──────────────────────────
// What the day/start/end selects work with: an offset of 0 is 10:00, 840 is
// 00:00 the next morning, 1080 (PLANNING_DAY_MINUTES) is 04:00 — the latest
// end. Pure string arithmetic on naive ISO, no Date, so no timezone or DST
// can move a slot.

/** Naive ISO of `offset` minutes into planning day `day`. */
export function slotISO(day: string, offset: number): string {
  const total = PLANNING_DAY_START_HOUR * 60 + offset
  const minutes = ((total % 1440) + 1440) % 1440
  return `${addDaysISO(day, Math.floor(total / 1440))}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`
}

/** Inverse of slotISO: the planning day and offset of a naive ISO time, or
 *  null between 04:00 and 10:00, where no planning day runs. 04:00 itself is
 *  the previous day's last possible end. */
export function slotOffsetOf(iso: string): { day: string; offset: number } | null {
  const date = iso.slice(0, 10)
  const minutes = Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16))
  if (minutes >= PLANNING_DAY_START_HOUR * 60) return { day: date, offset: minutes - PLANNING_DAY_START_HOUR * 60 }
  if (minutes <= PLANNING_DAY_END_HOUR * 60) {
    return { day: addDaysISO(date, -1), offset: minutes + (24 - PLANNING_DAY_START_HOUR) * 60 }
  }
  return null
}

/** "HH:MM" of an offset (840 → "00:00"). */
export function offsetLabel(offset: number): string {
  const minutes = (PLANNING_DAY_START_HOUR * 60 + offset) % 1440
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

/** "HH:MM" of a naive ISO time. */
export function timeLabel(iso: string): string {
  return iso.slice(11, 16)
}

/** Start offsets a slot may begin at: 10:00 … 03:30 (the last 30 minutes). */
export const START_OFFSETS: number[] = Array.from(
  { length: PLANNING_DAY_MINUTES / SLOT_STEP_MINUTES },
  (_, i) => i * SLOT_STEP_MINUTES,
)

/** End offsets for a slot starting at `start`: 30 minutes later … 04:00. */
export function endOffsetsAfter(start: number): number[] {
  const out: number[] = []
  for (let o = start + SLOT_STEP_MINUTES; o <= PLANNING_DAY_MINUTES; o += SLOT_STEP_MINUTES) out.push(o)
  return out
}

/** The slot a "New slot" button suggests: on the current planning day while
 *  the LAN runs, from the next half hour (2 h, cut at 04:00); else 20:00–22:00
 *  on the LAN's first day. */
export function suggestedSlot(days: string[], now: Date): { day: string; start: number; end: number } {
  const today = planningDayOf(now)
  if (days.includes(today)) {
    const at = slotOffsetOf(toNaiveISO(now))
    if (at && at.day === today) {
      const start = Math.min(
        Math.ceil(at.offset / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES,
        PLANNING_DAY_MINUTES - SLOT_STEP_MINUTES,
      )
      return { day: today, start, end: Math.min(start + 120, PLANNING_DAY_MINUTES) }
    }
    // 04:00–10:00: the day that starts this morning.
    return { day: today, start: 600, end: 720 }
  }
  return { day: days[0], start: 600, end: 720 }
}

// ── Blocks ────────────────────────────────────────────────────────────────────

interface SlotFieldsOfBlock {
  status: 'proposed' | 'locked'
  proposed_start: string | null
  proposed_end: string | null
  locked_start: string | null
  locked_end: string | null
}

/** A block's current slot (the locked one, else the proposed one), or null
 *  for a pre-1.6.0 proposal that never got a time ("to place"). */
export function blockSlot(block: SlotFieldsOfBlock): { start: string; end: string } | null {
  const start = block.status === 'locked' ? block.locked_start : block.proposed_start
  const end = block.status === 'locked' ? block.locked_end : block.proposed_end
  return start && end ? { start, end } : null
}

/** Whether a member may answer a proposal starting at `start`: its planning
 *  day must fall within their own arrival → departure dates (the event's when
 *  unset), same rule as PUT /planning/blocks/{id}/response. */
export function answerDayAllowed(
  start: string,
  window: { event_start: string; event_end: string; my_arrival_date: string | null; my_departure_date: string | null },
): boolean {
  const day = slotOffsetOf(start)?.day ?? start.slice(0, 10)
  return day >= (window.my_arrival_date ?? window.event_start) && day <= (window.my_departure_date ?? window.event_end)
}

// ── Labels ────────────────────────────────────────────────────────────────────

export function localeOf(lang: string | undefined): string {
  return lang?.startsWith('fr') ? 'fr-FR' : 'en-GB'
}

function dateOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** "samedi 14 novembre" (long) or "sam. 14" (short) for a 'YYYY-MM-DD'. */
export function dayLabel(day: string, locale: string, style: 'long' | 'short' = 'long'): string {
  return dateOf(day).toLocaleDateString(
    locale,
    style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric' },
  )
}

/** "sam. 14 · 23:00–02:00": the slot under its planning day (a 01:00 start
 *  reads under the evening it belongs to, not the next date). */
export function slotLabel(start: string, end: string, locale: string): string {
  const day = slotOffsetOf(start)?.day ?? start.slice(0, 10)
  return `${dayLabel(day, locale, 'short')} · ${timeLabel(start)}–${timeLabel(end)}`
}
