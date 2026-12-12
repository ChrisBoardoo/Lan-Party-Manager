import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useLoad } from '../hooks/useLoad'
import { eventsApi, planningApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { formatDate } from '../lib/formatDate'
import { isUpcoming } from '../lib/eventDates'
import {
  answerDayAllowed, blockSlot, daysBetween, localeOf, slotLabel, slotOffsetOf, suggestedSlot, toNaiveISO,
} from '../lib/planningTime'
import type { ScheduleBlock } from '../types'
import LoadError from '../components/ui/LoadError'
import PlanningCalendar, { PlanningCalendarBlock } from '../components/planning/PlanningCalendar'
import NewSlotDialog, { NewSlot } from '../components/planning/NewSlotDialog'
import BlockDialog, { BlockPatch } from '../components/planning/BlockDialog'
import PlaceDialog from '../components/planning/PlaceDialog'
import ProposalLists from '../components/planning/ProposalLists'
import type { SlotValue } from '../components/planning/SlotFields'

// The planning of a LAN (1.6.0, md/1.plan/planning_refonte_google_calendar.md):
// one calendar for the whole event. Select a slot on the grid (a long press
// on a phone, or the "New slot" button), then lock it or propose it to the
// crew; proposals are answered on their slot ("I'm in" / "can't make it"),
// on the block or in the list under the calendar. Blocks are dragged and
// resized by whoever may edit them. FullCalendar comes with this page, which
// App.tsx loads lazily.

type Dialog =
  | { kind: 'new'; slot: SlotValue }
  | { kind: 'block'; id: number }
  | { kind: 'place'; id: number; slot: SlotValue }

export default function Planning() {
  const { user } = useAuth()
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const isAdmin = user?.role === 'admin'
  const locale = localeOf(i18n.language)
  const eventSelectId = useId()

  // ── Which event ─────────────────────────────────────────────────────────────
  const eventsLoad = useLoad(() => eventsApi.getAll(), [])
  const events = useMemo(() => eventsLoad.data ?? [], [eventsLoad.data])
  const [chosenId, setChosenId] = useState<number | null>(null)
  // By default the LAN running now or the next one, else the most recent.
  const defaultId = useMemo(() => {
    const upcoming = events.filter((e) => isUpcoming(e.end_date)).sort((a, b) => a.start_date.localeCompare(b.start_date))
    return (upcoming[0] ?? [...events].sort((a, b) => b.start_date.localeCompare(a.start_date))[0])?.id ?? null
  }, [events])
  const eventId = chosenId ?? defaultId

  // ── Its planning ────────────────────────────────────────────────────────────
  const plan = useLoad(
    () => (eventId == null ? Promise.resolve(null) : planningApi.getEvent(eventId)),
    [eventId],
  )
  const data = plan.data
  const setData = plan.setData
  const days = useMemo(() => (data ? daysBetween(data.event_start, data.event_end) : []), [data])

  // "Next up" moves on by itself while the page stays open (a projector, a
  // phone left on the table): one tick a minute, cleared on unmount.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])

  const [dialog, setDialog] = useState<Dialog | null>(null)
  // Blocks with an answer in flight (a double tap answers once). Bounded by
  // the event's blocks.
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(new Set())

  const blocks = useMemo(() => data?.blocks ?? [], [data])
  const placed = useMemo(() => blocks.filter((b) => blockSlot(b) !== null), [blocks])
  const pending = useMemo(
    () => placed
      .filter((b) => b.status === 'proposed')
      .sort((a, b) => (a.proposed_start ?? '').localeCompare(b.proposed_start ?? '')),
    [placed],
  )
  const toPlace = useMemo(() => blocks.filter((b) => blockSlot(b) === null), [blocks])

  const calendarBlocks: PlanningCalendarBlock[] = useMemo(() => placed.map((b) => {
    const slot = blockSlot(b)!
    return {
      id: b.id, game: b.game, status: b.status, start: slot.start, end: slot.end, color: b.color,
      yesCount: b.yes_count, mine: b.my_response, editable: b.can_edit,
    }
  }), [placed])

  const nowISO = toNaiveISO(now)
  const nextUp = useMemo(
    () => placed
      .filter((b) => b.status === 'locked' && (b.locked_end ?? '') > nowISO)
      .sort((a, b) => (a.locked_start ?? '').localeCompare(b.locked_start ?? ''))[0],
    [placed, nowISO],
  )

  const canCreate = !!data && (data.can_propose || isAdmin)
  const canVote = !!data && (data.can_vote || isAdmin)
  const proMode = !!data && !data.can_propose && !data.can_vote

  /** Why the caller can't answer this proposal now, or nothing. */
  const answerState = useCallback((block: ScheduleBlock): { allowed: boolean; reason?: string } => {
    if (!data || !block.proposed_start) return { allowed: false }
    if (!canVote) return { allowed: false, reason: t('planning.votingDisabled') }
    if (!data.is_attending) return { allowed: false, reason: t('planning.rsvpToVote') }
    if (!answerDayAllowed(block.proposed_start, data)) return { allowed: false, reason: t('planning.answer.outsideWindow') }
    return { allowed: true }
  }, [data, canVote, t])

  // ── Writes: the server's answer replaces the block; a refusal is a toast ────
  const replaceBlock = useCallback((updated: ScheduleBlock) => {
    setData((d) => (d ? { ...d, blocks: d.blocks.map((b) => (b.id === updated.id ? updated : b)) } : d))
  }, [setData])

  const attempt = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    try {
      return await action()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      return null
    }
  }, [push, t])

  const createBlock = async (slot: NewSlot): Promise<boolean> => {
    if (eventId == null) return false
    const created = await attempt(() => planningApi.createBlock(eventId, slot))
    if (!created) return false
    setData((d) => (d ? { ...d, blocks: [...d.blocks, created] } : d))
    setDialog(null)
    push(t(slot.lock ? 'planning.toast.locked' : 'planning.toast.proposed', { game: created.game }), 'success')
    return true
  }

  const answer = async (block: ScheduleBlock, available: boolean | null) => {
    if (busyIds.has(block.id)) return
    setBusyIds((ids) => new Set(ids).add(block.id))
    const updated = await attempt(() => planningApi.setResponse(block.id, available))
    if (updated) replaceBlock(updated)
    setBusyIds((ids) => {
      const next = new Set(ids)
      next.delete(block.id)
      return next
    })
  }

  const moveBlock = async (id: number, start: string, end: string, revert: () => void) => {
    const updated = await attempt(() => planningApi.updateBlock(id, { start, end }))
    if (updated) replaceBlock(updated)
    else revert()
  }

  const saveBlock = async (block: ScheduleBlock, patch: BlockPatch): Promise<boolean> => {
    const updated = await attempt(() => planningApi.updateBlock(block.id, patch))
    if (updated) replaceBlock(updated)
    return !!updated
  }

  const lockBlock = async (block: ScheduleBlock) => {
    const updated = await attempt(() => planningApi.lockBlock(block.id))
    if (updated) replaceBlock(updated)
  }

  const unlockBlock = async (block: ScheduleBlock) => {
    const updated = await attempt(() => planningApi.unlockBlock(block.id))
    if (updated) replaceBlock(updated)
  }

  const deleteBlock = async (block: ScheduleBlock) => {
    const done = await attempt(() => planningApi.deleteBlock(block.id))
    if (done === null) return
    setData((d) => (d ? { ...d, blocks: d.blocks.filter((b) => b.id !== block.id) } : d))
    setDialog(null)
  }

  const placeBlock = async (block: ScheduleBlock, start: string, end: string): Promise<boolean> => {
    const updated = await attempt(() => planningApi.updateBlock(block.id, { start, end }))
    if (!updated) return false
    replaceBlock(updated)
    setDialog(null)
    return true
  }

  // ── Opening dialogs ─────────────────────────────────────────────────────────
  const openNewFromSelection = (start: string, end: string) => {
    const from = slotOffsetOf(start)
    const to = slotOffsetOf(end)
    if (!from || !to) return
    setDialog({ kind: 'new', slot: { day: from.day, start: from.offset, end: to.offset } })
  }

  const openNewOnDay = (day: string) => {
    const suggested = suggestedSlot(days, new Date())
    setDialog({ kind: 'new', slot: suggested.day === day ? suggested : { day, start: 600, end: 720 } })
  }

  const openPlace = (block: ScheduleBlock) => {
    setDialog({ kind: 'place', id: block.id, slot: suggestedSlot(days, new Date()) })
  }

  const confirmDelete = async (block: ScheduleBlock) => {
    if (await confirm({ message: t('planning.deleteConfirm', { game: block.game }), destructive: true })) {
      void deleteBlock(block)
    }
  }

  const dialogBlock = dialog && dialog.kind !== 'new' ? blocks.find((b) => b.id === dialog.id) : undefined

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <div className="flex items-center gap-3 mb-2">
        <CalendarClock size={22} strokeWidth={1.5} className="text-accent" />
        <h1 className="text-3xl font-black tracking-tight text-foreground">{t('planning.title')}</h1>
      </div>
      <p className="text-sm text-muted-foreground mb-6 max-w-2xl">{t('planning.subtitle')}</p>

      {eventsLoad.error ? (
        <LoadError message={eventsLoad.error} onRetry={eventsLoad.retry} />
      ) : (
        <>
          {events.length > 1 && (
            <label htmlFor={eventSelectId} className="mb-6 flex items-center gap-3 flex-wrap">
              <span className="font-mono-label text-muted-foreground">{t('planning.event')}</span>
              <select
                id={eventSelectId}
                aria-label={t('planning.event')}
                value={eventId ?? ''}
                onChange={(e) => { setChosenId(Number(e.target.value)); setDialog(null) }}
                className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none max-w-full"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title} — {formatDate(e.start_date)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {eventsLoad.loading || (plan.loading && !data) ? (
            <div className="p-12 text-center">
              <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
            </div>
          ) : plan.error ? (
            <LoadError message={plan.error} onRetry={plan.retry} />
          ) : !data || days.length === 0 ? (
            <div className="border border-border bg-card p-12 text-center">
              <p className="text-muted-foreground">{t('planning.noEvents')}</p>
            </div>
          ) : (
            <>
              {/* Who may do what in this event's mode. */}
              <div className="space-y-1 mb-4">
                {proMode && !isAdmin && <p className="text-sm text-muted-foreground">{t('planning.proMode')}</p>}
                {!proMode && !canCreate && <p className="text-sm text-muted-foreground">{t('planning.proposingDisabled')}</p>}
                {!data.is_attending && <p className="text-sm text-accent">{t('planning.rsvpToVote')}</p>}
                {data.is_attending && !canVote && !proMode && (
                  <p className="text-sm text-muted-foreground">{t('planning.votingDisabled')}</p>
                )}
              </div>

              {nextUp && (
                <button
                  type="button"
                  onClick={() => setDialog({ kind: 'block', id: nextUp.id })}
                  className="w-full flex items-center gap-3 px-4 py-2.5 mb-3 border border-border bg-card text-left hover:border-border-hover transition-colors"
                >
                  <span className="w-2 h-2 rounded-full bg-accent flex-shrink-0 animate-pulse" aria-hidden />
                  {/* Two lines: on a phone, label + slot + name on one line
                      left the game's name as "Tourn…". */}
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono-label text-[10px] text-muted-foreground">
                      {t('planning.calendar.nextUp')}
                      <span className="text-accent tabular-nums"> · {slotLabel(nextUp.locked_start!, nextUp.locked_end!, locale)}</span>
                    </span>
                    <span className="block text-sm font-semibold text-foreground truncate">{nextUp.game}</span>
                  </span>
                </button>
              )}

              <PlanningCalendar
                key={`event-${data.event_id}`}
                days={days}
                blocks={calendarBlocks}
                selectable={canCreate}
                onSelectSlot={openNewFromSelection}
                onNewSlot={openNewOnDay}
                onBlockClick={(id) => setDialog({ kind: 'block', id })}
                onBlockMove={moveBlock}
              />

              <ProposalLists
                pending={pending}
                toPlace={toPlace}
                busyIds={busyIds}
                answerState={answerState}
                onOpen={(block) => setDialog({ kind: 'block', id: block.id })}
                onAnswer={answer}
                onPlace={openPlace}
                onDelete={confirmDelete}
              />

              {dialog?.kind === 'new' && (
                <NewSlotDialog
                  eventId={data.event_id}
                  days={days}
                  initial={dialog.slot}
                  canLock={canCreate}
                  onCreate={createBlock}
                  onClose={() => setDialog(null)}
                />
              )}
              {dialog?.kind === 'block' && dialogBlock && (
                <BlockDialog
                  // A fresh dialog per block: its edit fields start from that block.
                  key={`block-${dialogBlock.id}`}
                  block={dialogBlock}
                  days={days}
                  eventId={data.event_id}
                  answer={answerState(dialogBlock)}
                  onAnswer={(value) => answer(dialogBlock, value)}
                  onLock={() => lockBlock(dialogBlock)}
                  onUnlock={() => unlockBlock(dialogBlock)}
                  onSave={(patch) => saveBlock(dialogBlock, patch)}
                  onDelete={() => deleteBlock(dialogBlock)}
                  onClose={() => setDialog(null)}
                />
              )}
              {dialog?.kind === 'place' && dialogBlock && (
                <PlaceDialog
                  block={dialogBlock}
                  days={days}
                  initial={dialog.slot}
                  onPlace={(start, end) => placeBlock(dialogBlock, start, end)}
                  onClose={() => setDialog(null)}
                />
              )}
            </>
          )}
        </>
      )}
    </main>
  )
}
