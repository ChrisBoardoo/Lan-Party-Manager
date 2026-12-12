import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tournamentsApi } from './api'
import { ChainError, chainErrorMessage, createQuickTournament, drawnTeams, redrawTournament } from './quickTournament'
import type { Team, Tournament } from '../types'

// The quick tournament is four API calls with nothing atomic around them: the
// order matters, and so does saying which one stopped.

vi.mock('./api', () => ({
  tournamentsApi: {
    create: vi.fn(),
    replaceTeams: vi.fn(),
    generateBrackets: vi.fn(),
    resetBrackets: vi.fn(),
  },
}))

const api = vi.mocked(tournamentsApi)
const name = (i: number) => `Team ${i + 1}`
const fixedRand = () => 0.42

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key} ${JSON.stringify(opts)}` : key) as unknown as Parameters<typeof chainErrorMessage>[1]

beforeEach(() => {
  vi.resetAllMocks()
})

describe('drawnTeams', () => {
  const players = ['a', 'b', 'c', 'd', 'e'].map((p, i) => ({ player_name: p, user_id: i + 1 }))

  it('deals everyone into named, colored teams', () => {
    const teams = drawnTeams(players, false, 2, name, fixedRand)
    expect(teams.map((x) => x.team_name)).toEqual(['Team 1', 'Team 2'])
    expect(teams.every((x) => x.color)).toBe(true)
    expect(teams.flatMap((x) => x.members.map((m) => m.user_id)).sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('solo: one team per player, named after them; a guest keeps no user_id', () => {
    const teams = drawnTeams([...players, { player_name: 'guest', user_id: null }], true, 0, name, fixedRand)
    expect(teams).toHaveLength(6)
    expect(teams.every((x) => x.members.length === 1 && x.team_name === x.members[0].player_name)).toBe(true)
    expect(teams.find((x) => x.team_name === 'guest')?.members[0]).toEqual({ player_name: 'guest' })
  })
})

describe('createQuickTournament', () => {
  const spec = { game_name: 'LoL', bracket_type: 'single_elimination', event_type: 'team', max_team_size: 2, best_of: 3 }
  const teams = [{ team_name: 'Team 1', members: [] }, { team_name: 'Team 2', members: [] }]

  it('creates, saves the teams, generates — in that order', async () => {
    api.create.mockResolvedValue({ id: 12 } as Tournament)
    api.replaceTeams.mockResolvedValue([])
    api.generateBrackets.mockResolvedValue({})
    const onCreated = vi.fn()
    await expect(createQuickTournament(spec, teams, onCreated)).resolves.toBe(12)
    expect(api.create).toHaveBeenCalledWith(spec)
    expect(api.replaceTeams).toHaveBeenCalledWith(12, teams)
    expect(api.generateBrackets).toHaveBeenCalledWith(12)
    expect(onCreated).toHaveBeenCalledWith(12)
    expect(api.replaceTeams.mock.invocationCallOrder[0]).toBeLessThan(api.generateBrackets.mock.invocationCallOrder[0])
  })

  it('a failed bracket says so, and the tournament was already handed over', async () => {
    api.create.mockResolvedValue({ id: 12 } as Tournament)
    api.replaceTeams.mockResolvedValue([])
    api.generateBrackets.mockRejectedValue(new Error('boom'))
    const onCreated = vi.fn()
    const err = await createQuickTournament(spec, teams, onCreated).catch((e) => e)
    expect(err).toBeInstanceOf(ChainError)
    expect(err.step).toBe('bracket')
    expect(onCreated).toHaveBeenCalledWith(12)
    expect(chainErrorMessage(err, t)).toContain('tournaments.quick.stoppedAt')
  })

  it('a refused creation stops there, with the server reason only', async () => {
    api.create.mockRejectedValue(new Error('boom'))
    const onCreated = vi.fn()
    const err = await createQuickTournament(spec, teams, onCreated).catch((e) => e)
    expect(err.step).toBe('create')
    expect(onCreated).not.toHaveBeenCalled()
    expect(api.replaceTeams).not.toHaveBeenCalled()
    expect(chainErrorMessage(err, t)).not.toContain('stoppedAt')
  })
})

describe('redrawTournament', () => {
  const team = (id: number, members: [string, number | null][]): Team => ({
    id, team_name: `T${id}`, score: 0, color: null, seed: null,
    members: members.map(([player_name, user_id], i) => ({ id: id * 10 + i, player_name, user_id })),
  })

  it('resets, then the same players into as many teams, then generates', async () => {
    api.resetBrackets.mockResolvedValue({})
    api.replaceTeams.mockResolvedValue([])
    api.generateBrackets.mockResolvedValue({})
    const tournament = {
      id: 5,
      event_type: 'team' as const,
      teams: [team(1, [['a', 1], ['b', 2], ['c', 3]]), team(2, [['d', 4], ['guest', null]])],
    }
    await redrawTournament(tournament, name, fixedRand)
    expect(api.resetBrackets).toHaveBeenCalledWith(5)
    const [, sent] = api.replaceTeams.mock.calls[0]
    expect(sent).toHaveLength(2)
    expect(sent.flatMap((x) => x.members.map((m) => m.player_name)).sort()).toEqual(['a', 'b', 'c', 'd', 'guest'])
    expect(api.generateBrackets).toHaveBeenCalledWith(5)
  })

  it('a refused reset (a match was played meanwhile) changes nothing else', async () => {
    api.resetBrackets.mockRejectedValue(new Error('409'))
    const err = await redrawTournament({ id: 5, event_type: 'team', teams: [team(1, [['a', 1]]), team(2, [['b', 2]])] }, name)
      .catch((e) => e)
    expect(err.step).toBe('reset')
    expect(api.replaceTeams).not.toHaveBeenCalled()
  })
})
