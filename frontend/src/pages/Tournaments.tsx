import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useFieldArray, UseFormRegister } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { tournamentsApi, usersApi, eventsApi } from '../lib/api'
import { useLoad } from '../hooks/useLoad'
import LoadError from '../components/ui/LoadError'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { apiErrorMessage } from '../lib/apiError'
import { isEmbeddedInDesktop, requestOpenExternal } from '../lib/desktopBridge'
import { Tournament, Team, User, RoundRobinStanding } from '../types'
import { formatDate } from '../lib/formatDate'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'
import Badge from '../components/ui/Badge'
import TournamentBracket from '../components/TournamentBracket'
import CreateTournamentModal from '../components/CreateTournamentModal'
import RandomTeamsModal from '../components/RandomTeamsModal'
import QuickTournamentModal from '../components/QuickTournamentModal'
import { formatSummary } from '../components/TournamentFormatFields'
import { canRedraw } from '../lib/matchSeries'
import { chainErrorMessage, redrawTournament } from '../lib/quickTournament'
import SponsorStrip from '../components/SponsorStrip'
import GameStatsTab from '../components/GameStatsTab'
import NemesisBanner from '../components/rivalries/NemesisBanner'
import TeamMembersModal from '../components/tournaments/TeamMembersModal'
import { formatTournamentDiscordSummary } from '../lib/tournamentDiscord'
import {
  Plus, Trophy, Users, User as UserIcon, ChevronRight, ChevronDown, ChevronUp, X,
  Zap, Trash2, RefreshCw, Table2, Check, Copy, Pencil, ExternalLink, BarChart3, Dices, Swords,
} from 'lucide-react'

// ── Add Team Modal ────────────────────────────────────────────────────────────
// Account first: a player is picked from the members list (this LAN's attendees
// on top), and only an explicit "guest without an account" gets a free-text
// name. Per-game stats, the Hall of Fame and badges can only count players
// linked to an account, so linking is the default path, not an optional extra.

const GUEST = 'guest'

interface MemberRow {
  /** '' = nobody picked yet, GUEST = free-text guest, otherwise a user id. */
  pick: string
  /** Only used for a guest. */
  player_name: string
}

interface TeamForm {
  team_name: string
  color: string
  seed: string
  members: MemberRow[]
}

function toRow(m: { player_name: string; user_id: number | null }): MemberRow {
  if (m.user_id) return { pick: String(m.user_id), player_name: '' }
  return { pick: m.player_name ? GUEST : '', player_name: m.player_name }
}

function PlayerSelect({
  field,
  pick,
  placeholder,
  attendees,
  others,
  takenBy,
  register,
}: {
  field: `members.${number}`
  pick: string
  placeholder: string
  attendees: User[]
  others: User[]
  takenBy: Map<number, string>
  register: UseFormRegister<TeamForm>
}) {
  const { t } = useTranslation()
  const label = (u: User) => (takenBy.has(u.id) ? `${u.username} · ${takenBy.get(u.id)}` : u.username)
  return (
    <div className="flex-1 min-w-0 space-y-2">
      <select
        className="w-full h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
        {...register(`${field}.pick`)}
      >
        <option value="">{placeholder}</option>
        {attendees.length > 0 && (
          <optgroup label={t('tournaments.teamModal.attendeesGroup')}>
            {attendees.map((u) => <option key={u.id} value={u.id}>{label(u)}</option>)}
          </optgroup>
        )}
        {others.length > 0 && (
          <optgroup label={attendees.length > 0 ? t('tournaments.teamModal.otherMembersGroup') : t('tournaments.teamModal.membersGroup')}>
            {others.map((u) => <option key={u.id} value={u.id}>{label(u)}</option>)}
          </optgroup>
        )}
        <option value={GUEST}>{t('tournaments.teamModal.guestOption')}</option>
      </select>
      {pick === GUEST && (
        <input
          placeholder={t('tournaments.teamModal.playerNamePlaceholder')}
          className="w-full h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
          {...register(`${field}.player_name`)}
        />
      )}
    </div>
  )
}

function AddTeamModal({
  tournament,
  team,
  allUsers,
  onClose,
  onAdd,
}: {
  tournament: Tournament
  team?: Team
  allUsers: User[]
  onClose: () => void
  onAdd: () => void
}) {
  const { t } = useTranslation()
  const isEditing = !!team
  const { register, handleSubmit, control, watch, formState: { isSubmitting } } = useForm<TeamForm>({
    defaultValues: team
      ? {
          team_name: team.team_name,
          color: team.color ?? '#FF3D00',
          seed: team.seed != null ? String(team.seed) : '',
          members: team.members.length > 0 ? team.members.map(toRow) : [{ pick: '', player_name: '' }],
        }
      : { members: [{ pick: '', player_name: '' }], seed: '' },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'members' })
  const rows = watch('members')
  const [memberError, setMemberError] = useState<string | null>(null)
  const isIndividual = tournament.event_type === 'individual'
  const isRoundRobin = tournament.bracket_type === 'round_robin'

  // This LAN's attendees go on top of the list.
  const [attendeeIds, setAttendeeIds] = useState<Set<number>>(new Set())
  useEffect(() => {
    if (tournament.event_id == null) return
    eventsApi
      .get(tournament.event_id)
      .then((e) => setAttendeeIds(new Set(e.attendees.map((a) => a.user_id))))
      .catch(() => {})
  }, [tournament.event_id])
  const attendees = allUsers.filter((u) => attendeeIds.has(u.id))
  const others = allUsers.filter((u) => !attendeeIds.has(u.id))

  // Who's already on another team of this tournament — shown next to their name
  // so nobody gets drafted twice in the rush of the day.
  const takenBy = new Map<number, string>()
  for (const other of tournament.teams) {
    if (other.id === team?.id) continue
    for (const m of other.members) if (m.user_id) takenBy.set(m.user_id, other.team_name)
  }

  const onSubmit = async (data: TeamForm) => {
    const byId = new Map(allUsers.map((u) => [u.id, u]))
    const members: { player_name: string; user_id?: number }[] = data.members.flatMap((m) => {
      if (m.pick === GUEST) return m.player_name.trim() ? [{ player_name: m.player_name.trim() }] : []
      const u = m.pick ? byId.get(Number(m.pick)) : undefined
      return u ? [{ player_name: u.username, user_id: u.id }] : []
    })
    if (isIndividual && members.length === 0) {
      setMemberError(t('tournaments.teamModal.playerNameRequired'))
      return
    }
    // One account, one team: the server refuses it too (an account on both
    // sides would win whichever side wins), say it before sending.
    const taken = members.find((m) => m.user_id != null && takenBy.has(m.user_id))
    if (taken && taken.user_id != null) {
      setMemberError(t('tournaments.teamModal.playerTaken', { name: taken.player_name, team: takenBy.get(taken.user_id) }))
      return
    }
    const ids = members.map((m) => m.user_id).filter((id) => id != null)
    if (new Set(ids).size !== ids.length) {
      setMemberError(t('tournaments.teamModal.playerTwice'))
      return
    }
    const payload = {
      team_name: isIndividual ? members[0]?.player_name || data.team_name : data.team_name,
      color: isIndividual ? undefined : (data.color || undefined),
      seed: data.seed ? Number(data.seed) : undefined,
      members,
    }
    try {
      if (isEditing && team) {
        await tournamentsApi.updateTeam(tournament.id, team.id, payload)
      } else {
        await tournamentsApi.addTeam(tournament.id, payload)
      }
    } catch (e) {
      setMemberError(apiErrorMessage(e, t))  // the server says which member or why
      return
    }
    onAdd()
    onClose()
  }

  const titleKey = isEditing
    ? 'tournaments.teamModal.editTeamTitle'
    : (isIndividual ? 'tournaments.teamModal.addPlayer' : 'tournaments.teamModal.addTeam')

  return (
    <div className="fixed inset-0 bg-background/90 z-50 flex items-center justify-center p-6">
      <div className="bg-card border border-border w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-border sticky top-0 bg-card">
          <p className="font-mono-label text-accent">{t(titleKey)}</p>
          <button onClick={onClose}><X size={16} className="text-muted-foreground hover:text-foreground" /></button>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4">
          {isIndividual ? (
            <PlayerSelect
              field="members.0"
              pick={rows?.[0]?.pick ?? ''}
              placeholder={t('tournaments.teamModal.pickPlayer')}
              attendees={attendees}
              others={others}
              takenBy={takenBy}
              register={register}
            />
          ) : (
            <>
              <Input
                label={t('tournaments.teamModal.teamNameLabel')}
                placeholder={t('tournaments.teamModal.teamNamePlaceholder')}
                {...register('team_name', { required: t('tournaments.teamModal.teamNameRequired') })}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-mono-label text-muted-foreground block mb-1.5">{t('tournaments.teamModal.colorLabel')}</label>
                  <input
                    type="color"
                    defaultValue="#FF3D00"
                    className="w-full h-12 bg-input border border-border cursor-pointer"
                    {...register('color')}
                  />
                </div>
                {isRoundRobin && (
                  <Input
                    label={t('tournaments.teamModal.seedLabel')}
                    type="number"
                    min={1}
                    placeholder={t('tournaments.teamModal.seedPlaceholder')}
                    {...register('seed')}
                  />
                )}
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="font-mono-label text-muted-foreground">{t('tournaments.teamModal.playersMax', { max: tournament.max_team_size })}</label>
                  {fields.length < tournament.max_team_size && (
                    <button type="button" onClick={() => append({ pick: '', player_name: '' })} className="font-mono-label text-accent text-[10px] hover:text-accent/80">
                      {t('tournaments.teamModal.addPlayerShort')}
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {fields.map((field, idx) => (
                    <div key={field.id} className="flex items-start gap-2">
                      <PlayerSelect
                        field={`members.${idx}`}
                        pick={rows?.[idx]?.pick ?? ''}
                        placeholder={t('tournaments.teamModal.playerNPlaceholder', { n: idx + 1 })}
                        attendees={attendees}
                        others={others}
                        takenBy={takenBy}
                        register={register}
                      />
                      {fields.length > 1 && (
                        <button type="button" onClick={() => remove(idx)} className="p-2 text-muted-foreground hover:text-red-400">
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {rows?.some((m) => m.pick === GUEST) && (
            <p className="text-xs text-muted-foreground">{t('tournaments.teamModal.guestHint')}</p>
          )}
          {memberError && <p className="font-mono-label text-red-500">{memberError}</p>}

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? (isEditing ? t('common.saving') : t('tournaments.teamModal.adding'))
                : isEditing
                  ? <><Check size={14} /> {t('common.save')}</>
                  : isIndividual
                    ? <><UserIcon size={14} /> {t('tournaments.teamModal.addPlayer')}</>
                    : <><Users size={14} /> {t('tournaments.teamModal.addTeam')}</>
              }
            </Button>
            <Button variant="ghost" type="button" onClick={onClose}>{t('common.cancel')}</Button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Round-Robin Standings Table ───────────────────────────────────────────────

function StandingsTable({
  standings,
  isSwiss = false,
  onSelectTeam,
}: {
  standings: RoundRobinStanding[]
  isSwiss?: boolean
  onSelectTeam?: (teamId: number, subtitle: string) => void
}) {
  const { t } = useTranslation()
  if (standings.length === 0) return (
    <p className="text-center font-mono-label text-muted-foreground py-6">{t('tournaments.standingsTable.noMatchesYet')}</p>
  )

  // Games won–lost, the second tie-break: only once some match has games, so
  // a tournament from before 1.6.0 keeps its table as it was.
  const withGames = standings.some((row) => row.games_won + row.games_lost > 0)
  // Narrower cells below sm: eight columns have to fit a 390 px phone.
  const th = 'px-2 sm:px-4 py-2 font-mono-label text-muted-foreground'
  const td = 'px-2 sm:px-4 py-3 text-center font-mono'

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted">
            <th className={`${th} text-left`}>{t('tournaments.standingsTable.hash')}</th>
            <th className={`${th} text-left`}>{t('tournaments.standingsTable.team')}</th>
            <th className={`${th} text-center`}>{t('tournaments.standingsTable.mp')}</th>
            <th className={`${th} text-center`}>{t('tournaments.standingsTable.w')}</th>
            <th className={`${th} text-center`}>{t('tournaments.standingsTable.d')}</th>
            <th className={`${th} text-center`}>{t('tournaments.standingsTable.l')}</th>
            {withGames && (
              <th className={`${th} text-center`} title={t('tournaments.standingsTable.gamesTitle')}>{t('tournaments.standingsTable.games')}</th>
            )}
            {isSwiss && (
              <th className={`${th} text-center`} title={t('tournaments.standingsTable.buchholzTitle')}>{t('tournaments.standingsTable.buchholz')}</th>
            )}
            <th className={`${th} text-center`}>{t('tournaments.standingsTable.pts')}</th>
          </tr>
        </thead>
        <tbody>
          {standings.map((row, idx) => (
            <tr key={row.team_id} className={`border-b border-border last:border-0 ${idx === 0 ? 'bg-accent/5' : ''}`}>
              <td className="px-2 sm:px-4 py-3 font-mono-label text-muted-foreground">{idx + 1}</td>
              <td className="px-2 sm:px-4 py-3">
                {onSelectTeam ? (
                  <button
                    type="button"
                    onClick={() =>
                      onSelectTeam(
                        row.team_id,
                        t('tournaments.rosterModal.standingSummary', {
                          wins: row.wins,
                          draws: row.draws,
                          losses: row.losses,
                          points: row.points,
                        }),
                      )
                    }
                    aria-label={t('tournaments.rosterModal.viewRoster', { team: row.team_name })}
                    className="group flex items-center gap-2 min-w-0 text-left min-h-[32px]"
                  >
                    {row.color && <div className="w-2.5 h-2.5 flex-shrink-0" style={{ backgroundColor: row.color }} />}
                    <span className="font-bold text-foreground group-hover:text-accent group-hover:underline decoration-accent/60 underline-offset-2 transition-colors break-words min-w-0">
                      {row.team_name}
                    </span>
                    {row.seed != null && (
                      <span className="font-mono-label text-muted-foreground text-[10px]">#{row.seed}</span>
                    )}
                  </button>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    {row.color && <div className="w-2.5 h-2.5 flex-shrink-0" style={{ backgroundColor: row.color }} />}
                    <span className="font-bold text-foreground break-words min-w-0">{row.team_name}</span>
                    {row.seed != null && (
                      <span className="font-mono-label text-muted-foreground text-[10px]">#{row.seed}</span>
                    )}
                  </div>
                )}
              </td>
              <td className={`${td} text-muted-foreground`}>{row.played}</td>
              <td className={`${td} text-foreground`}>{row.wins}</td>
              <td className={`${td} text-muted-foreground`}>{row.draws}</td>
              <td className={`${td} text-muted-foreground`}>{row.losses}</td>
              {withGames && (
                <td className={`${td} text-muted-foreground whitespace-nowrap`}>{row.games_won}–{row.games_lost}</td>
              )}
              {isSwiss && (
                <td className={`${td} text-muted-foreground`}>{row.buchholz ?? 0}</td>
              )}
              <td className={`${td} font-black text-accent`}>{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Tournaments() {
  const { user } = useAuth()
  const { t } = useTranslation()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [selected, setSelected] = useState<Tournament | null>(null)
  const [allUsers, setAllUsers] = useState<User[]>([])
  const [standings, setStandings] = useState<RoundRobinStanding[]>([])
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showAddTeam, setShowAddTeam] = useState(false)
  const [showDraw, setShowDraw] = useState(false)
  const [editingTeam, setEditingTeam] = useState<Team | undefined>(undefined)
  const [inspectedTeam, setInspectedTeam] = useState<{ team: Team; subtitle?: string } | null>(null)
  const [copiedDiscordId, setCopiedDiscordId] = useState<number | null>(null)
  const [generatingBrackets, setGeneratingBrackets] = useState(false)
  const usersById = useMemo(() => new Map(allUsers.map((u) => [u.id, u])), [allUsers])
  const [showQuick, setShowQuick] = useState(false)
  const [editingTournament, setEditingTournament] = useState(false)
  const [redrawing, setRedrawing] = useState(false)
  // Set when a tournament is opened for the user (quick tournament, ?t= link):
  // on a phone the detail sits below the list, out of sight.
  const [scrollToDetail, setScrollToDetail] = useState(false)
  const detailRef = useRef<HTMLDivElement>(null)
  const bracketRef = useRef<HTMLDivElement>(null)
  const [searchParams] = useSearchParams()

  const [tab, setTab] = useState<'tournaments' | 'stats'>('tournaments')
  const [completedOpen, setCompletedOpen] = useState(false)

  const canCreateTournament = user?.is_tournament_organizer || user?.role === 'admin' || user?.role === 'treasurer'
  const isOrganizer = selected ? selected.organizer_id === user?.id || user?.role === 'admin' : false

  const { push } = useToast()
  const { confirm } = useConfirm()

  const loadTournaments = async () => {
    const data = await tournamentsApi.getAll()
    setTournaments(data)
    if (selected) {
      const fresh = data.find((t) => t.id === selected.id)
      if (fresh) setSelected(fresh)
    }
  }

  const loadSelected = async () => {
    if (!selected) return
    const fresh = await tournamentsApi.get(selected.id)
    setSelected(fresh)
    setTournaments((prev) => prev.map((t) => (t.id === fresh.id ? fresh : t)))
    if ((fresh.bracket_type === 'round_robin' || fresh.bracket_type === 'swiss') && fresh.matches.length > 0) {
      const s = await tournamentsApi.getStandings(fresh.id)
      setStandings(s)
    }
  }

  const loadStandings = async (t: Tournament) => {
    if ((t.bracket_type === 'round_robin' || t.bracket_type === 'swiss') && t.matches.length > 0) {
      const s = await tournamentsApi.getStandings(t.id)
      setStandings(s)
    } else {
      setStandings([])
    }
  }

  const { loading, error, retry } = useLoad(async () => {
    const [t, u] = await Promise.all([tournamentsApi.getAll(), usersApi.getAll()])
    setTournaments(t)
    setAllUsers(u)
    // /tournaments?t=12 opens that tournament (the LAN page's quick tournament).
    const wanted = t.find((x) => x.id === Number(searchParams.get('t')))
    if (wanted) {
      setSelected(wanted)
      setScrollToDetail(true)
    }
  }, [])

  useEffect(() => {
    if (selected) loadStandings(selected)
  }, [selected?.id])

  useEffect(() => {
    if (!scrollToDetail || !selected) return
    ;(bracketRef.current ?? detailRef.current)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setScrollToDetail(false)
  }, [scrollToDetail, selected])

  // After a mutation: a failed refresh says so instead of leaving a stale page.
  const refreshSelected = () => loadSelected().catch((e) => push(apiErrorMessage(e, t), 'error'))

  // The quick tournament's last step: show it, bracket in view.
  const openTournament = async (id: number) => {
    try {
      const [list, fresh] = await Promise.all([tournamentsApi.getAll(), tournamentsApi.get(id)])
      setTournaments(list)
      setSelected(fresh)
      setScrollToDetail(true)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // Same players, new teams, new bracket — while no match has a result.
  const handleRedraw = async () => {
    if (!selected) return
    const solo = selected.event_type === 'individual'
    if (!(await confirm(solo ? t('tournaments.redraw.confirmSolo') : t('tournaments.redraw.confirmTeams')))) return
    setRedrawing(true)
    try {
      await redrawTournament(selected, (i) => t('tournaments.draw.teamName', { n: i + 1 }))
      push(t('tournaments.redraw.done'), 'success')
    } catch (e) {
      push(chainErrorMessage(e, t), 'error')
    } finally {
      setRedrawing(false)
    }
    await refreshSelected()
  }

  const handleGenerateBrackets = async () => {
    if (!selected) return
    setGeneratingBrackets(true)
    try {
      await tournamentsApi.generateBrackets(selected.id)
      await loadSelected()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setGeneratingBrackets(false)
    }
  }

  const handleDeleteTeam = async (teamId: number) => {
    if (!selected || !(await confirm({ message: t('tournaments.removeTeamConfirm'), destructive: true }))) return
    try {
      await tournamentsApi.deleteTeam(selected.id, teamId)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      return
    }
    await loadSelected()
  }

  const handleDeleteTournament = async () => {
    if (!selected || !(await confirm({ message: t('tournaments.deleteTournamentConfirm', { name: selected.game_name }), destructive: true }))) return
    try {
      await tournamentsApi.delete(selected.id)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      return
    }
    setSelected(null)
    await loadTournaments()
  }

  const statusVariant = (s: string) => {
    if (s === 'completed') return 'success'
    if (s === 'pending') return 'muted'
    return 'accent'
  }

  const activeTournaments = useMemo(
    () => tournaments.filter((tr) => tr.status !== 'completed'),
    [tournaments],
  )
  const completedTournaments = useMemo(
    () => tournaments.filter((tr) => tr.status === 'completed'),
    [tournaments],
  )
  const liveCount = useMemo(
    () => tournaments.filter((tr) => tr.status === 'in_progress').length,
    [tournaments],
  )
  const openCount = useMemo(
    () => tournaments.filter((tr) => tr.status === 'pending').length,
    [tournaments],
  )

  // Highlight the logged-in member's next ready match in an active tournament.
  const myNextMatch = useMemo(() => {
    if (!user) return null
    for (const tr of activeTournaments) {
      if (tr.status !== 'in_progress') continue
      const myTeam = tr.teams.find((tm) => tm.members.some((m) => m.user_id === user.id))
      if (!myTeam) continue
      const next = tr.matches.find(
        (m) => m.status !== 'completed' && m.team_a_id != null && m.team_b_id != null && (m.team_a_id === myTeam.id || m.team_b_id === myTeam.id),
      )
      if (!next) continue
      const oppId = next.team_a_id === myTeam.id ? next.team_b_id : next.team_a_id
      const oppName = tr.teams.find((tm) => tm.id === oppId)?.team_name ?? 'TBD'
      return { tournament: tr, opponent: oppName, round: next.round }
    }
    return null
  }, [activeTournaments, user])

  const isRoundRobin = selected?.bracket_type === 'round_robin'
  const showStandingsPanel =
    (selected?.bracket_type === 'round_robin' || selected?.bracket_type === 'swiss') &&
    (selected?.matches.length ?? 0) > 0
  const showBracketPanel =
    (selected?.matches.length ?? 0) > 0 ||
    (selected?.bracket_type === 'ffa_points' && selected?.status !== 'pending')

  return (
    <main className="max-w-6xl 2xl:max-w-[1440px] 3xl:max-w-[1600px] 4xl:max-w-[2240px] 5xl:max-w-[2880px] mx-auto px-6 py-12">
      {error && <LoadError message={error} onRetry={retry} />}
      {/* Wraps on a phone: the "new" button used to stick out 64px to the right. */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-12">
        <div>
          <div className="font-mono-label text-accent mb-3">{t('tournaments.tagline')}</div>
          <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
            {t('tournaments.heroLine1')}
            <br />
            <span className="lpm-shimmer">{t('tournaments.heroLine2')}</span>
          </h1>
        </div>
        {canCreateTournament && tab === 'tournaments' && (
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setShowQuick(true)}>
              <Zap size={14} /> {t('tournaments.quick.button')}
            </Button>
            <Button variant="outline" onClick={() => setShowCreateModal(true)}>
              <Plus size={14} /> {t('tournaments.newEvent')}
            </Button>
          </div>
        )}
      </div>

      {/* Arena stays 100% focused on structured competition: Tournaments & Hall of Fame.
          Mini-games live on their dedicated /minigames route (no duplicate tab). */}
      <div className="grid grid-cols-2 sm:flex gap-px border-b border-border mb-8">
        {([
          ['tournaments', t('tournaments.tabTournaments'), Trophy],
          ['stats', t('tournaments.tabStats'), BarChart3],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex items-center justify-center sm:justify-start gap-2 px-3 sm:px-4 py-3 font-mono-label border-b-2 -mb-px transition-colors duration-150 whitespace-nowrap ${
              tab === key
                ? 'border-accent text-accent'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon size={14} strokeWidth={1.5} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'stats' && (
        <>
          <NemesisBanner />
          <GameStatsTab />
        </>
      )}

      {/* Arena command strip: quick status counters + next ready match shortcut */}
      {tab === 'tournaments' && !loading && tournaments.length > 0 && (
        <div className="mb-6 space-y-3">
          <div className="grid grid-cols-3 gap-px bg-border border border-border">
            <div className="bg-card px-4 py-3">
              <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1.5">
                {liveCount > 0 && <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />}
                {t('tournaments.kpiLive')}
              </p>
              <p className={`text-xl font-black tracking-tight tabular-nums mt-0.5 ${liveCount > 0 ? 'text-accent' : 'text-foreground'}`}>
                {liveCount}
              </p>
            </div>
            <div className="bg-card px-4 py-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">{t('tournaments.kpiOpen')}</p>
              <p className="text-xl font-black tracking-tight text-foreground tabular-nums mt-0.5">{openCount}</p>
            </div>
            <div className="bg-card px-4 py-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">{t('tournaments.kpiCompleted')}</p>
              <p className="text-xl font-black tracking-tight text-foreground tabular-nums mt-0.5">{completedTournaments.length}</p>
            </div>
          </div>

          {myNextMatch && (
            <div className="border border-accent/60 bg-accent/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Swords size={16} strokeWidth={1.75} className="text-accent flex-shrink-0" />
                <div className="min-w-0">
                  <p className="font-mono-label text-[10px] text-accent">{t('tournaments.nextMatchBadge')}</p>
                  <p className="text-sm font-bold text-foreground truncate">
                    {myNextMatch.tournament.game_name} · <span className="text-muted-foreground font-normal">vs</span> {myNextMatch.opponent}
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setSelected(myNextMatch.tournament)
                  setScrollToDetail(true)
                }}
              >
                {t('tournaments.nextMatchOpen')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* List + detail: 1/3 + 2/3, then 1/4 + 3/4 from 4xl so the bracket gets
          the room; from 5xl the detail itself splits (teams | bracket). */}
      <div className={`grid grid-cols-1 lg:grid-cols-3 4xl:grid-cols-4 gap-8 ${tab === 'tournaments' ? '' : 'hidden'}`}>
        {/* Tournament list */}
        <div className="space-y-4">
          {loading ? (
            <div className="space-y-px">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-20 bg-muted animate-pulse" />)}
            </div>
          ) : tournaments.length === 0 ? (
            <div className="border border-border p-8 text-center">
              <Trophy size={24} strokeWidth={1} className="text-muted-foreground mx-auto mb-3" />
              <p className="font-mono-label text-muted-foreground">{t('tournaments.noTournamentsYet')}</p>
            </div>
          ) : (
            <>
              {activeTournaments.length > 0 && (
                <div className="space-y-px">
                  <p className="font-mono-label text-muted-foreground mb-2">
                    {t('tournaments.activeSection', { count: activeTournaments.length })}
                  </p>
                  {activeTournaments.map((tr) => (
                    <button
                      key={tr.id}
                      onClick={() => setSelected(tr)}
                      className={`w-full text-left p-4 border flex items-center justify-between transition-all duration-150 ${
                        selected?.id === tr.id
                          ? 'border-accent bg-accent/10 shadow-[0_0_16px_rgba(255,61,0,0.14)]'
                          : tr.status === 'in_progress'
                            ? 'border-accent/40 bg-card hover:border-accent hover:bg-muted/30'
                            : 'border-border hover:border-border-hover hover:bg-muted/30'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm text-foreground truncate">{tr.game_name}</p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <Badge variant={statusVariant(tr.status) as any}>{tr.status.toUpperCase()}</Badge>
                          <span className="font-mono-label text-muted-foreground text-[10px]">
                            {t(tr.event_type === 'individual' ? 'tournaments.playersCount' : 'tournaments.teamsCount', { count: tr.teams.length })}
                          </span>
                          {tr.bracket_type !== 'single_elimination' && (
                            <span className="font-mono-label text-muted-foreground text-[10px]">
                              {tr.bracket_type === 'round_robin' ? t('tournaments.rrBadge') : tr.bracket_type.replace(/_/g, ' ').toUpperCase()}
                            </span>
                          )}
                        </div>
                      </div>
                      <ChevronRight size={14} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {completedTournaments.length > 0 && (
                <div className="space-y-px">
                  <button
                    type="button"
                    onClick={() => setCompletedOpen((v) => !v)}
                    className="w-full flex items-center justify-between py-1.5 font-mono-label text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <span>{t('tournaments.completedSection', { count: completedTournaments.length })}</span>
                    {activeTournaments.length === 0 || completedOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  {(activeTournaments.length === 0 || completedOpen) &&
                    completedTournaments.map((tr) => (
                      <button
                        key={tr.id}
                        onClick={() => setSelected(tr)}
                        className={`w-full text-left p-4 border flex items-center justify-between transition-all duration-150 ${
                          selected?.id === tr.id
                            ? 'border-accent bg-accent/5'
                            : 'border-border/80 hover:border-border-hover hover:bg-muted/30'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="font-bold text-sm text-foreground truncate">{tr.game_name}</p>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <Badge variant={statusVariant(tr.status) as any}>{tr.status.toUpperCase()}</Badge>
                            <span className="font-mono-label text-muted-foreground text-[10px]">
                              {t(tr.event_type === 'individual' ? 'tournaments.playersCount' : 'tournaments.teamsCount', { count: tr.teams.length })}
                            </span>
                          </div>
                        </div>
                        <ChevronRight size={14} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
                      </button>
                    ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Tournament detail */}
        <div ref={detailRef} className="lg:col-span-2 4xl:col-span-3 scroll-mt-4">
          {!selected ? (
            <div className="border border-border h-64 flex items-center justify-center">
              <div className="text-center">
                <Zap size={24} strokeWidth={1} className="text-muted-foreground mx-auto mb-3" />
                <p className="font-mono-label text-muted-foreground">{t('tournaments.selectTournament')}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-6 5xl:space-y-0 5xl:grid 5xl:grid-cols-3 5xl:gap-6 5xl:items-start">
              <div className={`space-y-6 ${selected.matches.length > 0 ? '' : '5xl:col-span-3'}`}>
              {/* Tournament header */}
              <div className="border border-border bg-card p-6">
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <h2 className="text-2xl font-black tracking-tight text-foreground mb-1">
                      {selected.game_name}
                    </h2>
                    <div className="flex items-center gap-3 flex-wrap">
                      <Badge variant={statusVariant(selected.status) as any}>
                        {t(`roundLabels.${selected.status}`, selected.status.replace(/_/g, ' ').toUpperCase())}
                      </Badge>
                      <span className="font-mono-label text-muted-foreground">
                        {{
                          single_elimination: t('tournaments.modal.bracketSingleElim'),
                          round_robin: t('tournaments.modal.bracketRoundRobin'),
                          groups_then_knockout: t('tournaments.modal.bracketGroupsKnockout'),
                          double_elimination: t('tournaments.modal.bracketDoubleElim'),
                          swiss: t('tournaments.modal.bracketSwiss'),
                          ffa_points: t('tournaments.modal.bracketFfaPoints'),
                        }[selected.bracket_type] ?? selected.bracket_type.replace(/_/g, ' ')}
                      </span>
                      {selected.event_type === 'individual' ? (
                        <span className="font-mono-label text-muted-foreground">{t('tournaments.soloLabel')}</span>
                      ) : (
                        <span className="font-mono-label text-muted-foreground">
                          {t('tournaments.maxPlayersPerTeam', { max: selected.max_team_size })}
                        </span>
                      )}
                      <span className="font-mono-label text-muted-foreground">{formatSummary(selected, t)}</span>
                    </div>
                  </div>
                  {isOrganizer && (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {/* Format, team size and BO are locked once the bracket exists. */}
                      {selected.status === 'pending' && (
                        <button
                          onClick={() => setEditingTournament(true)}
                          className="text-muted-foreground hover:text-foreground transition-colors p-2"
                          title={t('tournaments.modal.editTournament')}
                          aria-label={t('tournaments.modal.editTournament')}
                        >
                          <Pencil size={14} strokeWidth={1.5} />
                        </button>
                      )}
                      <button
                        onClick={handleDeleteTournament}
                        className="text-muted-foreground hover:text-red-400 transition-colors p-2"
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                      >
                        <Trash2 size={14} strokeWidth={1.5} />
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono-label text-muted-foreground text-[10px]">
                    {t('tournaments.byLine', { name: selected.organizer.username, date: formatDate(selected.created_at) })}
                  </p>
                  {(selected.status === 'completed'
                    || selected.matches.some((m) => m.status === 'completed')
                    || (selected.ffa_results?.length ?? 0) > 0) && (
                    <button
                      type="button"
                      onClick={async () => {
                        const bracketLabel = ({
                          single_elimination: t('tournaments.modal.bracketSingleElim'),
                          round_robin: t('tournaments.modal.bracketRoundRobin'),
                          groups_then_knockout: t('tournaments.modal.bracketGroupsKnockout'),
                          double_elimination: t('tournaments.modal.bracketDoubleElim'),
                          swiss: t('tournaments.modal.bracketSwiss'),
                          ffa_points: t('tournaments.modal.bracketFfaPoints'),
                        }[selected.bracket_type] ?? selected.bracket_type.replace(/_/g, ' '))
                        const text = formatTournamentDiscordSummary(
                          selected,
                          standings,
                          {
                            formatLabel: `${bracketLabel} · ${formatSummary(selected, t)}`,
                            ptsUnit: t('tournaments.discordPts'),
                            firstPlaceShort: t('tournaments.discordFirstShort'),
                            wShort: t('tournaments.standingsTable.w'),
                            dShort: t('tournaments.standingsTable.d'),
                            lShort: t('tournaments.standingsTable.l'),
                          },
                          usersById,
                        )
                        try {
                          await navigator.clipboard.writeText(text)
                          setCopiedDiscordId(selected.id)
                          push(t('tournaments.copiedDiscord'), 'success')
                          window.setTimeout(() => setCopiedDiscordId((cur) => (cur === selected.id ? null : cur)), 1800)
                        } catch {
                          push(t('errors.generic'), 'error')
                        }
                      }}
                      className="min-h-[32px] px-2.5 py-1 border border-border hover:border-accent text-muted-foreground hover:text-accent font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors"
                    >
                      {copiedDiscordId === selected.id ? (
                        <><Check size={11} /> {t('tournaments.copiedDiscord')}</>
                      ) : (
                        <><Copy size={11} /> {t('tournaments.copyDiscord')}</>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Teams section */}
              <div className="border border-border bg-card">
                <div className="flex items-center justify-between p-4 border-b border-border">
                  <p className="font-mono-label text-accent">
                    {selected.event_type === 'individual' ? t('tournaments.playersLabel') : t('tournaments.teamsLabel')} ({selected.teams.length})
                  </p>
                  {isOrganizer && selected.status !== 'pending' && canRedraw(selected.matches) && (
                    <button
                      onClick={handleRedraw}
                      disabled={redrawing}
                      title={t('tournaments.redraw.hint')}
                      className="font-mono-label text-accent hover:text-accent/80 text-[10px] flex items-center gap-1 min-h-[32px] disabled:opacity-40"
                    >
                      <Dices size={10} /> {redrawing ? t('tournaments.redraw.running') : t('tournaments.redraw.button')}
                    </button>
                  )}
                  {isOrganizer && selected.status === 'pending' && (
                    <div className="flex items-center gap-4">
                      {selected.event_type === 'team' && (
                        <button
                          onClick={() => setShowDraw(true)}
                          className="font-mono-label text-accent hover:text-accent/80 text-[10px] flex items-center gap-1"
                        >
                          <Dices size={10} /> {t('tournaments.draw.button')}
                        </button>
                      )}
                      <button
                        onClick={() => { setEditingTeam(undefined); setShowAddTeam(true) }}
                        className="font-mono-label text-muted-foreground hover:text-foreground text-[10px] flex items-center gap-1"
                      >
                        <Plus size={10} /> {selected.event_type === 'individual' ? t('tournaments.teamModal.addPlayer') : t('tournaments.teamModal.addTeam')}
                      </button>
                    </div>
                  )}
                </div>
                {selected.teams.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users size={20} strokeWidth={1} className="text-muted-foreground mx-auto mb-2" />
                    <p className="font-mono-label text-muted-foreground">{t('tournaments.noTeamsYet')}</p>
                  </div>
                ) : (
                  <div>
                    {selected.teams.map((team) => (
                      <div
                        key={team.id}
                        className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border last:border-0 hover:bg-muted/30 group"
                      >
                        <button
                          type="button"
                          onClick={() => setInspectedTeam({ team })}
                          aria-label={t('tournaments.rosterModal.viewRoster', { team: team.team_name })}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          {team.color && <div className="w-3 h-3 flex-shrink-0" style={{ backgroundColor: team.color }} />}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="font-semibold text-sm text-foreground group-hover:text-accent transition-colors truncate">
                                {team.team_name}
                              </p>
                              {team.seed != null && (
                                <span className="font-mono-label text-muted-foreground text-[10px]">{t('tournaments.seedPrefix', { seed: team.seed })}</span>
                              )}
                            </div>
                            <p className="font-mono-label text-muted-foreground text-[10px] truncate">
                              {team.members.map((m) => m.player_name).join(', ')}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {isOrganizer && selected.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => { setEditingTeam(team); setShowAddTeam(true) }}
                                className="p-1.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground transition-all"
                                title={t('common.edit')}
                                aria-label={t('common.edit')}
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTeam(team.id)}
                                className="p-1.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-red-400 transition-all"
                                title={t('common.delete')}
                                aria-label={t('common.delete')}
                              >
                                <X size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Generate brackets */}
              {isOrganizer && selected.status === 'pending' && selected.teams.length >= 2 && (
                <div className="border border-border bg-card p-6 flex items-center justify-between">
                  <div>
                    <p className="font-mono-label text-muted-foreground mb-1">{t('tournaments.readyToFight')}</p>
                    <p className="text-sm text-muted-foreground">
                      {t('tournaments.generateSentence', {
                        scheduleType: isRoundRobin ? t('tournaments.roundRobinSchedule') : t('tournaments.bracketsWord'),
                        count: selected.teams.length,
                        unit: t(selected.event_type === 'individual' ? 'tournaments.playerUnit' : 'tournaments.teamUnit', { count: selected.teams.length }),
                      })}
                    </p>
                  </div>
                  <Button onClick={handleGenerateBrackets} disabled={generatingBrackets}>
                    <Zap size={14} />
                    {generatingBrackets ? t('tournaments.generating') : t('tournaments.generate')}
                  </Button>
                </div>
              )}

              {/* Round-robin / Swiss standings */}
              {showStandingsPanel && (
                <div className="border border-border bg-card">
                  <div className="flex items-center justify-between p-4 border-b border-border">
                    <div className="flex items-center gap-2">
                      <Table2 size={14} strokeWidth={1.5} className="text-accent" />
                      <p className="font-mono-label text-accent">{t('tournaments.standings')}</p>
                    </div>
                    <button
                      onClick={loadSelected}
                      className="font-mono-label text-muted-foreground hover:text-foreground flex items-center gap-1 text-[10px]"
                    >
                      <RefreshCw size={10} /> {t('tournaments.refresh')}
                    </button>
                  </div>
                  <StandingsTable
                    standings={standings}
                    isSwiss={selected?.bracket_type === 'swiss'}
                    onSelectTeam={(teamId, subtitle) => {
                      const found = selected?.teams.find((tm) => tm.id === teamId)
                      if (found) setInspectedTeam({ team: found, subtitle })
                    }}
                  />
                </div>
              )}

              </div>

              {/* Match list / Bracket / Grand Prix */}
              {showBracketPanel && selected && (
                <div ref={bracketRef} className="border border-border bg-card p-6 5xl:col-span-2 scroll-mt-4">
                  <div className="flex items-center justify-between mb-4">
                    <p className="font-mono-label text-accent">
                      {selected.bracket_type === 'ffa_points'
                        ? t('tournaments.ffa.standingsTitle')
                        : isRoundRobin
                          ? t('tournaments.matchList')
                          : t('tournaments.bracket')}
                    </p>
                    <div className="flex items-center gap-3">
                      {isEmbeddedInDesktop() ? (
                        <button
                          type="button"
                          onClick={() =>
                            requestOpenExternal(`${window.location.origin}/tournaments/${selected.id}/bracket`)
                          }
                          className="font-mono-label text-muted-foreground hover:text-accent flex items-center gap-1 text-[10px]"
                        >
                          <ExternalLink size={10} /> {t('tournaments.openInNewPage')}
                        </button>
                      ) : (
                        <a
                          href={`/tournaments/${selected.id}/bracket`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono-label text-muted-foreground hover:text-accent flex items-center gap-1 text-[10px]"
                        >
                          <ExternalLink size={10} /> {t('tournaments.openInNewPage')}
                        </a>
                      )}
                      <button
                        onClick={loadSelected}
                        className="font-mono-label text-muted-foreground hover:text-foreground flex items-center gap-1 text-[10px]"
                      >
                        <RefreshCw size={10} /> {t('tournaments.refresh')}
                      </button>
                    </div>
                  </div>
                  <TournamentBracket
                    tournament={selected}
                    onUpdate={loadSelected}
                    usersById={usersById}
                    onSelectTeam={(team, subtitle) => setInspectedTeam({ team, subtitle })}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-8">
        <SponsorStrip />
      </div>

      {showCreateModal && (
        <CreateTournamentModal onClose={() => setShowCreateModal(false)} onCreate={loadTournaments} />
      )}
      {editingTournament && selected && (
        <CreateTournamentModal tournament={selected} onClose={() => setEditingTournament(false)} onCreate={refreshSelected} />
      )}
      {showQuick && (
        <QuickTournamentModal onClose={() => setShowQuick(false)} onOpen={openTournament} />
      )}
      {showAddTeam && selected && (
        <AddTeamModal
          tournament={selected}
          team={editingTeam}
          allUsers={allUsers}
          onClose={() => { setShowAddTeam(false); setEditingTeam(undefined) }}
          onAdd={loadSelected}
        />
      )}
      {showDraw && selected && (
        <RandomTeamsModal
          tournament={selected}
          allUsers={allUsers}
          onClose={() => setShowDraw(false)}
          onDone={loadSelected}
        />
      )}
      {inspectedTeam && (
        <TeamMembersModal
          team={inspectedTeam.team}
          subtitle={inspectedTeam.subtitle}
          usersById={usersById}
          onClose={() => setInspectedTeam(null)}
        />
      )}
    </main>
  )
}
