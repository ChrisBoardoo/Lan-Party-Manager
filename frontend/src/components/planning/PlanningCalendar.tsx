import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { EventResizeDoneArg } from '@fullcalendar/interaction'
import frLocale from '@fullcalendar/core/locales/fr'
import type {
  DayHeaderContentArg, EventContentArg, EventDropArg, EventInput, SlotLabelContentArg, SlotLaneContentArg,
} from '@fullcalendar/core'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { hexToRgba, swatchFor } from '../../lib/calendarColors'
import {
  PLANNING_DAY_END_HOUR, PLANNING_DAY_START_HOUR, dayISO, dayLabel, fitsOnePlanningDay, localeOf, planningDayOf, toNaiveISO,
} from '../../lib/planningTime'
import './planningCalendar.css'

// The Planning calendar: FullCalendar's MIT time grid, themed to LPM's look in
// planningCalendar.css (dark, square corners, mono uppercase labels). Kept
// free of API calls: the page owns the data and the requests, this component
// only draws blocks and reports what the user selected, moved or clicked.
// FullCalendar weighs ~260 kB minified (~76 kB gzip, measured 2026-11-10):
// only the Planning page imports this module, and App.tsx loads that page
// through React.lazy, so it never reaches the main bundle.

export interface PlanningCalendarBlock {
  id: number
  game: string
  status: 'locked' | 'proposed'
  start: string // naive local ISO, see lib/planningTime.ts
  end: string
  color: string | null
  yesCount: number
  /** The caller's own answer, marked on the block: "did I answer?" at a glance. */
  mine: boolean | null
  editable: boolean
}

interface PlanningCalendarProps {
  days: string[] // the LAN's days, 'YYYY-MM-DD', ascending
  blocks: PlanningCalendarBlock[]
  /** Pins "now" (screenshots). Omitted: the real clock. */
  now?: string
  /** Whether the caller may create slots: selecting on the grid, the button. */
  selectable: boolean
  onSelectSlot?: (start: string, end: string) => void
  /** The "New slot" button, with the day it should open on (the one shown on
   *  a phone, today's or the first one on a wide screen). */
  onNewSlot?: (day: string) => void
  onBlockClick?: (id: number) => void
  /** A block dragged or resized; the grid already shows it there. Call
   *  `revert` if the change is refused, to put it back. */
  onBlockMove?: (id: number, start: string, end: string, revert: () => void) => void
}

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

// 10:00 → 28:00 (04:00 the next morning): FullCalendar accepts a slotMaxTime
// past 24 h, which is what keeps a 23:00 → 02:00 session one block.
const SLOT_MIN = `${pad(PLANNING_DAY_START_HOUR)}:00:00`
const SLOT_MAX = `${24 + PLANNING_DAY_END_HOUR}:00:00`
// FullCalendar's default long press is 1 s on touch, which reads as "nothing
// happens" on a phone. A third of that still leaves a plain swipe to scroll.
const LONG_PRESS_MS = 350

// Night rows (00:00 → 04:00) get a darker lane and a firmer line at midnight,
// so "after midnight" reads at a glance on a grid that doesn't end at 24:00.
function nightClasses(arg: SlotLaneContentArg | SlotLabelContentArg): string[] {
  if (!arg.date) return []
  const h = arg.date.getHours()
  const classes: string[] = []
  if (h < PLANNING_DAY_START_HOUR) classes.push('lpm-night')
  if (h === 0 && arg.date.getMinutes() === 0) classes.push('lpm-midnight')
  return classes
}

export default function PlanningCalendar({
  days, blocks, now, selectable, onSelectSlot, onNewSlot, onBlockClick, onBlockMove,
}: PlanningCalendarProps) {
  const { t, i18n } = useTranslation()
  const locale = localeOf(i18n.language)
  // Same breakpoint as Tailwind's md: below it, one day at a time.
  const isWide = useMediaQuery('(min-width: 768px)')
  const calendarRef = useRef<FullCalendar>(null)

  // The day shown on a phone: the current planning day while the LAN is on
  // (01:30 on Sunday still shows Saturday night), else the LAN's first day.
  const currentDay = planningDayOf(now ? new Date(now) : new Date())
  const [narrowDay, setNarrowDay] = useState(() => (days.includes(currentDay) ? currentDay : days[0]))
  const dayIndex = Math.max(0, days.indexOf(narrowDay))

  const goTo = (index: number) => {
    const day = days[index]
    if (!day) return
    setNarrowDay(day)
    calendarRef.current?.getApi().gotoDate(day)
  }

  const events: EventInput[] = useMemo(() => blocks.map((b) => {
    const swatch = swatchFor(b.color, b.game)
    const locked = b.status === 'locked'
    return {
      id: String(b.id),
      title: b.game,
      start: b.start,
      end: b.end,
      editable: b.editable,
      classNames: ['lpm-ev', locked ? 'lpm-ev--locked' : 'lpm-ev--proposed'],
      // Locked = filled with its colour; proposed = its colour as an outline
      // over a faint tint, hatched in eventContent below.
      backgroundColor: locked ? swatch.hex : hexToRgba(swatch.hex, 0.1),
      borderColor: swatch.hex,
      textColor: locked ? swatch.textHex : '#FAFAFA',
      extendedProps: { status: b.status, yesCount: b.yesCount, mine: b.mine, hex: swatch.hex },
    }
  }), [blocks])

  const renderEvent = (arg: EventContentArg) => {
    const { event } = arg
    const range = event.start && event.end ? `${hhmm(event.start)}–${hhmm(event.end)}` : ''
    // A selection being drawn is a mirror with no block behind it.
    if (arg.isMirror && !event.extendedProps.status) {
      return (
        <div className="lpm-ev-body">
          <span className="lpm-ev-title lpm-ev-title--new">{t('planning.cal.newSlot')}</span>
          <span className="lpm-ev-time">{range}</span>
        </div>
      )
    }
    const proposed = event.extendedProps.status === 'proposed'
    const hex = event.extendedProps.hex as string
    const yesCount = event.extendedProps.yesCount as number
    const tagCls = `lpm-ev-tag${event.extendedProps.mine === true ? ' lpm-ev-tag--mine' : ''}`
    // An hour or less has no room for a third line (it was cut in half at
    // 390 px): the count rides on the time's line, the dashed hatching
    // already says "in vote".
    const short = !!(event.start && event.end) && event.end.getTime() - event.start.getTime() <= 60 * 60_000
    return (
      <div
        className="lpm-ev-body"
        style={proposed
          ? { backgroundImage: `repeating-linear-gradient(135deg, ${hexToRgba(hex, 0.3)} 0 3px, transparent 3px 9px)` }
          : undefined}
      >
        <span className="lpm-ev-title">{event.title}</span>
        {proposed && short ? (
          <span className="lpm-ev-row">
            <span className="lpm-ev-time">{range}</span>
            <span className={`${tagCls} lpm-ev-tag--inline`} title={t('planning.cal.inVote', { count: yesCount })}>
              {yesCount} ✓
            </span>
          </span>
        ) : (
          <span className="lpm-ev-time">{range}</span>
        )}
        {proposed && !short && <span className={tagCls}>{t('planning.cal.inVote', { count: yesCount })}</span>}
      </div>
    )
  }

  // "Today" is the planning day, not the calendar date: at 00:30 the night
  // still belongs to the evening before, which is also the column the "now"
  // line runs through (FullCalendar's own isToday would mark the next one).
  const isCurrentDay = (date: Date) => dayISO(date) === currentDay
  const renderDayHeader = (arg: DayHeaderContentArg) => (
    <div className={`lpm-dayhead${isCurrentDay(arg.date) ? ' is-today' : ''}`}>
      <span className="lpm-dayhead-wd">{arg.date.toLocaleDateString(locale, { weekday: 'short' })}</span>
      <span className="lpm-dayhead-num">{arg.date.getDate()}</span>
    </div>
  )

  const handleMove = (arg: EventDropArg | EventResizeDoneArg) => {
    const { event } = arg
    if (!onBlockMove || !event.start || !event.end) {
      arg.revert()
      return
    }
    onBlockMove(Number(event.id), toNaiveISO(event.start), toNaiveISO(event.end), arg.revert)
  }

  if (days.length === 0) return null

  const navBtn =
    'h-10 w-10 flex-shrink-0 flex items-center justify-center border border-border text-muted-foreground ' +
    'hover:text-accent hover:border-accent transition-colors disabled:opacity-30 disabled:pointer-events-none'
  const newBtn =
    'min-h-[40px] px-3 flex items-center justify-center gap-1.5 font-mono-label text-[10px] border border-accent ' +
    'text-accent hover:bg-accent hover:text-accent-foreground transition-colors'
  const newSlotDay = isWide ? (days.includes(currentDay) ? currentDay : days[0]) : narrowDay
  const newSlotButton = selectable && onNewSlot && (
    <button type="button" className={newBtn} onClick={() => onNewSlot(newSlotDay)}>
      <Plus size={12} strokeWidth={2} /> {t('planning.cal.newSlot')}
    </button>
  )

  return (
    <div className="lpm-cal border border-border bg-card">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-3 py-3 border-b border-border">
        {!isWide && (
          <div className="flex items-center gap-2">
            <button type="button" className={navBtn} onClick={() => goTo(dayIndex - 1)} disabled={dayIndex <= 0}
              aria-label={t('planning.cal.prevDay')} title={t('planning.cal.prevDay')}>
              <ChevronLeft size={16} strokeWidth={1.5} />
            </button>
            <div className="flex-1 min-w-0 text-center">
              <p className={`font-mono-label text-[11px] truncate ${narrowDay === currentDay ? 'text-accent' : 'text-foreground'}`}>
                {dayLabel(narrowDay, locale)}
              </p>
              <p className="font-mono-label text-[10px] text-muted-foreground mt-0.5">
                {t('planning.cal.dayOf', { n: dayIndex + 1, total: days.length })}
              </p>
            </div>
            <button type="button" className={navBtn} onClick={() => goTo(dayIndex + 1)} disabled={dayIndex >= days.length - 1}
              aria-label={t('planning.cal.nextDay')} title={t('planning.cal.nextDay')}>
              <ChevronRight size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
        {/* A phone gets the button on its own row and no legend: the blocks'
            "en vote" tag says what the hatching means, and the bar has no
            room left at 390 px. */}
        {!isWide && newSlotButton}
        {isWide && (
          <>
            <p className="font-mono-label text-[11px] text-foreground">
              {dayLabel(days[0], locale, 'short')}
              <span className="text-muted-foreground"> → </span>
              {dayLabel(days[days.length - 1], locale)}
            </p>
            <div className="flex items-center justify-end gap-4 font-mono-label text-[10px] text-muted-foreground ml-auto">
              <span className="flex items-center gap-1.5">
                <span className="lpm-legend lpm-legend--locked" aria-hidden />
                {t('planning.cal.legendLocked')}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="lpm-legend lpm-legend--proposed" aria-hidden />
                {t('planning.cal.legendProposed')}
              </span>
              {newSlotButton}
            </div>
          </>
        )}
      </div>

      <FullCalendar
        // Remount across the md breakpoint rather than juggling changeView:
        // the two layouts differ in view, initial date and day headers.
        key={isWide ? 'wide' : 'narrow'}
        ref={calendarRef}
        plugins={[timeGridPlugin, interactionPlugin]}
        locales={[frLocale]}
        locale={i18n.language?.startsWith('fr') ? 'fr' : 'en'}
        views={{ lanDays: { type: 'timeGrid', duration: { days: days.length } } }}
        initialView={isWide ? 'lanDays' : 'timeGridDay'}
        initialDate={isWide ? days[0] : narrowDay}
        // Navigation is ours (bounded to the LAN): FullCalendar's own toolbar
        // brings rounded, Bootstrap-like buttons we would only restyle away.
        headerToolbar={false}
        // On a phone the bar above already names the day.
        dayHeaders={isWide}
        dayHeaderContent={renderDayHeader}
        dayHeaderClassNames={(arg) => (isCurrentDay(arg.date) ? ['lpm-today'] : [])}
        allDaySlot={false}
        slotMinTime={SLOT_MIN}
        slotMaxTime={SLOT_MAX}
        slotDuration="00:30:00"
        slotLabelInterval="01:00"
        slotLabelFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        slotLaneClassNames={nightClasses}
        slotLabelClassNames={nightClasses}
        // The page scrolls, not the calendar: a scroll area inside a
        // scrolling page is a trap on a phone.
        height="auto"
        stickyHeaderDates
        nowIndicator
        {...(now ? { now } : {})}
        selectable={selectable}
        selectMirror
        selectAllow={(span) => fitsOnePlanningDay(span.start, span.end, days)}
        select={(arg) => {
          onSelectSlot?.(toNaiveISO(arg.start), toNaiveISO(arg.end))
          // The dialog the page opens takes over; a selection left drawn
          // behind it would still be there after a cancel.
          arg.view.calendar.unselect()
        }}
        editable
        eventAllow={(span) => fitsOnePlanningDay(span.start, span.end, days)}
        eventDrop={handleMove}
        eventResize={handleMove}
        eventClick={(arg) => onBlockClick?.(Number(arg.event.id))}
        selectLongPressDelay={LONG_PRESS_MS}
        eventLongPressDelay={LONG_PRESS_MS}
        // Overlapping blocks side by side, never stacked on top of each other.
        slotEventOverlap={false}
        eventContent={renderEvent}
        events={events}
      />
    </div>
  )
}
