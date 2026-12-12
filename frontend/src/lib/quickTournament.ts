// The quick tournament (1.6.0): one button that creates the tournament, draws
// the teams, saves them and generates the bracket — and the "Redraw" that
// throws a bracket away while no match has a result. Each is a chain of API
// calls with no transaction around it, so a failure says which step stopped:
// the tournament is then left pending, editable by hand like any other.

import type { TFunction } from 'i18next'
import { tournamentsApi } from './api'
import { apiErrorMessage } from './apiError'
import { DRAW_COLORS, dealTeams } from './randomTeams'
import type { Tournament } from '../types'

export interface DrawPlayer {
  player_name: string
  user_id?: number | null
}

export interface TeamSpec {
  team_name: string
  color?: string
  members: { player_name: string; user_id?: number }[]
}

export type ChainStep = 'create' | 'reset' | 'teams' | 'bracket'

/** A chain that stopped: at which step, and the API error that stopped it. */
export class ChainError extends Error {
  constructor(public step: ChainStep, public original: unknown) {
    super(`quick tournament stopped at ${step}`)
  }
}

const member = (p: DrawPlayer) => (p.user_id != null ? { player_name: p.player_name, user_id: p.user_id } : { player_name: p.player_name })

/** The teams to save: one per player in solo (named after them), otherwise
 *  `teamCount` teams dealt at random, "Team 1", "Team 2"… in the draw colors. */
export function drawnTeams(
  players: readonly DrawPlayer[],
  solo: boolean,
  teamCount: number,
  teamName: (index: number) => string,
  rand: () => number = Math.random,
): TeamSpec[] {
  if (solo) return dealTeams(players, players.length, rand).map(([p]) => ({ team_name: p.player_name, members: [member(p)] }))
  return dealTeams(players, teamCount, rand).map((team, i) => ({
    team_name: teamName(i),
    color: DRAW_COLORS[i % DRAW_COLORS.length],
    members: team.map(member),
  }))
}

async function step<T>(name: ChainStep, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (e) {
    throw new ChainError(name, e)
  }
}

/** Saves the teams and generates the bracket of a tournament that is pending. */
async function teamsThenBracket(tid: number, teams: TeamSpec[]): Promise<void> {
  await step('teams', () => tournamentsApi.replaceTeams(tid, teams))
  await step('bracket', () => tournamentsApi.generateBrackets(tid))
}

export type QuickTournamentSpec = Parameters<typeof tournamentsApi.create>[0]

/**
 * Create → draw → PUT teams → generate. Resolves to the new tournament's id.
 * On a ChainError past 'create', `onCreated` has already been told the id, so
 * the caller can still open the (pending) tournament.
 */
export async function createQuickTournament(
  spec: QuickTournamentSpec,
  teams: TeamSpec[],
  onCreated: (id: number) => void = () => {},
): Promise<number> {
  const created = await step('create', () => tournamentsApi.create(spec))
  onCreated(created.id)
  await teamsThenBracket(created.id, teams)
  return created.id
}

/** The same players, drawn again: reset-brackets → new teams → generate. */
export async function redrawTournament(
  tournament: Pick<Tournament, 'id' | 'event_type' | 'teams'>,
  teamName: (index: number) => string,
  rand: () => number = Math.random,
): Promise<void> {
  const players = tournament.teams.flatMap((team) => team.members)
  const teams = drawnTeams(players, tournament.event_type === 'individual', tournament.teams.length, teamName, rand)
  await step('reset', () => tournamentsApi.resetBrackets(tournament.id))
  await teamsThenBracket(tournament.id, teams)
}

/** The toast for a chain that failed: the step, then the server's reason. */
export function chainErrorMessage(e: unknown, t: TFunction): string {
  if (e instanceof ChainError) {
    const detail = apiErrorMessage(e.original, t)
    // Stopped before anything changed: no tournament made, or (a match played
    // meanwhile) a bracket the server refused to reset. Just the reason.
    if (e.step === 'create' || e.step === 'reset') return detail
    return t('tournaments.quick.stoppedAt', { step: t(`tournaments.quick.steps.${e.step}`), detail })
  }
  return apiErrorMessage(e, t)
}
