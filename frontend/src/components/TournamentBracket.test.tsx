import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TournamentBracket from './TournamentBracket'
import type { Tournament } from '../types'

const mockSaveFfaRound = vi.fn()
const mockPush = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k) }),
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'Org', role: 'admin' } }),
}))

vi.mock('../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ predictionsEnabled: false }),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ push: (...args: unknown[]) => mockPush(...args) }),
}))

vi.mock('../lib/api', () => ({
  predictionsApi: {},
  tournamentsApi: {
    saveFfaRound: (...args: unknown[]) => mockSaveFfaRound(...args),
  },
}))

const BASE_ORG = {
  id: 1,
  username: 'Org',
  role: 'admin' as const,
  avatar_url: null,
  is_active: true,
}

describe('TournamentBracket formats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSaveFfaRound.mockResolvedValue({})
  })

  it('renders Winner Bracket, Loser Bracket and Grand Final for double_elimination', () => {
    const t: Tournament = {
      id: 1,
      game_name: 'SF6',
      game_id: null,
      bracket_type: 'double_elimination',
      event_type: 'individual',
      status: 'winner',
      max_team_size: 1,
      best_of: 3,
      final_best_of: 5,
      allow_draws: false,
      organizer_id: 1,
      event_id: null,
      organizer: BASE_ORG as Tournament['organizer'],
      teams: [],
      matches: [
        {
          id: 10,
          round: 'wb_round_1',
          round_number: 1,
          match_number: 1,
          team_a_id: null,
          team_b_id: null,
          score_a: 0,
          score_b: 0,
          winner_id: null,
          status: 'pending',
          team_a: null,
          team_b: null,
          best_of: 3,
          games: [],
          reported_games: null,
          reported_score_a: null,
          reported_score_b: null,
          reported_by: null,
          stage: 'winner',
        },
        {
          id: 11,
          round: 'lb_round_1',
          round_number: 1,
          match_number: 1,
          team_a_id: null,
          team_b_id: null,
          score_a: 0,
          score_b: 0,
          winner_id: null,
          status: 'pending',
          team_a: null,
          team_b: null,
          best_of: 3,
          games: [],
          reported_games: null,
          reported_score_a: null,
          reported_score_b: null,
          reported_by: null,
          stage: 'loser',
        },
        {
          id: 12,
          round: 'final',
          round_number: 3,
          match_number: 1,
          team_a_id: null,
          team_b_id: null,
          score_a: 0,
          score_b: 0,
          winner_id: null,
          status: 'pending',
          team_a: null,
          team_b: null,
          best_of: 5,
          games: [],
          reported_games: null,
          reported_score_a: null,
          reported_score_b: null,
          reported_by: null,
          stage: 'grand_final',
        },
      ],
      created_at: '2026-12-16T00:00:00Z',
    }

    render(<TournamentBracket tournament={t} onUpdate={vi.fn()} />)
    expect(screen.getByText('tournaments.bracketView.winnerBracket')).toBeInTheDocument()
    expect(screen.getByText('tournaments.bracketView.loserBracket')).toBeInTheDocument()
    expect(screen.getByText('tournaments.bracketView.grandFinal')).toBeInTheDocument()
  })

  it('renders FFA Grand Prix standings and saves round scores', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn()
    const t: Tournament = {
      id: 2,
      game_name: 'Mario Kart 8',
      game_id: null,
      bracket_type: 'ffa_points',
      event_type: 'individual',
      status: 'ffa_active',
      max_team_size: 1,
      best_of: 1,
      final_best_of: null,
      allow_draws: false,
      ffa_rounds: 3,
      organizer_id: 1,
      event_id: null,
      organizer: BASE_ORG as Tournament['organizer'],
      teams: [
        { id: 1, team_name: 'Alice', score: 15, color: null, seed: 1, members: [] },
        { id: 2, team_name: 'Bob', score: 12, color: null, seed: 2, members: [] },
      ],
      matches: [],
      ffa_results: [{ id: 1, round_number: 1, team_id: 1, placement: 1, points: 15 }],
      created_at: '2026-12-16T00:00:00Z',
    }

    render(<TournamentBracket tournament={t} onUpdate={onUpdate} />)
    expect(screen.getAllByText('Alice').length).toBeGreaterThanOrEqual(1)
    await user.click(screen.getByRole('button', { name: /tournaments\.ffa\.saveRound/i }))
    await waitFor(() => expect(mockSaveFfaRound).toHaveBeenCalledTimes(1))
    expect(onUpdate).toHaveBeenCalled()
  })
})
