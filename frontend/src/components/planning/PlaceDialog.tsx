import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarPlus } from 'lucide-react'
import type { ScheduleBlock } from '../../types'
import Button from '../ui/Button'
import { localeOf, slotISO, slotLabel } from '../../lib/planningTime'
import PlanningDialog from './PlanningDialog'
import SlotFields, { SlotValue } from './SlotFields'

/**
 * "Place" a proposal from before 1.6.0, which has a game but no time: pick a
 * day of the LAN and a start and end on the half hour. Its old hour votes
 * stay in the database but count for nothing; once placed, the crew answers
 * the new slot like any proposal.
 */
export default function PlaceDialog({
  block,
  days,
  initial,
  onPlace,
  onClose,
}: {
  block: ScheduleBlock
  days: string[]
  initial: SlotValue
  onPlace: (start: string, end: string) => Promise<boolean>
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [slot, setSlot] = useState<SlotValue>(initial)
  const [busy, setBusy] = useState(false)
  const start = slotISO(slot.day, slot.start)
  const end = slotISO(slot.day, slot.end)

  const place = async () => {
    setBusy(true)
    if (!(await onPlace(start, end))) setBusy(false)
  }

  return (
    <PlanningDialog
      label={t('planning.toPlace.placeTitle', { game: block.game })}
      onClose={onClose}
      busy={busy}
      header={
        <>
          <p className="font-mono-label text-accent">{t('planning.toPlace.placeLabel')}</p>
          <p className="font-black text-xl tracking-tight text-foreground break-words">{block.game}</p>
          <p className="font-mono-label text-[11px] text-muted-foreground mt-1">{slotLabel(start, end, localeOf(i18n.language))}</p>
        </>
      }
      footer={
        <div className="flex gap-3">
          <Button onClick={place} disabled={busy} className="flex-1 min-w-0 min-h-[48px]">
            <CalendarPlus size={14} /> {t('planning.toPlace.place')}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy} className="min-h-[48px]">
            {t('common.cancel')}
          </Button>
        </div>
      }
    >
      <SlotFields days={days} value={slot} onChange={setSlot} disabled={busy} />
      <p className="text-xs text-muted-foreground">{t('planning.toPlace.placeHint')}</p>
    </PlanningDialog>
  )
}
