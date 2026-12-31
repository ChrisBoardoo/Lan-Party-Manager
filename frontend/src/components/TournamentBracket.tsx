import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, Coins, Megaphone } from 'lucide-react'
import { Tournament, Match, MatchPredictionSummary, Team, User } from '../types'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { predictionsApi, tournamentsApi } from '../lib/api'
import { useToast } from '../contexts/ToastContext'
import { apiErrorMessage } from '../lib/apiError'
import { gamesOfMatch, seriesState } from '../lib/matchSeries'
import MatchResultDialog, { GameLines, roundName } from './MatchResultDialog'
import MatchPredictionsBar from './tournaments/MatchPredictionsBar'
import FfaGrandPrixView from './tournaments/FfaGrandPrixView'
import TeamMembersModal from './tournaments/TeamMembersModal'

interface TournamentBracketProps {
  tournament: Tournament
  onUpdate: () => void
  usersById?: ReadonlyMap<number, Pick<User, 'id' | 'username' | 'avatar_url'>>
  onSelectTeam?: (team: Team, subtitle?: string) => void
}

interface MatchCardProps {
  match: Match
  canEdit: boolean
  onEnter: (match: Match, mode: 'save' | 'report') => void
  onConfirm: (matchId: number) => void
  onReject: (matchId: number) => void
  onCall?: (matchId: number) => void
  callingMatchId?: number | null
  predictionSummary?: MatchPredictionSummary
  xpBalance?: number
  wagerPresets?: number[]
  onPredictionUpdated?: (summary: MatchPredictionSummary, newBalance: number) => void
  onSelectTeam?: (team: Team) => void
}

const actionBtn = 'w-full min-h-[40px] text-xs font-mono-label transition-colors'

function MatchCard({
  match,
  canEdit,
  onEnter,
  onConfirm,
  onReject,
  onCall,
  callingMatchId,
  predictionSummary,
  xpBalance,
  wagerPresets,
  onPredictionUpdated,
  onSelectTeam,
}: MatchCardProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [showGames, setShowGames] = useState(false)

  const isDone = match.status === 'completed'
  const teamA = match.team_a
  const teamB = match.team_b
  const hasReport = match.reported_by != null
  const isParticipant = !!user && [teamA, teamB].some((tm) => tm?.members?.some((m) => m.user_id === user.id))

  // A match with games shows games won (live while in progress); a match from
  // before 1.6.0 has none and shows its raw score exactly as it used to.
  const games = gamesOfMatch(match)
  const hasGames = games.length > 0
  const series = seriesState(games, match.best_of)
  const shownScore = (side: 'a' | 'b') =>
    hasGames ? (side === 'a' ? series.winsA : series.winsB) : isDone ? (side === 'a' ? match.score_a : match.score_b) : '—'

  const declared = match.reported_games
  const declaredState = declared ? seriesState(declared, match.best_of) : null
  const reporter = [teamA, teamB]
    .flatMap((tm) => tm?.members ?? [])
    .find((m) => m.user_id != null && m.user_id === match.reported_by)?.player_name
  const declaredLine = declaredState
    ? reporter && match.reported_by !== user?.id
      ? t('tournaments.result.declaredBy', { a: declaredState.winsA, b: declaredState.winsB, name: reporter })
      : t('tournaments.result.declared', { a: declaredState.winsA, b: declaredState.winsB })
    // A declaration sent before 1.6.0: a bare score, no games.
    : t('tournaments.bracketView.reported', { a: match.reported_score_a, b: match.reported_score_b })

  const teamRow = (side: 'a' | 'b') => {
    const team = side === 'a' ? teamA : teamB
    const won = isDone && team != null && match.winner_id === team.id
    return (
      <div
        className={`flex items-center justify-between gap-2 px-3 py-2 ${side === 'a' ? 'border-b border-border' : ''} ${won ? 'bg-accent/10' : ''}`}
      >
        {team && onSelectTeam ? (
          <button
            type="button"
            onClick={() => onSelectTeam(team)}
            aria-label={t('tournaments.rosterModal.viewRoster', { team: team.team_name })}
            className={`inline-flex items-center gap-1.5 min-w-0 flex-1 text-left text-sm font-semibold hover:underline decoration-accent/60 underline-offset-2 transition-colors ${
              won ? 'text-accent' : 'text-foreground hover:text-accent'
            }`}
          >
            {team.color && (
              <span className="w-2 h-2 flex-shrink-0" style={{ backgroundColor: team.color }} aria-hidden="true" />
            )}
            <span className="truncate">{team.team_name}</span>
          </button>
        ) : (
          <span className={`text-sm font-semibold truncate ${won ? 'text-accent' : team ? 'text-foreground' : 'text-muted-foreground'}`}>
            {team?.team_name ?? t('tournaments.bracketView.tbd')}
          </span>
        )}
        <span className="font-mono text-sm font-bold text-foreground tabular-nums">{shownScore(side)}</span>
      </div>
    )
  }

  return (
    <div
      className={`border ${isDone ? 'border-border' : 'border-border hover:border-border-hover'} bg-card transition-colors duration-150 min-w-[200px] max-w-[280px]`}
    >
      {teamRow('a')}
      {teamRow('b')}

      {/* Format and the games, folded: "G1: Team A, 10–11" */}
      {(match.best_of > 1 || hasGames) && (
        <div className="border-t border-border">
          <div className="flex items-center justify-between gap-2 px-3 min-h-[32px]">
            <span className="font-mono-label text-[10px] text-muted-foreground">
              {t('tournaments.format.bo', { n: match.best_of })}
              {match.status === 'in_progress' && <> · {t('tournaments.result.inProgress')}</>}
            </span>
            {hasGames && (
              <button
                type="button"
                onClick={() => setShowGames((v) => !v)}
                aria-expanded={showGames}
                className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1 min-h-[32px]"
              >
                {t('tournaments.result.gamesToggle', { count: games.length })}
                {showGames ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            )}
          </div>
          {showGames && hasGames && (
            <div className="px-3 pb-2">
              <GameLines games={games} teamA={teamA} teamB={teamB} />
            </div>
          )}
        </div>
      )}

      {/* Organizer: enter, correct or reopen the result + Call players push */}
      {canEdit && teamA && teamB && (
        <div className="px-3 py-1 border-t border-border bg-muted/50 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onEnter(match, 'save')}
            className={`${actionBtn} flex-1 text-muted-foreground hover:text-foreground`}
          >
            {hasGames || isDone ? t('tournaments.result.edit') : t('tournaments.result.enter')}
          </button>
          {!isDone && onCall && (
            <button
              type="button"
              disabled={callingMatchId === match.id}
              onClick={() => onCall(match.id)}
              title={
                match.notified_ready_at
                  ? t('tournaments.bracketView.calledPlayers')
                  : t('tournaments.bracketView.callPlayers')
              }
              className={`min-h-[36px] px-2 font-mono-label text-[10px] border inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                match.notified_ready_at
                  ? 'border-accent/50 text-accent bg-accent/10 hover:bg-accent/20'
                  : 'border-border text-muted-foreground hover:text-accent hover:border-accent/60'
              }`}
            >
              <Megaphone size={11} />
              <span>
                {callingMatchId === match.id
                  ? t('tournaments.bracketView.calling')
                  : match.notified_ready_at
                    ? t('tournaments.bracketView.calledPlayers')
                    : t('tournaments.bracketView.callPlayers')}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Self-service: a player declares, the organizer confirms */}
      {!isDone && teamA && teamB && (
        <>
          {/* Organizer: a pending declaration, game by game, to accept or reject */}
          {canEdit && hasReport && (
            <div className="px-3 py-2 border-t border-border bg-accent/5 space-y-1.5">
              <p className="font-mono-label text-accent text-[10px]">{declaredLine}</p>
              {declared && <GameLines games={declared} teamA={teamA} teamB={teamB} />}
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => onConfirm(match.id)}
                  className={`${actionBtn} flex-1 bg-accent text-accent-foreground hover:bg-accent/90`}
                >
                  {t('tournaments.bracketView.confirm')}
                </button>
                <button
                  type="button"
                  onClick={() => onReject(match.id)}
                  className={`${actionBtn} !w-auto px-3 border border-border text-muted-foreground hover:text-foreground`}
                >
                  {t('tournaments.bracketView.reject')}
                </button>
              </div>
            </div>
          )}

          {/* Player (not the organizer): declare from their own phone */}
          {!canEdit && isParticipant && (
            hasReport ? (
              <div className="px-3 py-2 border-t border-border space-y-1">
                <p className="font-mono-label text-muted-foreground text-[10px]">
                  {declaredLine}{' · '}{t('tournaments.bracketView.awaitingConfirm')}
                </p>
                {declared && <GameLines games={declared} teamA={teamA} teamB={teamB} />}
                {match.reported_by === user?.id && (
                  <button
                    type="button"
                    onClick={() => onReject(match.id)}
                    className="min-h-[32px] text-[10px] font-mono-label text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {t('tournaments.bracketView.withdraw')}
                  </button>
                )}
              </div>
            ) : (
              <div className="px-3 py-1 border-t border-border">
                <button
                  type="button"
                  onClick={() => onEnter(match, 'report')}
                  className={`${actionBtn} text-muted-foreground hover:text-foreground`}
                >
                  {t('tournaments.result.declare')}
                </button>
              </div>
            )
          )}
        </>
      )}

      {isDone && (
        <div className="px-3 py-1.5 border-t border-border">
          <span className="font-mono-label text-accent text-[10px]">
            {match.winner_id == null
              ? t('tournaments.result.drawn')
              : t('tournaments.bracketView.winner', { name: teamA?.id === match.winner_id ? teamA?.team_name : teamB?.team_name })}
          </span>
        </div>
      )}

      {predictionSummary && onPredictionUpdated && (
        <MatchPredictionsBar
          match={match}
          summary={predictionSummary}
          xpBalance={xpBalance ?? 0}
          presets={wagerPresets ?? [10, 25, 50]}
          onUpdated={onPredictionUpdated}
        />
      )}
    </div>
  )
}

export default function TournamentBracket({ tournament, onUpdate, usersById, onSelectTeam }: TournamentBracketProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { predictionsEnabled } = useAppConfig()
  const { push } = useToast()
  const canEdit = user?.id === tournament.organizer_id || user?.role === 'admin'
  // By id, so the dialog follows the match through a reload.
  const [entry, setEntry] = useState<{ matchId: number; mode: 'save' | 'report' } | null>(null)
  const entryMatch = entry ? tournament.matches.find((m) => m.id === entry.matchId) : undefined
  const [inspectedTeam, setInspectedTeam] = useState<{ team: Team; subtitle?: string } | null>(null)

  const handleSelectTeam = useCallback(
    (team: Team, subtitle?: string) => {
      // Resolve the full team record from tournament.teams when available so
      // members are always up to date even if match.team_a/b is partial.
      const resolved = tournament.teams.find((tm) => tm.id === team.id) ?? team
      if (onSelectTeam) {
        onSelectTeam(resolved, subtitle)
      } else {
        setInspectedTeam({ team: resolved, subtitle })
      }
    },
    [onSelectTeam, tournament.teams],
  )

  const [predByMatch, setPredByMatch] = useState<Record<number, MatchPredictionSummary>>({})
  const [xpBalance, setXpBalance] = useState<number>(0)
  const [wagerPresets, setWagerPresets] = useState<number[]>([10, 25, 50])

  const loadPredictions = useCallback(() => {
    if (!predictionsEnabled) {
      setPredByMatch({})
      return
    }
    predictionsApi
      .forTournament(tournament.id)
      .then((data) => {
        const map: Record<number, MatchPredictionSummary> = {}
        for (const m of data.matches) map[m.match_id] = m
        setPredByMatch(map)
        setXpBalance(data.xp_balance)
        setWagerPresets(data.presets)
      })
      .catch(() => setPredByMatch({}))
  }, [predictionsEnabled, tournament.id])

  useEffect(() => {
    loadPredictions()
  }, [loadPredictions, tournament.matches])

  const handlePredictionUpdated = (summary: MatchPredictionSummary, newBalance: number) => {
    setPredByMatch((prev) => ({ ...prev, [summary.match_id]: summary }))
    setXpBalance(newBalance)
  }

  const isRoundRobin = tournament.bracket_type === 'round_robin'
  const rounds = Array.from(new Set(tournament.matches.map((m) => m.round_number))).sort((a, b) => a - b)

  const matchesByRound = (rn: number) =>
    tournament.matches
      .filter((m) => m.round_number === rn)
      .sort((a, b) => a.match_number - b.match_number)

  // Every change goes through here: a 403/409 from the server (not the
  // organizer any more, match already confirmed) used to re-enable the button
  // and say nothing (F-2 of the 2026-10-20 review).
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
      onUpdate()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const handleConfirm = (matchId: number) => run(() => tournamentsApi.confirmMatch(tournament.id, matchId))

  const handleReject = (matchId: number) => run(() => tournamentsApi.rejectReport(tournament.id, matchId))

  const [callingMatchId, setCallingMatchId] = useState<number | null>(null)
  const handleCall = async (matchId: number) => {
    setCallingMatchId(matchId)
    try {
      const res = await tournamentsApi.callMatch(tournament.id, matchId)
      push(t('tournaments.bracketView.calledToast', { count: res.notified }), 'success')
      onUpdate()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setCallingMatchId(null)
    }
  }

  if (tournament.bracket_type === 'ffa_points') {
    if (tournament.status === 'pending' && !(tournament.ffa_results?.length)) {
      return (
        <div className="text-center py-16 border border-border">
          <p className="font-mono-label text-muted-foreground mb-2">{t('tournaments.bracketView.noBracketsGenerated')}</p>
          <p className="text-sm text-muted-foreground">
            {t('tournaments.bracketView.addTeamsHint')}
          </p>
        </div>
      )
    }
    return (
      <>
        <FfaGrandPrixView
          tournament={tournament}
          canEdit={canEdit}
          onUpdate={onUpdate}
          onSelectTeam={handleSelectTeam}
        />
        {!onSelectTeam && inspectedTeam && (
          <TeamMembersModal
            team={inspectedTeam.team}
            subtitle={inspectedTeam.subtitle}
            usersById={usersById}
            onClose={() => setInspectedTeam(null)}
          />
        )}
      </>
    )
  }

  if (tournament.matches.length === 0) {
    return (
      <div className="text-center py-16 border border-border">
        <p className="font-mono-label text-muted-foreground mb-2">{t('tournaments.bracketView.noBracketsGenerated')}</p>
        <p className="text-sm text-muted-foreground">
          {t('tournaments.bracketView.addTeamsHint')}
        </p>
      </div>
    )
  }

  const renderColumns = (subset: Match[], flatGap: boolean) => {
    const rns = Array.from(new Set(subset.map((m) => m.round_number))).sort((a, b) => a - b)
    const minRn = rns[0] ?? 1
    return (
      <div className="overflow-x-auto scrollbar-thin pb-3">
        <div className="flex gap-8 items-start min-w-max">
          {rns.map((rn) => {
            const roundMatches = subset
              .filter((m) => m.round_number === rn)
              .sort((a, b) => a.match_number - b.match_number)
            return (
              <div key={rn} className="flex flex-col gap-2">
                <div className="font-mono-label text-accent text-center pb-2 border-b border-border">
                  {roundMatches[0] ? roundName(roundMatches[0], t) : ''}
                </div>
                <div
                  className="flex flex-col"
                  style={{ gap: `${flatGap ? 8 : Math.min(64, Math.pow(2, rn - minRn) * 8)}px` }}
                >
                  {roundMatches.map((match) => (
                    <MatchCard
                      key={match.id}
                      match={match}
                      canEdit={canEdit}
                      onEnter={(m, mode) => setEntry({ matchId: m.id, mode })}
                      onConfirm={handleConfirm}
                      onReject={handleReject}
                      onCall={handleCall}
                      callingMatchId={callingMatchId}
                      predictionSummary={predictionsEnabled ? predByMatch[match.id] : undefined}
                      xpBalance={xpBalance}
                      wagerPresets={wagerPresets}
                      onPredictionUpdated={handlePredictionUpdated}
                      onSelectTeam={(tm) => handleSelectTeam(tm)}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const renderBracketContent = () => {
    if (tournament.bracket_type === 'double_elimination') {
      const wb = tournament.matches.filter((m) => m.stage === 'winner')
      const lb = tournament.matches.filter((m) => m.stage === 'loser')
      const gf = tournament.matches.filter((m) => m.stage === 'grand_final' || m.stage === 'grand_final_reset')
      return (
        <div className="space-y-6">
          {wb.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono-label text-xs text-accent border-l-2 border-accent pl-2">{t('tournaments.bracketView.winnerBracket')}</p>
              {renderColumns(wb, false)}
            </div>
          )}
          {lb.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono-label text-xs text-muted-foreground border-l-2 border-border pl-2">{t('tournaments.bracketView.loserBracket')}</p>
              {renderColumns(lb, true)}
            </div>
          )}
          {gf.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono-label text-xs text-accent border-l-2 border-accent pl-2">{t('tournaments.bracketView.grandFinal')}</p>
              {renderColumns(gf, true)}
            </div>
          )}
        </div>
      )
    }

    if (tournament.bracket_type === 'groups_then_knockout') {
      const groupMatches = tournament.matches.filter((m) => m.stage === 'group')
      const koMatches = tournament.matches.filter((m) => m.stage === 'knockout' || m.stage === 'third_place')
      const groupIndices = Array.from(
        new Set(groupMatches.map((m) => m.group_index).filter((g): g is number => g != null)),
      ).sort((a, b) => a - b)

      return (
        <div className="space-y-6">
          {groupIndices.length > 0 && (
            <div className="space-y-4">
              <p className="font-mono-label text-xs text-accent border-l-2 border-accent pl-2">{t('tournaments.bracketView.groupStage')}</p>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {groupIndices.map((gi) => {
                  const gMatches = groupMatches.filter((m) => m.group_index === gi)
                  const groupLetter = String.fromCharCode(65 + gi)
                  return (
                    <div key={gi} className="border border-border bg-background/50 p-3 space-y-3">
                      <p className="font-mono-label text-xs text-foreground">
                        {t('tournaments.bracketView.groupN', { name: groupLetter })}
                      </p>
                      {renderColumns(gMatches, true)}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          {koMatches.length > 0 && (
            <div className="space-y-2">
              <p className="font-mono-label text-xs text-accent border-l-2 border-accent pl-2">{t('tournaments.bracketView.playoffsStage')}</p>
              {renderColumns(koMatches, false)}
            </div>
          )}
        </div>
      )
    }

    return renderColumns(tournament.matches, isRoundRobin || tournament.bracket_type === 'swiss')
  }

  return (
    <div className="space-y-4">
      {predictionsEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border border-border bg-card">
          <span className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
            <Coins size={12} strokeWidth={1.6} /> {t('predictions.bannerTitle')}
          </span>
          <span className="font-mono text-xs text-foreground tabular-nums">
            {t('predictions.balanceLabel', { xp: xpBalance })}
          </span>
        </div>
      )}

      {renderBracketContent()}

      {entry && entryMatch && (
        <MatchResultDialog
          tournament={tournament}
          match={entryMatch}
          mode={entry.mode}
          onClose={() => setEntry(null)}
          onDone={onUpdate}
        />
      )}

      {!onSelectTeam && inspectedTeam && (
        <TeamMembersModal
          team={inspectedTeam.team}
          subtitle={inspectedTeam.subtitle}
          usersById={usersById}
          onClose={() => setInspectedTeam(null)}
        />
      )}
    </div>
  )
}
