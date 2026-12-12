import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConfirm } from '../../contexts/ConfirmContext'
import { Lock, Pencil, Trash2, Unlock } from 'lucide-react'
import type { ScheduleBlock } from '../../types'
import Button from '../ui/Button'
import GamePicker, { GamePick } from '../GamePicker'
import { useFavoriteGameIds } from '../../hooks/useFavoriteGameIds'
import { swatchFor } from '../../lib/calendarColors'
import { blockSlot, dayLabel, localeOf, slotISO, slotOffsetOf, timeLabel } from '../../lib/planningTime'
import ColorPicker from './ColorPicker'
import PlanningDialog from './PlanningDialog'
import ResponseButtons from './ResponseButtons'
import SlotFields, { SlotValue } from './SlotFields'

/** What a save sends: only the fields that changed (PATCH keeps the rest). */
export interface BlockPatch {
  game?: string
  color?: string | null
  start?: string
  end?: string
}

/**
 * A block's details: author, slot, the crew's answers (a proposal), and what
 * the caller may do — answer, lock or unlock, edit the game, colour and slot,
 * delete. Every action resolves once the page has applied the result (or
 * toasted the error); the dialog only tracks which one is in flight.
 */
export default function BlockDialog({
  block,
  days,
  eventId,
  answer,
  onAnswer,
  onLock,
  onUnlock,
  onSave,
  onDelete,
  onClose,
}: {
  block: ScheduleBlock
  days: string[]
  eventId: number
  /** Whether the caller may answer this proposal now, and if not, why. */
  answer: { allowed: boolean; reason?: string }
  onAnswer: (available: boolean | null) => Promise<void>
  onLock: () => Promise<void>
  onUnlock: () => Promise<void>
  onSave: (patch: BlockPatch) => Promise<boolean>
  onDelete: () => Promise<void>
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { confirm } = useConfirm()
  const locale = localeOf(i18n.language)
  const favoriteIds = useFavoriteGameIds()
  const slot = blockSlot(block)
  const locked = block.status === 'locked'
  const swatch = swatchFor(block.color, block.game)

  const [busy, setBusy] = useState<string | null>(null)
  const run = async (what: string, action: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await action()
    } finally {
      setBusy(null)
    }
  }

  // Edit mode: the fields start from the block as it is now.
  const [editing, setEditing] = useState(false)
  const [game, setGame] = useState<GamePick>({ game_name: block.game })
  const [color, setColor] = useState<string | null>(block.color)
  const initialSlot = (): SlotValue | null => {
    if (!slot) return null
    const from = slotOffsetOf(slot.start)
    const to = slotOffsetOf(slot.end)
    return from && to ? { day: from.day, start: from.offset, end: to.offset } : null
  }
  const [slotValue, setSlotValue] = useState<SlotValue | null>(initialSlot)

  const startEditing = () => {
    setGame({ game_name: block.game })
    setColor(block.color)
    setSlotValue(initialSlot())
    setEditing(true)
  }

  const save = () => run('save', async () => {
    const patch: BlockPatch = {}
    const name = game.game_name.trim()
    if (name && name !== block.game) patch.game = name
    if (color !== block.color) patch.color = color
    if (slotValue && slot) {
      const start = slotISO(slotValue.day, slotValue.start)
      const end = slotISO(slotValue.day, slotValue.end)
      if (start !== slot.start) patch.start = start
      if (end !== slot.end) patch.end = end
    }
    if (Object.keys(patch).length === 0 || (await onSave(patch))) setEditing(false)
  })

  const remove = async () => {
    if (!(await confirm({ message: t('planning.deleteConfirm', { game: block.game }), destructive: true }))) return
    void run('delete', onDelete)
  }

  const statusLabel = locked
    ? t('planning.status.locked')
    : slot ? t('planning.status.proposed') : t('planning.status.toPlace')
  const actionCls = 'flex-1 min-w-0 min-h-[44px] !px-3 !whitespace-normal text-center leading-tight'

  return (
    <PlanningDialog
      label={block.game}
      onClose={onClose}
      busy={busy !== null}
      header={
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-1.5 self-stretch flex-shrink-0" style={{ backgroundColor: swatch.hex }} aria-hidden />
          <div className="min-w-0">
            <p className={`font-mono-label text-[10px] ${locked ? 'text-foreground' : 'text-accent'}`}>{statusLabel}</p>
            <p className="font-black text-xl tracking-tight text-foreground break-words">{block.game}</p>
            {slot && (
              <p className="font-mono-label text-[11px] text-muted-foreground mt-1">
                {dayLabel(slotOffsetOf(slot.start)?.day ?? slot.start.slice(0, 10), locale)} · {timeLabel(slot.start)}–{timeLabel(slot.end)}
              </p>
            )}
          </div>
        </div>
      }
      footer={
        editing ? (
          <div className="flex gap-3">
            <Button onClick={save} disabled={busy !== null || !game.game_name.trim()} className={actionCls}>
              {t('common.save')}
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy !== null} className="min-h-[44px]">
              {t('common.cancel')}
            </Button>
          </div>
        ) : block.can_edit || block.can_lock ? (
          <div className="flex gap-2">
            {block.can_lock && slot && (
              locked ? (
                <Button variant="outline" size="sm" onClick={() => run('unlock', onUnlock)} disabled={busy !== null} className={actionCls}>
                  <Unlock size={14} /> {t('planning.unlock')}
                </Button>
              ) : (
                <Button size="sm" onClick={() => run('lock', onLock)} disabled={busy !== null} className={actionCls}>
                  <Lock size={14} /> {t('planning.lock')}
                </Button>
              )
            )}
            {block.can_edit && (
              <Button variant="outline" size="sm" onClick={startEditing} disabled={busy !== null} className={actionCls}>
                <Pencil size={14} /> {t('planning.edit')}
              </Button>
            )}
            {block.can_edit && (
              <Button
                variant="danger"
                size="sm"
                onClick={remove}
                disabled={busy !== null}
                aria-label={t('common.delete')}
                title={t('common.delete')}
                className="min-h-[44px] !px-3"
              >
                <Trash2 size={14} />
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {editing ? (
        <>
          <GamePicker
            value={game}
            onChange={setGame}
            eventId={eventId}
            label={t('planning.form.game')}
            placeholder={t('planning.form.gamePlaceholder')}
            favoriteIds={favoriteIds}
            newGameHint={false}
          />
          {slotValue && <SlotFields days={days} value={slotValue} onChange={setSlotValue} disabled={busy !== null} />}
          <ColorPicker value={color} game={game.game_name || block.game} onChange={setColor} disabled={busy !== null} />
          {!locked && slot && block.yes_count + block.no_count > 0 && (
            <p className="text-xs text-muted-foreground">{t('planning.details.moveResets')}</p>
          )}
        </>
      ) : (
        <>
          {block.created_by_username && (
            <p className="text-sm text-muted-foreground">{t('planning.details.by', { name: block.created_by_username })}</p>
          )}

          {locked && <p className="text-sm text-foreground">{t('planning.details.lockedNote')}</p>}

          {!locked && !slot && <p className="text-sm text-muted-foreground">{t('planning.toPlace.note')}</p>}

          {!locked && slot && (
            <section className="space-y-3" aria-label={t('planning.details.answers')}>
              <p className="font-mono-label text-muted-foreground">
                {t('planning.details.counts', { yes: block.yes_count, no: block.no_count })}
              </p>
              {block.yes_users.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {block.yes_users.map((name) => (
                    <li key={name} className="px-2 py-1 border border-border text-xs text-foreground">{name}</li>
                  ))}
                </ul>
              )}
              <ResponseButtons
                mine={block.my_response}
                onAnswer={(value) => run('answer', () => onAnswer(value))}
                disabled={!answer.allowed || busy !== null}
                disabledReason={answer.reason}
              />
              {!answer.allowed && answer.reason && <p className="text-xs text-muted-foreground">{answer.reason}</p>}
              {block.my_response !== null && answer.allowed && (
                <button
                  type="button"
                  onClick={() => run('answer', () => onAnswer(null))}
                  disabled={busy !== null}
                  className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground underline underline-offset-4 min-h-[32px]"
                >
                  {t('planning.answer.takeBack')}
                </button>
              )}
            </section>
          )}
        </>
      )}
    </PlanningDialog>
  )
}
