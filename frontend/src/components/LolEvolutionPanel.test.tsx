import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import LolEvolutionPanel from './LolEvolutionPanel'
import type { LanEvent, LolMatch } from '../types'

const { sampleMatches } = vi.hoisted(() => {
  const list: LolMatch[] = [
    {
      id: 1,
      event_id: 1,
      category: 'custom',
      game_mode: 'CLASSIC',
      duration_s: 1800,
      played_at: '2026-03-01T20:00:00',
      submitted_by: 'Alice',
      players: [
        { user_id: 1, username: 'Alice', riot_id: 'A#1', champion: 'Ahri', team_id: 100, win: true, kills: 12, deaths: 2, assists: 8, damage: 28000 },
        { user_id: 2, username: 'Bob', riot_id: 'B#1', champion: 'Garen', team_id: 200, win: false, kills: 3, deaths: 7, assists: 2, damage: 11000 },
      ],
    },
    {
      id: 2,
      event_id: 2,
      category: 'aram',
      game_mode: 'ARAM',
      duration_s: 1100,
      played_at: '2026-10-10T22:00:00',
      submitted_by: 'Bob',
      players: [
        { user_id: 1, username: 'Alice', riot_id: 'A#1', champion: 'Lux', team_id: 100, win: false, kills: 6, deaths: 6, assists: 10, damage: 21000 },
        { user_id: 2, username: 'Bob', riot_id: 'B#1', champion: 'Lee', team_id: 200, win: true, kills: 10, deaths: 4, assists: 12, damage: 25000 },
      ],
    },
  ]
  return { sampleMatches: list }
})

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'Alice', role: 'admin' } }),
}))

vi.mock('../lib/api', () => ({
  lolApi: {
    matches: vi.fn().mockResolvedValue(sampleMatches),
  },
}))

const events: LanEvent[] = [
  { id: 1, title: 'LAN 2026 #1', start_date: '2026-03-01', end_date: '2026-03-04' } as LanEvent,
  { id: 2, title: 'LAN 2026 #2', start_date: '2026-10-10', end_date: '2026-10-13' } as LanEvent,
]

describe('LolEvolutionPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('switches metrics (Winrate, Games, Damage, KDA), toggles multi-LAN scope, and supports 2x2 grid view', async () => {
    render(<LolEvolutionPanel events={events} />)

    // Loads and displays default Winrate % chart with 2 matches
    expect(await screen.findByRole('img', { name: 'Winrate %' })).toBeInTheDocument()
    expect(screen.getByText('2 matches')).toBeInTheDocument()

    // Switch to Damage tab and Per match mode
    fireEvent.click(screen.getByRole('tab', { name: /Damage/i }))
    expect(screen.getByRole('img', { name: 'Damage' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Per match/i }))
    expect(screen.getByText(/Damage dealt to champions per match/i)).toBeInTheDocument()

    // Multi-LAN filter: pick LAN 2026 #1 -> 1 match; then add LAN 2026 #2 -> 2 matches
    fireEvent.click(screen.getByRole('button', { name: 'LAN 2026 #1' }))
    expect(screen.getByText('1 match')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'LAN 2026 #2' }))
    expect(screen.getByText('2 matches')).toBeInTheDocument()

    // Toggle 2x2 grid view: all 4 metric charts render simultaneously
    fireEvent.click(screen.getByRole('button', { name: /2×2 Grid/i }))
    expect(screen.getByRole('img', { name: 'Winrate %' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Games played' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Damage' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'KDA' })).toBeInTheDocument()
  })
})
