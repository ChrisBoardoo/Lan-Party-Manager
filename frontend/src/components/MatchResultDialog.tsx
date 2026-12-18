import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Minus, Send, Undo2, X } from 'lucide-react'
import { tournamentsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { useToast } from '../contexts/ToastContext'
import {
  drawsAllowed, gamesOfMatch, parsePoints, seriesState, toGameInputs, winsNeeded,
} from '../lib/matchSeries'
import type { GameInput, Match, Team, Tournament } from '../types'
import Button from './ui/Button'

/** The name of a match's round: "Semi-Final", or "Round 2" in a round-robin. */
export function roundName(match: Pick<Match, 'round' | 'round_number'>, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (match.round.startsWith('round_')) return t('tournaments.result.roundN', { n: match.round_number })
  if (match.round.startsWith('wb_round_')) return t('roundLabels.wbRoundN', { n: match.round.slice(9) })
  if (match.round.startsWith('lb_round_')) return t('roundLabels.lbRoundN', { n: match.round.slice(9) })
  if (match.round.startsWith('swiss_')) return t('roundLabels.swissRoundN', { n: match.round.slice(6) })
  return t(`roundLabels.${match.round}`, { defaultValue: match.round.replace(/_/g, ' ') })
}

/**
 * Games listed one per line, "G1: Team A, 10–11" — under a match card (its
 * saved games, folded by default) and for a pending declaration the organizer
 * is about to confirm.
 */
export function GameLines({ games, teamA, teamB }: { games: GameInput[]; teamA: Team | null; teamB: Team | null }) {
  const { t } = useTranslation()
  return (
    <ol className="space-y-0.5">
      {games.map((g, i) => {
        const who = g.winner === 'draw'
          ? t('tournaments.result.draw')
          : (g.winner === 'a' ? teamA : teamB)?.team_name ?? t('tournaments.bracketView.tbd')
        const game = t('tournaments.result.gameShort', { n: i + 1 })
        return (
          // Wraps rather than truncates: with a long team name the points
          // (what the organizer checks before confirming) came last and were cut.
          <li key={i} className="font-mono-label text-[10px] text-muted-foreground break-words">
            {g.points_a != null || g.points_b != null
              ? t('tournaments.result.gameLinePoints', { game, winner: who, a: g.points_a ?? '–', b: g.points_b ?? '–' })
              : t('tournaments.result.gameLine', { game, winner: who })}
          </li>
        )
      })}
    </ol>
  )
}

interface Row {
  winner: GameInput['winner']
  pointsA: string
  pointsB: string
}

/** The game's winner has the lower free score (10 kills to 11). */
function wonWithLess(winner: Row['winner'], a: number | null | undefined, b: number | null | undefined): boolean {
  if (winner === 'draw' || a == null || b == null) return false
  return winner === 'a' ? a < b : b < a
}

const toRow = (g: GameInput): Row => ({
  winner: g.winner,
  pointsA: g.points_a != null ? String(g.points_a) : '',
  pointsB: g.points_b != null ? String(g.points_b) : '',
})

/**
 * Entering a match's result, game by game (1.6.0, the same dialog for the
 * bracket and the round-robin list). The organizer clicks who won each game —
 * the free score beside it (kills, goals…) is optional and decides nothing,
 * which is the whole point: the October LAN's LoL final went to the team with
 * fewer kills because the score field picked the winner.
 *
 * `save` (organizer, admin): PUT …/result, applied at once; an empty list
 * reopens the match. `report` (a player of the match): POST …/report, the same
 * games, waiting for the organizer's confirmation.
 *
 * Built for a phone at the LAN table: a full-screen sheet below `sm`, buttons
 * at least 48 px high, the save button always on screen.
 */
export default function MatchResultDialog({
  tournament,
  match,
  mode,
  onClose,
  onDone,
}: {
  tournament: Pick<Tournament, 'id' | 'bracket_type' | 'allow_draws'>
  match: Match
  mode: 'save' | 'report'
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const idOf = useId()
  const [rows, setRows] = useState<Row[]>(() => gamesOfMatch(match).map(toRow))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const teamA = match.team_a
  const teamB = match.team_b
  const nameA = teamA?.team_name ?? t('tournaments.bracketView.tbd')
  const nameB = teamB?.team_name ?? t('tournaments.bracketView.tbd')
  const bestOf = match.best_of
  const withDraws = drawsAllowed(tournament, match)
  const state = seriesState(rows, bestOf)
  const parsed = rows.map((r) => ({ a: parsePoints(r.pointsA), b: parsePoints(r.pointsB) }))
  const pointsInvalid = parsed.some((p) => p.a === undefined || p.b === undefined)
  const hadResult = match.status !== 'pending' || match.games.length > 0
  // Saving an empty list clears a result: worded (and colored) as such.
  const reopening = mode === 'save' && rows.length === 0 && hadResult
  const isLegacyResult = match.status === 'completed' && match.games.length === 0

  // The only winner that may change is the last game's: changing an earlier one
  // could decide the match before games already entered (the server's 422).
  const setWinner = (index: number, winner: Row['winner']) => {
    setRows((prev) => {
      if (index === prev.length) return [...prev, { winner, pointsA: '', pointsB: '' }]
      return prev.map((r, i) => (i === index ? { ...r, winner } : r))
    })
  }
  const setPoints = (index: number, side: 'pointsA' | 'pointsB', value: string) =>
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [side]: value } : r)))
  const removeLast = () => setRows((prev) => prev.slice(0, -1))

  const games: GameInput[] = rows.map((r, i) => ({ winner: r.winner, points_a: parsed[i].a, points_b: parsed[i].b }))

  const canSubmit = !busy && !pointsInvalid && (
    mode === 'report' ? state.decided : rows.length > 0 || hadResult
  )

  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    try {
      if (mode === 'save') {
        await tournamentsApi.setMatchResult(tournament.id, match.id, toGameInputs(games))
        push(reopening ? t('tournaments.result.reopened') : t('tournaments.result.saved'), 'success')
      } else {
        await tournamentsApi.reportMatch(tournament.id, match.id, toGameInputs(games))
        push(t('tournaments.result.sent'), 'success')
      }
      onDone()
      onClose()
    } catch (e) {
      // Kept open: what was entered stays there to fix and send again.
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const status = state.winner === 'draw'
    ? t('tournaments.result.drawn')
    : state.decided
      ? t('tournaments.result.wonBy', { name: state.winner === 'a' ? nameA : nameB, a: state.winsA, b: state.winsB })
      : rows.length === 0
        ? t('tournaments.result.notStarted')
        : state.leader
          ? t('tournaments.result.leads', { name: state.leader === 'a' ? nameA : nameB, a: state.winsA, b: state.winsB })
          : t('tournaments.result.level', { a: state.winsA, b: state.winsB })

  const submitLabel = mode === 'report'
    ? t('tournaments.result.send')
    : reopening
      ? t('tournaments.result.reopen')
      : state.decided || rows.length === 0
        ? t('tournaments.result.save')
        : t('tournaments.result.saveSoFar')

  const title = mode === 'report' ? t('tournaments.result.titleReport') : t('tournaments.result.titleSave')

  const winnerButton = (index: number, side: Row['winner'], locked: boolean) => {
    const row = rows[index]
    const selected = row?.winner === side
    const team = side === 'a' ? teamA : side === 'b' ? teamB : null
    const label = side === 'draw'
      ? t('tournaments.result.draw')
      : t('tournaments.result.wins', { name: side === 'a' ? nameA : nameB })
    return (
      <button
        type="button"
        onClick={() => setWinner(index, side)}
        disabled={busy || locked}
        aria-pressed={selected}
        className={`min-h-[48px] min-w-0 px-3 py-2 border flex items-center justify-center gap-2 text-sm font-semibold leading-tight text-center break-words transition-colors ${
          selected
            ? 'bg-accent text-accent-foreground border-accent'
            : locked
              ? 'border-border text-muted-foreground opacity-60'
              : 'border-border text-foreground hover:border-accent active:bg-accent/10'
        } ${side === 'draw' ? 'col-span-2' : ''}`}
      >
        {selected && <Check size={14} className="flex-shrink-0" />}
        {!selected && team?.color && <span className="w-2.5 h-2.5 flex-shrink-0" style={{ backgroundColor: team.color }} />}
        <span className="min-w-0">{label}</span>
      </button>
    )
  }

  const pointsField = (index: number, side: 'pointsA' | 'pointsB', teamName: string) => {
    const id = `${idOf}-g${index}-${side}`
    const label = t('tournaments.result.pointsFor', { name: teamName, n: index + 1 })
    const bad = (side === 'pointsA' ? parsed[index].a : parsed[index].b) === undefined
    return (
      <input
        id={id}
        aria-label={label}
        title={label}
        inputMode="numeric"
        maxLength={4}
        placeholder="–"
        value={rows[index][side]}
        onChange={(e) => setPoints(index, side, e.target.value)}
        disabled={busy}
        className={`w-16 h-11 text-center font-mono text-base bg-input border outline-none focus:border-accent ${
          bad ? 'border-red-500' : 'border-border'
        }`}
      />
    )
  }

  return (
    <div
      className="fixed inset-0 bg-background/90 z-50 flex items-stretch sm:items-center justify-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-card sm:border border-border w-full sm:max-w-lg h-full sm:h-auto sm:max-h-[90dvh] flex flex-col overscroll-contain">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:pt-4 border-b border-border">
          <div className="min-w-0">
            <p className="font-mono-label text-accent">{title}</p>
            <p className="font-mono-label text-[10px] text-muted-foreground mt-1">
              {roundName(match, t)} · {t('tournaments.result.matchN', { n: match.match_number })} · {t('tournaments.result.bestOfLine', { bo: bestOf, count: winsNeeded(bestOf) })}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t('common.close')} className="p-2 -m-2">
            <X size={18} className="text-muted-foreground hover:text-foreground" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          {/* Live score */}
          <div className="border border-border bg-muted/30 px-3 py-3">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <p className={`text-sm font-bold break-words min-w-0 ${state.winner === 'a' ? 'text-accent' : 'text-foreground'}`}>{nameA}</p>
              <p className="font-mono text-2xl font-black text-foreground tabular-nums" aria-live="polite">
                {state.winsA} – {state.winsB}
              </p>
              <p className={`text-sm font-bold break-words min-w-0 text-right ${state.winner === 'b' ? 'text-accent' : 'text-foreground'}`}>{nameB}</p>
            </div>
            <p className={`text-center text-xs mt-2 ${state.decided ? 'text-accent font-semibold' : 'text-muted-foreground'}`}>{status}</p>
          </div>

          {isLegacyResult && rows.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('tournaments.result.legacyHint', { a: match.score_a, b: match.score_b })}
            </p>
          )}

          {/* One block per game, then the next one to enter while undecided */}
          <ol className="space-y-3">
            {rows.map((row, i) => {
              const locked = i < rows.length - 1
              return (
                <li key={i} className="border border-border p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono-label text-muted-foreground">{t('tournaments.result.game', { n: i + 1 })}</p>
                    {i === rows.length - 1 && (
                      <button
                        type="button"
                        onClick={removeLast}
                        disabled={busy}
                        className="font-mono-label text-[10px] text-muted-foreground hover:text-red-400 flex items-center gap-1 min-h-[32px] px-1"
                      >
                        <Undo2 size={12} /> {t('tournaments.result.removeLast')}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {winnerButton(i, 'a', locked)}
                    {winnerButton(i, 'b', locked)}
                    {withDraws && winnerButton(i, 'draw', locked)}
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground mb-1.5">{t('tournaments.result.points')}</p>
                    <div className="flex items-center gap-2">
                      {pointsField(i, 'pointsA', nameA)}
                      <Minus size={12} className="text-muted-foreground flex-shrink-0" />
                      {pointsField(i, 'pointsB', nameB)}
                    </div>
                    {(parsed[i].a === undefined || parsed[i].b === undefined) && (
                      <p className="font-mono-label text-[10px] text-red-400 mt-1">{t('tournaments.result.pointsInvalid')}</p>
                    )}
                    {wonWithLess(row.winner, parsed[i].a, parsed[i].b) && (
                      // Not an error: kills don't decide a game. Said so the
                      // organizer double-checks the button, not the numbers.
                      <p className="text-[10px] text-muted-foreground mt-1">{t('tournaments.result.fewerPointsNote')}</p>
                    )}
                  </div>
                </li>
              )
            })}
            {state.canAddGame && (
              <li className="border border-dashed border-accent/50 p-3 space-y-3">
                <p className="font-mono-label text-accent">
                  {t('tournaments.result.game', { n: rows.length + 1 })}
                  <span className="text-muted-foreground"> · {t('tournaments.result.whoWon')}</span>
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {winnerButton(rows.length, 'a', false)}
                  {winnerButton(rows.length, 'b', false)}
                  {withDraws && winnerButton(rows.length, 'draw', false)}
                </div>
              </li>
            )}
          </ol>

          {mode === 'save' && match.status === 'completed' && match.games.length > 0 && (
            <p className="text-xs text-muted-foreground">{t('tournaments.result.rewriteHint')}</p>
          )}
          {reopening && (
            <p className="text-xs text-muted-foreground">{t('tournaments.result.reopenHint')}</p>
          )}
          {mode === 'report' && (
            <p className="text-xs text-muted-foreground">
              {state.decided ? t('tournaments.result.sendHint') : t('tournaments.result.reportNeedsDecided')}
            </p>
          )}
        </div>

        {/* Always on screen, also with five games open on a phone */}
        <div className="flex gap-3 px-4 sm:px-6 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3 border-t border-border bg-card">
          {/* !whitespace-normal: the French labels don't fit one line at 390 px. */}
          <Button
            onClick={submit}
            disabled={!canSubmit}
            variant={reopening ? 'danger' : 'primary'}
            className="flex-1 min-w-0 min-h-[48px] !px-3 !whitespace-normal text-center leading-tight"
          >
            {mode === 'report' ? <Send size={14} /> : <Check size={14} />}
            {busy ? t('common.saving') : submitLabel}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy} className="min-h-[48px]">
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
