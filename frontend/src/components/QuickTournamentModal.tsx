import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, X, Zap } from 'lucide-react'
import { eventsApi, usersApi } from '../lib/api'
import { useLoad } from '../hooks/useLoad'
import { useToast } from '../contexts/ToastContext'
import { isUpcoming } from '../lib/eventDates'
import { formatSettings } from '../lib/matchSeries'
import { maxTeams } from '../lib/randomTeams'
import { chainErrorMessage, createQuickTournament, drawnTeams } from '../lib/quickTournament'
import type { User } from '../types'
import Button from './ui/Button'
import LoadError from './ui/LoadError'
import GamePicker, { GamePick } from './GamePicker'
import TournamentFormatFields, { DEFAULT_FORMAT, FormatValue } from './TournamentFormatFields'

/**
 * "Quick tournament" (1.6.0): the game, the players (this LAN's attendees
 * ticked), the team size, the format and the BO — then one button creates the
 * tournament, draws the teams, saves them and generates the bracket. Same draw
 * as RandomTeamsModal (lib/randomTeams), minus the hand placement: players who
 * don't make a full team are dealt one per team, so nobody ticked is left out.
 * The bracket can be redrawn from the tournament until a match has a result.
 *
 * `onOpen(id)` is called as soon as the tournament exists — after a success,
 * and also when a later step failed, so the organizer lands on the (pending,
 * editable) tournament instead of losing it.
 */
export default function QuickTournamentModal({
  presetEventId,
  onClose,
  onOpen,
}: {
  presetEventId?: number
  onClose: () => void
  onOpen: (tournamentId: number) => void
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const id = useId()

  const base = useLoad(async () => {
    const [users, events] = await Promise.all([
      usersApi.getAll(),
      presetEventId == null ? eventsApi.getAll() : Promise.resolve([]),
    ])
    return { users, events }
  }, [presetEventId])
  const users: User[] = base.data?.users ?? []
  const events = base.data?.events ?? []
  // Default LAN: the one running now, else the next one.
  const defaultEvent = events
    .filter((e) => isUpcoming(e.end_date))
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
  // null = not touched yet, follow the default; '' = no LAN.
  const [eventChoice, setEventChoice] = useState<string | null>(null)
  const eventId = presetEventId ?? (eventChoice === null ? defaultEvent?.id : eventChoice ? Number(eventChoice) : undefined)

  const attendance = useLoad(
    () => (eventId == null ? Promise.resolve([] as number[]) : eventsApi.get(eventId).then((e) => e.attendees.map((a) => a.user_id))),
    [eventId],
  )
  const attendeeIds = new Set(attendance.data ?? [])
  const [picked, setPicked] = useState<Set<number>>(new Set())
  // A new LAN (or its first load) ticks its attendees, and only them.
  useEffect(() => {
    if (attendance.data) setPicked(new Set(attendance.data))
  }, [attendance.data])

  const [game, setGame] = useState<GamePick>({ game_name: '' })
  const [gameError, setGameError] = useState<string | undefined>()
  const [sizeInput, setSizeInput] = useState('2')
  const [bracketType, setBracketType] = useState('single_elimination')
  const [format, setFormat] = useState<FormatValue>(DEFAULT_FORMAT)
  // 'teams' covers the draw, saving the teams and generating the bracket.
  const [busyStep, setBusyStep] = useState<'create' | 'teams' | null>(null)
  const busy = busyStep !== null

  const members = users.filter((u) => u.is_active && !u.deleted_at)
  const attendees = members.filter((u) => attendeeIds.has(u.id))
  const others = members.filter((u) => !attendeeIds.has(u.id))
  const pool = members.filter((u) => picked.has(u.id))

  const size = parseInt(sizeInput, 10)
  const sizeOk = Number.isInteger(size) && size >= 1 && size <= 10
  const solo = size === 1
  const teamCount = sizeOk ? maxTeams(pool.length, size) : 0
  const extra = sizeOk ? pool.length - teamCount * size : 0
  const problem = !sizeOk
    ? t('tournaments.quick.sizeRange')
    : teamCount < 2
      ? t('tournaments.quick.notEnough', { count: size * 2 })
      : ''

  const toggle = (uid: number) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })

  const go = async () => {
    if (!game.game_name.trim()) {
      setGameError(t('tournaments.modal.gameNameRequired'))
      return
    }
    if (problem) return
    const teams = drawnTeams(
      pool.map((u) => ({ player_name: u.username, user_id: u.id })),
      solo,
      teamCount,
      (i) => t('tournaments.draw.teamName', { n: i + 1 }),
    )
    const created: { id: number | null } = { id: null }
    setBusyStep('create')
    try {
      await createQuickTournament(
        {
          game_name: game.game_name.trim(),
          game_id: game.game_id,
          bracket_type: bracketType,
          event_type: solo ? 'individual' : 'team',
          max_team_size: size,
          event_id: eventId ?? null,
          ...formatSettings(bracketType, format.bestOf, format.finalBestOf, format.allowDraws),
        },
        teams,
        (newId) => { created.id = newId; setBusyStep('teams') },
      )
      push(t('tournaments.quick.ready'), 'success')
    } catch (e) {
      push(chainErrorMessage(e, t), 'error')
    }
    setBusyStep(null)
    // Nothing was created: keep the wizard, everything still filled in.
    if (created.id === null) return
    onOpen(created.id)
    onClose()
  }

  const checkbox = (u: User) => (
    <label key={u.id} htmlFor={`${id}-u${u.id}`} className="flex items-center gap-2 text-sm text-foreground cursor-pointer min-w-0 min-h-[36px]">
      <input
        id={`${id}-u${u.id}`}
        type="checkbox"
        aria-label={u.username}
        checked={picked.has(u.id)}
        onChange={() => toggle(u.id)}
        disabled={busy}
        className="w-4 h-4 flex-shrink-0"
      />
      <span className="truncate">{u.username}</span>
    </label>
  )
  const groupLabel = 'font-mono-label text-muted-foreground text-[10px] mb-1'
  const fieldLabel = 'font-mono-label text-muted-foreground block mb-1.5'
  const selectCls = 'w-full h-12 px-4 bg-input border border-border text-foreground focus:border-accent outline-none text-sm'
  const title = t('tournaments.quick.title')

  return (
    <div
      className="fixed inset-0 bg-background/90 z-50 flex items-stretch sm:items-center justify-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-card sm:border border-border w-full sm:max-w-lg h-full sm:h-auto sm:max-h-[90dvh] flex flex-col overscroll-contain">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:pt-4 border-b border-border">
          <div className="min-w-0">
            <p className="font-mono-label text-accent">{title}</p>
            <p className="text-xs text-muted-foreground mt-1">{t('tournaments.quick.intro')}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t('common.close')} className="p-2 -m-2">
            <X size={18} className="text-muted-foreground hover:text-foreground" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
          {base.error ? (
            <LoadError message={base.error} onRetry={base.retry} />
          ) : (
            <>
              {/* 1. Game */}
              <GamePicker
                value={game}
                onChange={(pick) => { setGame(pick); setGameError(undefined) }}
                eventId={eventId}
                error={gameError}
              />

              {/* The LAN whose attendees are ticked (and the tournament belongs to) */}
              {presetEventId == null && events.length > 0 && (
                <label htmlFor={`${id}-event`} className="block">
                  <span className={fieldLabel}>{t('tournaments.modal.eventLabel')}</span>
                  <select
                    id={`${id}-event`}
                    aria-label={t('tournaments.modal.eventLabel')}
                    className={selectCls}
                    value={eventId != null ? String(eventId) : ''}
                    onChange={(e) => setEventChoice(e.target.value)}
                    disabled={busy}
                  >
                    <option value="">{t('tournaments.modal.noEvent')}</option>
                    {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                  </select>
                </label>
              )}

              {/* 2. Players */}
              <div>
                <p className={fieldLabel}>{t('tournaments.draw.players', { count: pool.length })}</p>
                <div className="border border-border p-3 space-y-3 max-h-60 overflow-y-auto">
                  {base.loading || attendance.loading ? (
                    <div className="h-16 bg-muted animate-pulse" />
                  ) : (
                    <>
                      {attendance.error && <p className="text-xs text-red-400">{attendance.error}</p>}
                      {attendees.length > 0 && (
                        <div>
                          <p className={groupLabel}>{t('tournaments.teamModal.attendeesGroup')}</p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3">{attendees.map(checkbox)}</div>
                        </div>
                      )}
                      {others.length > 0 && (
                        <div>
                          <p className={groupLabel}>
                            {attendees.length > 0 ? t('tournaments.teamModal.otherMembersGroup') : t('tournaments.teamModal.membersGroup')}
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3">{others.map(checkbox)}</div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* 3–4. Team size, format */}
              <div className="grid grid-cols-2 gap-3 items-start">
                <label htmlFor={`${id}-size`} className="block min-w-0">
                  <span className={fieldLabel}>{t('tournaments.quick.teamSize')}</span>
                  <input
                    id={`${id}-size`}
                    aria-label={t('tournaments.quick.teamSize')}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10}
                    value={sizeInput}
                    onChange={(e) => setSizeInput(e.target.value)}
                    disabled={busy}
                    className="w-full h-12 px-4 bg-input border border-border text-foreground text-base focus:border-accent outline-none"
                  />
                  <span className="block text-[11px] text-muted-foreground mt-1">{t('tournaments.quick.teamSizeHint')}</span>
                </label>
                <label htmlFor={`${id}-format`} className="block min-w-0">
                  <span className={fieldLabel}>{t('tournaments.modal.bracketTypeLabel')}</span>
                  <select
                    id={`${id}-format`}
                    aria-label={t('tournaments.modal.bracketTypeLabel')}
                    className={selectCls}
                    value={bracketType}
                    onChange={(e) => setBracketType(e.target.value)}
                    disabled={busy}
                  >
                    <option value="single_elimination">{t('tournaments.modal.bracketSingleElim')}</option>
                    <option value="round_robin">{t('tournaments.modal.bracketRoundRobin')}</option>
                    <option value="groups_then_knockout">{t('tournaments.modal.bracketGroupsKnockout')}</option>
                  </select>
                </label>
              </div>

              {/* 5. BO, final, draws */}
              <TournamentFormatFields bracketType={bracketType} value={format} onChange={setFormat} disabled={busy} />

              {/* What the button will make */}
              <p className={`text-sm ${problem ? 'text-red-400' : 'text-foreground'}`} aria-live="polite">
                {problem || (solo
                  ? t('tournaments.quick.summarySolo', { count: pool.length })
                  : <>
                      {t('tournaments.draw.summary', { teams: teamCount, size })}
                      {extra > 0 && <span className="text-muted-foreground"> · {t('tournaments.quick.extra', { count: extra, size: size + 1 })}</span>}
                    </>)}
              </p>
            </>
          )}
        </div>

        <div className="px-4 sm:px-6 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3 border-t border-border bg-card space-y-2">
          {busy && (
            <p className="font-mono-label text-[10px] text-accent flex items-center gap-2" aria-live="polite">
              <Loader2 size={12} className="animate-spin" /> {t(`tournaments.quick.progress.${busyStep}`)}
            </p>
          )}
          <div className="flex gap-3">
            <Button
              onClick={go}
              disabled={busy || !!problem || base.loading || !!base.error}
              className="flex-1 min-w-0 min-h-[48px] !px-3 !whitespace-normal text-center leading-tight"
            >
              <Zap size={14} /> {t('tournaments.quick.go')}
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={busy} className="min-h-[48px]">
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
