import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { tournamentsApi, eventsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { formatSettings } from '../lib/matchSeries'
import { useToast } from '../contexts/ToastContext'
import { LanEvent, Tournament } from '../types'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'
import GamePicker, { GamePick } from './GamePicker'
import TournamentFormatFields, { DEFAULT_FORMAT, FormatValue } from './TournamentFormatFields'
import { Check, Plus, Users, User as UserIcon, X } from 'lucide-react'

interface TournamentForm {
  bracket_type: string
  event_type: 'team' | 'individual'
  max_team_size: number
  event_id: string
}

/**
 * Creates a tournament, or edits one still pending when `tournament` is given:
 * its game, format, team size and match format (BO, final BO, draws). The
 * server locks those once the bracket is generated, so the edit button only
 * shows before. Solo/team and the LAN aren't editable (TournamentUpdate has
 * neither).
 */
export default function CreateTournamentModal({
  onClose,
  onCreate,
  presetEventId,
  tournament,
}: {
  onClose: () => void
  onCreate: () => void
  presetEventId?: number
  tournament?: Tournament
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const isEditing = !!tournament
  const [events, setEvents] = useState<LanEvent[]>([])
  const { register, handleSubmit, watch, formState: { isSubmitting } } = useForm<TournamentForm>({
    defaultValues: tournament
      ? { bracket_type: tournament.bracket_type, event_type: tournament.event_type, max_team_size: tournament.max_team_size, event_id: '' }
      : { bracket_type: 'single_elimination', event_type: 'team', max_team_size: 2, event_id: '' },
  })
  const eventType = watch('event_type')
  const bracketType = watch('bracket_type')
  const formEventId = watch('event_id')
  const [game, setGame] = useState<GamePick>(
    tournament ? { game_name: tournament.game_name, game_id: tournament.game_id ?? undefined } : { game_name: '' }
  )
  const [gameError, setGameError] = useState<string | undefined>()
  const [format, setFormat] = useState<FormatValue>(
    tournament
      ? { bestOf: tournament.best_of, finalBestOf: tournament.final_best_of, allowDraws: tournament.allow_draws }
      : DEFAULT_FORMAT
  )

  useEffect(() => {
    // The LAN picker is optional: without the list the tournament is simply
    // created outside any LAN, so a failed load only hides it.
    if (presetEventId == null && !isEditing) {
      eventsApi.getAll().then(setEvents).catch(() => setEvents([]))
    }
  }, [presetEventId, isEditing])

  const onSubmit = async (data: TournamentForm) => {
    if (!game.game_name.trim()) {
      setGameError(t('tournaments.modal.gameNameRequired'))
      return
    }
    const bo = formatSettings(data.bracket_type, format.bestOf, format.finalBestOf, format.allowDraws)
    const maxTeamSize = data.event_type === 'individual' ? 1 : Number(data.max_team_size)
    try {
      if (tournament) {
        await tournamentsApi.update(tournament.id, {
          game_name: game.game_name.trim(),
          game_id: game.game_id,
          bracket_type: data.bracket_type,
          max_team_size: maxTeamSize,
          ...bo,
        })
      } else {
        await tournamentsApi.create({
          ...data,
          game_name: game.game_name.trim(),
          game_id: game.game_id,
          max_team_size: maxTeamSize,
          event_id: presetEventId ?? (data.event_id ? Number(data.event_id) : undefined),
          ...bo,
        })
      }
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      return
    }
    onCreate()
    onClose()
  }

  const title = isEditing ? t('tournaments.modal.editTournament') : t('tournaments.modal.newTournament')

  return (
    <div className="fixed inset-0 bg-background/90 z-50 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-card border border-border w-full max-w-md max-h-[94vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-border sticky top-0 bg-card z-10">
          <p className="font-mono-label text-accent">{title}</p>
          <button type="button" onClick={onClose} aria-label={t('common.close')}><X size={16} className="text-muted-foreground hover:text-foreground" /></button>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4">
          <GamePicker
            value={game}
            onChange={(pick) => { setGame(pick); setGameError(undefined) }}
            eventId={tournament?.event_id ?? presetEventId ?? (formEventId ? Number(formEventId) : undefined)}
            error={gameError}
          />
          {!isEditing && (
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('tournaments.modal.eventTypeLabel')}</label>
              <div className="grid grid-cols-2 gap-2">
                {(['team', 'individual'] as const).map((type) => (
                  <label
                    key={type}
                    className={`flex items-center justify-center gap-2 h-10 border cursor-pointer font-mono-label text-sm transition-colors ${
                      eventType === type
                        ? 'border-accent text-accent bg-accent/10'
                        : 'border-border text-muted-foreground hover:border-border-hover'
                    }`}
                  >
                    <input type="radio" value={type} {...register('event_type')} className="sr-only" />
                    {type === 'team' ? <Users size={13} /> : <UserIcon size={13} />}
                    {type === 'team' ? t('tournaments.modal.eventTypeTeam') : t('tournaments.modal.eventTypeIndividual')}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div>
            <label className="font-mono-label text-muted-foreground block mb-1.5">{t('tournaments.modal.bracketTypeLabel')}</label>
            <select
              className="w-full h-12 px-4 bg-input border border-border text-foreground focus:border-accent outline-none text-sm"
              {...register('bracket_type')}
            >
              <option value="single_elimination">{t('tournaments.modal.bracketSingleElim')}</option>
              <option value="round_robin">{t('tournaments.modal.bracketRoundRobin')}</option>
              <option value="groups_then_knockout">{t('tournaments.modal.bracketGroupsKnockout')}</option>
            </select>
          </div>
          {eventType === 'team' && (
            <Input
              label={t('tournaments.modal.maxTeamSizeLabel')}
              type="number"
              min={2}
              max={10}
              {...register('max_team_size', { required: true, min: 2, max: 10 })}
            />
          )}
          <TournamentFormatFields bracketType={bracketType} value={format} onChange={setFormat} disabled={isSubmitting} />
          {presetEventId == null && !isEditing && events.length > 0 && (
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('tournaments.modal.eventLabel')}</label>
              <select
                className="w-full h-12 px-4 bg-input border border-border text-foreground focus:border-accent outline-none text-sm"
                {...register('event_id')}
              >
                <option value="">{t('tournaments.modal.noEvent')}</option>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>{e.title}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? (isEditing ? t('common.saving') : t('tournaments.modal.creating'))
                : isEditing
                  ? <><Check size={14} /> {t('common.save')}</>
                  : <><Plus size={14} /> {t('common.create')}</>}
            </Button>
            <Button variant="ghost" type="button" onClick={onClose}>{t('common.cancel')}</Button>
          </div>
        </form>
      </div>
    </div>
  )
}
