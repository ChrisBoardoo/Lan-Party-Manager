// A tournament match as a series of games (BO1/BO3/BO5, 1.6.0). The server
// decides for real (PUT …/result recomputes everything); this is the same rule
// run in the browser so the result entry can show the live score, stop offering
// games once the match is decided, and never send a list the server would
// refuse. The organizer clicks who won each game: the winner is never inferred
// from a free score again (the October LAN's LoL match was won 10 kills to 11).

import type { GameInput, Match, MatchGame, Tournament } from '../types'

export type Side = 'a' | 'b'

export const BEST_OF_CHOICES = [1, 3, 5] as const

/** Highest value a game's free score (kills, goals…) may take, as the server checks. */
export const MAX_POINTS = 9999

/** Games a side needs to win the match: 1 in BO1, 2 in BO3, 3 in BO5. */
export function winsNeeded(bestOf: number): number {
  return Math.floor(Math.max(1, bestOf) / 2) + 1
}

export interface SeriesState {
  winsA: number
  winsB: number
  /** Who took the match, once decided: 'draw' only for a drawn BO1. */
  winner: Side | 'draw' | null
  decided: boolean
  /** Who is ahead right now (null when level). */
  leader: Side | null
  /** True while one more game can be entered. */
  canAddGame: boolean
  /** Games entered after the game that decided the match: the server answers
   *  422, so the entry never lets this happen; 0 for any list it builds. */
  extraGames: number
}

/** Where a series stands after `games`, in order. */
export function seriesState(games: readonly Pick<GameInput, 'winner'>[], bestOf: number): SeriesState {
  const need = winsNeeded(bestOf)
  let winsA = 0
  let winsB = 0
  let winner: SeriesState['winner'] = null
  let decidedAt = -1
  games.forEach((g, i) => {
    if (decidedAt >= 0) return
    if (g.winner === 'a') winsA++
    else if (g.winner === 'b') winsB++
    else if (bestOf === 1) winner = 'draw'  // a drawn BO1 ends the match, 0–0
    if (winner === null) {
      if (winsA >= need) winner = 'a'
      else if (winsB >= need) winner = 'b'
    }
    if (winner !== null) decidedAt = i
  })
  const decided = winner !== null
  return {
    winsA,
    winsB,
    winner,
    decided,
    leader: winsA > winsB ? 'a' : winsB > winsA ? 'b' : null,
    canAddGame: !decided && games.length < Math.max(1, bestOf),
    extraGames: decided ? games.length - decidedAt - 1 : 0,
  }
}

/** The server's games of a match, as sides: who won each from the two team ids. */
export function gamesOfMatch(match: Pick<Match, 'team_a_id' | 'team_b_id'> & { games: readonly MatchGame[] }): GameInput[] {
  return [...match.games]
    .sort((x, y) => x.game_number - y.game_number)
    .map((g) => ({
      winner: g.winner_team_id == null ? 'draw' : g.winner_team_id === match.team_a_id ? 'a' : 'b',
      points_a: g.points_a,
      points_b: g.points_b,
    }))
}

/** "Draw" is offered only where the server accepts it: round-robin, draws
 *  allowed on the tournament, and a BO1 match. */
export function drawsAllowed(
  tournament: Pick<Tournament, 'bracket_type' | 'allow_draws'>,
  match: Pick<Match, 'best_of' | 'stage'>,
): boolean {
  const stageOk =
    tournament.bracket_type === 'round_robin' ||
    ((tournament.bracket_type === 'groups_then_knockout' || tournament.bracket_type === 'swiss') &&
      match.stage !== 'knockout' &&
      match.stage !== 'third_place')
  return stageOk && tournament.allow_draws && match.best_of === 1
}

/** True when the bracket can still be thrown away and drawn again: matches
 *  exist and none between two teams has a game, a winner or a result (a
 *  round-robin draw has no winner) — the server's rule for POST
 *  …/reset-brackets, which leaves byes and still-empty later rounds aside. */
export function canRedraw(
  matches: readonly Pick<Match, 'team_a_id' | 'team_b_id' | 'winner_id' | 'games' | 'status'>[],
): boolean {
  return matches.length > 0 && matches.every((m) =>
    m.team_a_id == null || m.team_b_id == null ||
    (m.games.length === 0 && m.winner_id == null && m.status !== 'completed'))
}

/** A game's optional free score as typed: '' = none, a whole number from 0 to
 *  MAX_POINTS, anything else is invalid (undefined). */
export function parsePoints(text: string): number | null | undefined {
  const s = text.trim()
  if (s === '') return null
  if (!/^\d+$/.test(s)) return undefined
  const n = Number(s)
  return n <= MAX_POINTS ? n : undefined
}

/** The body of PUT …/result and POST …/report: points left out when empty. */
export function toGameInputs(games: readonly GameInput[]): GameInput[] {
  return games.map((g) => {
    const out: GameInput = { winner: g.winner }
    if (g.points_a != null) out.points_a = g.points_a
    if (g.points_b != null) out.points_b = g.points_b
    return out
  })
}

export interface FormatSettings {
  best_of: number
  final_best_of: number | null
  allow_draws: boolean
}

/** The BO settings a tournament form sends, cleaned the way the server
 *  validates them (422 otherwise): a final BO only outside round-robin, draws
 *  only in round-robin BO1. A choice hidden by the format is dropped rather
 *  than sent. */
export function formatSettings(
  bracketType: string,
  bestOf: number,
  finalBestOf: number | null,
  allowDraws: boolean,
): FormatSettings {
  const hasFinal = bracketType === 'single_elimination' || bracketType === 'groups_then_knockout' || bracketType === 'double_elimination'
  const supportsDraws = bracketType === 'round_robin' || bracketType === 'groups_then_knockout' || bracketType === 'swiss'
  return {
    best_of: bracketType === 'ffa_points' ? 1 : bestOf,
    final_best_of: hasFinal ? finalBestOf : null,
    allow_draws: supportsDraws && bestOf === 1 ? allowDraws : false,
  }
}
