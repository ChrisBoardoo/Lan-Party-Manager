import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PLANNING_DAY_MINUTES, PLANNING_DAY_START_HOUR, START_OFFSETS, dayLabel, endOffsetsAfter, localeOf, offsetLabel,
} from '../../lib/planningTime'

/** A slot as the selects hold it: a day of the LAN and two offsets in
 *  minutes after its 10:00 (lib/planningTime.ts, slotISO turns them back
 *  into naive times). */
export interface SlotValue {
  day: string
  start: number
  end: number
}

// Offsets from midnight on: those times are on the next date.
const MIDNIGHT = (24 - PLANNING_DAY_START_HOUR) * 60

/**
 * Day, start and end of a slot, on the half hour. The end may pass midnight
 * up to 04:00, marked "next morning", so a 23:00 → 02:00 session is picked
 * like any other — the way to set a slot on a phone, where dragging on the
 * grid is unreliable.
 */
export default function SlotFields({
  days,
  value,
  onChange,
  disabled,
}: {
  days: string[]
  value: SlotValue
  onChange: (slot: SlotValue) => void
  disabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = localeOf(i18n.language)
  const id = useId()
  const label = 'font-mono-label text-muted-foreground block mb-1.5'
  const select = 'w-full h-12 px-3 bg-input border border-border text-foreground text-base focus:border-accent outline-none'
  const option = (offset: number) =>
    offset >= MIDNIGHT ? `${offsetLabel(offset)} · ${t('planning.form.nextMorning')}` : offsetLabel(offset)

  const setStart = (start: number) => {
    // Keep the duration when it still fits, else the shortest slot.
    const length = value.end - value.start
    const end = Math.min(start + Math.max(length, 30), PLANNING_DAY_MINUTES)
    onChange({ ...value, start, end })
  }

  return (
    <div className="grid grid-cols-2 gap-3">
      <label htmlFor={`${id}-day`} className="col-span-2 block min-w-0">
        <span className={label}>{t('planning.day')}</span>
        <select
          id={`${id}-day`}
          aria-label={t('planning.day')}
          className={select}
          value={value.day}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, day: e.target.value })}
        >
          {days.map((d) => <option key={d} value={d}>{dayLabel(d, locale)}</option>)}
        </select>
      </label>
      <label htmlFor={`${id}-start`} className="block min-w-0">
        <span className={label}>{t('planning.start')}</span>
        <select
          id={`${id}-start`}
          aria-label={t('planning.start')}
          className={select}
          value={value.start}
          disabled={disabled}
          onChange={(e) => setStart(Number(e.target.value))}
        >
          {START_OFFSETS.map((o) => <option key={o} value={o}>{option(o)}</option>)}
        </select>
      </label>
      <label htmlFor={`${id}-end`} className="block min-w-0">
        <span className={label}>{t('planning.end')}</span>
        <select
          id={`${id}-end`}
          aria-label={t('planning.end')}
          className={select}
          value={value.end}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, end: Number(e.target.value) })}
        >
          {endOffsetsAfter(value.start).map((o) => <option key={o} value={o}>{option(o)}</option>)}
        </select>
      </label>
    </div>
  )
}
