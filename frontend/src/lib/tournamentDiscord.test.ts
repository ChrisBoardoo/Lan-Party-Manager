import { describe, expect, it } from 'vitest'
import { formatTournamentDiscordSummary } from './tournamentDiscord'
import type { RoundRobinStanding, Tournament } from '../types'

const LABELS = {
  formatLabel: 'Round Robin · BO1',
  ptsUnit: 'pts',
  firstPlaceShort: 'x 1st',
  wShort: 'W',
  dShort: 'D',
  lShort: 'L',
}

const BASE_ORG = {
  id: 1,
  username: 'CrossWax',
  role: 'admin' as const,
  avatar_url: null,
  is_active: true,
}

const baseTournament = (overrides: Partial<Tournament>): Tournament => ({
  id: 1,
  game_name: 'Counter-Strike 2',
  game_id: 1,
  bracket_type: 'round_robin',
  event_type: 'team',
  status: 'completed',
  max_team_size: 2,
  best_of: 1,
  final_best_of: 1,
  allow_draws: false,
  organizer_id: 1,
  event_id: 1,
  organizer: BASE_ORG as Tournament['organizer'],
  teams: [
    {
      id: 1,
      team_name: 'Où est Charlie Manager',
      score: 9,
      color: '#16a34a',
      seed: 1,
      members: [
        { id: 1, player_name: 'CrossWax', user_id: 1 },
        { id: 2, player_name: 'Byndou', user_id: 2 },
      ],
    },
    {
      id: 2,
      team_name: 'Les Brocos',
      score: 6,
      color: '#9333ea',
      seed: 2,
      members: [
        { id: 3, player_name: 'Marsha', user_id: 3 },
        { id: 4, player_name: 'HugeP', user_id: 4 },
      ],
    },
  ],
  matches: [],
  created_at: '2026-10-15T12:00:00Z',
  ...overrides,
})

describe('formatTournamentDiscordSummary', () => {
  it('formats Round Robin standings with alphabetically sorted rosters', () => {
    const standings: RoundRobinStanding[] = [
      { team_id: 1, team_name: 'Où est Charlie Manager', color: '#16a34a', seed: 1, played: 3, wins: 3, draws: 0, losses: 0, points: 9, games_won: 3, games_lost: 0 },
      { team_id: 2, team_name: 'Les Brocos', color: '#9333ea', seed: 2, played: 3, wins: 2, draws: 0, losses: 1, points: 6, games_won: 2, games_lost: 1 },
    ]
    const out = formatTournamentDiscordSummary(baseTournament({}), standings, LABELS)
    expect(out).toBe(
      [
        '🏆 **Counter-Strike 2** — Round Robin · BO1',
        '🥇 **Où est Charlie Manager** (Byndou, CrossWax) — 3W-0L · 9 pts',
        '🥈 **Les Brocos** (HugeP, Marsha) — 2W-1L · 6 pts',
      ].join('\n'),
    )
  })

  it('formats single-elimination bracket podium from completed final match', () => {
    const t = baseTournament({
      bracket_type: 'single_elimination',
      matches: [
        {
          id: 10,
          round: 'final',
          round_number: 2,
          match_number: 1,
          team_a_id: 1,
          team_b_id: 2,
          score_a: 2,
          score_b: 1,
          winner_id: 1,
          status: 'completed',
          team_a: null,
          team_b: null,
          best_of: 3,
          games: [],
          reported_games: null,
          reported_score_a: null,
          reported_score_b: null,
          reported_by: null,
        },
      ],
    })
    const out = formatTournamentDiscordSummary(t, [], { ...LABELS, formatLabel: 'Single Elim · BO3' })
    expect(out).toContain('🥇 **Où est Charlie Manager** (Byndou, CrossWax)')
    expect(out).toContain('🥈 **Les Brocos** (HugeP, Marsha)')
  })

  it('formats FFA Grand Prix cumulative standings cleanly', () => {
    const t = baseTournament({
      bracket_type: 'ffa_points',
      ffa_results: [
        { id: 1, round_number: 1, team_id: 1, placement: 1, points: 15 },
        { id: 2, round_number: 1, team_id: 2, placement: 2, points: 12 },
      ],
    })
    const out = formatTournamentDiscordSummary(t, [], { ...LABELS, formatLabel: 'FFA Grand Prix' })
    expect(out).toContain('🥇 **Où est Charlie Manager** (Byndou, CrossWax) — 15 pts · 1x 1st')
    expect(out).toContain('🥈 **Les Brocos** (HugeP, Marsha) — 12 pts')
  })
})
