import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, Vote } from 'lucide-react'
import Button from '../ui/Button'
import GamePicker, { GamePick } from '../GamePicker'
import { useFavoriteGameIds } from '../../hooks/useFavoriteGameIds'
import { localeOf, slotISO, slotLabel } from '../../lib/planningTime'
import ColorPicker from './ColorPicker'
import PlanningDialog from './PlanningDialog'
import SlotFields, { SlotValue } from './SlotFields'

export interface NewSlot {
  game: string
  color: string | null
  start: string
  end: string
  lock: boolean
}

/**
 * "New slot": what a selection on the grid (or the "New slot" button) opens.
 * The game is free text over the catalog, favourites first; the slot comes
 * from the selection and can be adjusted here (on a phone, that's how a slot
 * gets its end). Then lock it ("it's set") or propose it to the crew.
 * `onCreate` resolves true once the block exists (the page closes the dialog
 * and shows it); on false the dialog stays open, the error already toasted.
 */
export default function NewSlotDialog({
  eventId,
  days,
  initial,
  canLock,
  onCreate,
  onClose,
}: {
  eventId: number
  days: string[]
  initial: SlotValue
  canLock: boolean
  onCreate: (slot: NewSlot) => Promise<boolean>
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const favoriteIds = useFavoriteGameIds()
  const [game, setGame] = useState<GamePick>({ game_name: '' })
  const [gameError, setGameError] = useState<string | undefined>()
  const [color, setColor] = useState<string | null>(null)
  const [slot, setSlot] = useState<SlotValue>(initial)
  const [busy, setBusy] = useState<'lock' | 'propose' | null>(null)

  const start = slotISO(slot.day, slot.start)
  const end = slotISO(slot.day, slot.end)
  const title = t('planning.form.newTitle')

  const submit = async (lock: boolean) => {
    const name = game.game_name.trim()
    if (!name) {
      setGameError(t('planning.form.gameRequired'))
      return
    }
    setBusy(lock ? 'lock' : 'propose')
    const created = await onCreate({ game: name, color, start, end, lock })
    if (!created) setBusy(null)
  }

  return (
    <PlanningDialog
      label={title}
      onClose={onClose}
      busy={busy !== null}
      header={
        <>
          <p className="font-mono-label text-accent">{title}</p>
          <p className="font-mono-label text-[11px] text-foreground mt-1">{slotLabel(start, end, localeOf(i18n.language))}</p>
        </>
      }
      footer={
        <div className="flex gap-3">
          <Button
            onClick={() => submit(false)}
            disabled={busy !== null}
            className="flex-1 min-w-0 min-h-[48px] !px-3 !whitespace-normal text-center leading-tight"
          >
            <Vote size={14} /> {t('planning.form.propose')}
          </Button>
          {canLock && (
            <Button
              variant="outline"
              onClick={() => submit(true)}
              disabled={busy !== null}
              className="flex-1 min-w-0 min-h-[48px] !px-3 !whitespace-normal text-center leading-tight"
            >
              <Lock size={14} /> {t('planning.form.lock')}
            </Button>
          )}
        </div>
      }
    >
      <GamePicker
        value={game}
        onChange={(pick) => { setGame(pick); setGameError(undefined) }}
        eventId={eventId}
        error={gameError}
        label={t('planning.form.game')}
        placeholder={t('planning.form.gamePlaceholder')}
        favoriteIds={favoriteIds}
        newGameHint={false}
      />
      <SlotFields days={days} value={slot} onChange={setSlot} disabled={busy !== null} />
      <ColorPicker value={color} game={game.game_name} onChange={setColor} disabled={busy !== null} />
      {canLock && <p className="text-xs text-muted-foreground">{t('planning.form.hint')}</p>}
    </PlanningDialog>
  )
}
