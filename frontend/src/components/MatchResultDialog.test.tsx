import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import MatchResultDialog from './MatchResultDialog'
import { tournamentsApi } from '../lib/api'
import type { Match, Team } from '../types'

// The result entry (1.6.0): who won each game is clicked, the free score sits
// beside it and decides nothing, and the dialog never offers a game the
// server would refuse.

vi.mock('../lib/api', () => ({
  tournamentsApi: { setMatchResult: vi.fn(), reportMatch: vi.fn() },
}))

const team = (id: number, name: string): Team => ({ id, team_name: name, score: 0, color: null, seed: null, members: [] })

const match = (over: Partial<Match> = {}): Match => ({
  id: 9, round: 'semifinal', round_number: 1, match_number: 1,
  team_a_id: 1, team_b_id: 2, score_a: 0, score_b: 0, winner_id: null, status: 'pending',
  team_a: team(1, 'Alpha'), team_b: team(2, 'Bravo'),
  best_of: 3, games: [], reported_games: null,
  reported_score_a: null, reported_score_b: null, reported_by: null,
  ...over,
})

const last = <T,>(items: T[]): T => items[items.length - 1]

const elimination = { id: 4, bracket_type: 'single_elimination', allow_draws: false }

function open(m: Match, mode: 'save' | 'report' = 'save', tournament = elimination) {
  const onDone = vi.fn()
  const onClose = vi.fn()
  render(
    <ToastProvider>
      <MatchResultDialog tournament={tournament} match={m} mode={mode} onClose={onClose} onDone={onDone} />
    </ToastProvider>,
  )
  return { onDone, onClose }
}

describe('MatchResultDialog', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(tournamentsApi.setMatchResult).mockReset()
    vi.mocked(tournamentsApi.reportMatch).mockReset()
  })

  it('a BO3 won 2–1: three clicks, no fourth game, games sent in order', async () => {
    vi.mocked(tournamentsApi.setMatchResult).mockResolvedValue(match())
    const { onDone, onClose } = open(match())
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Alpha wins' }))
    expect(screen.getByText('Alpha leads 1–0')).toBeInTheDocument()
    // Game 2: the last button pair is the new game's.
    await user.click(last(screen.getAllByRole('button', { name: 'Bravo wins' })))
    expect(screen.getByText('Level 1–1')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Score of Alpha, game 2'), '10')
    await user.type(screen.getByLabelText('Score of Bravo, game 2'), '11')
    await user.click(last(screen.getAllByRole('button', { name: 'Alpha wins' })))
    expect(screen.getByText('Alpha wins the match 2–1')).toBeInTheDocument()
    expect(screen.queryByText(/Game 4/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Alpha wins' })).toHaveLength(3)

    await user.click(screen.getByRole('button', { name: /Save result/ }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(tournamentsApi.setMatchResult).toHaveBeenCalledWith(4, 9, [
      { winner: 'a' },
      { winner: 'b', points_a: 10, points_b: 11 },
      { winner: 'a' },
    ])
    expect(onClose).toHaveBeenCalled()
  })

  it('only the last game can change winner; removing it reopens the choice', async () => {
    open(match({ games: [
      { game_number: 1, winner_team_id: 1, points_a: null, points_b: null },
      { game_number: 2, winner_team_id: 1, points_a: null, points_b: null },
    ], status: 'completed', winner_id: 1, score_a: 2 }))
    const user = userEvent.setup()
    const alpha = screen.getAllByRole('button', { name: 'Alpha wins' })
    expect(alpha[0]).toBeDisabled()
    expect(alpha[1]).toBeEnabled()
    expect(screen.getByText(/changing it is logged/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove last game' }))
    expect(screen.getByText('Alpha leads 1–0')).toBeInTheDocument()
    expect(screen.getByText(/who won\?/)).toBeInTheDocument()
  })

  it('an empty list on a finished match is a reopen', async () => {
    vi.mocked(tournamentsApi.setMatchResult).mockResolvedValue(match())
    open(match({ best_of: 1, status: 'completed', winner_id: 2, games: [
      { game_number: 1, winner_team_id: 2, points_a: null, points_b: null },
    ] }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Remove last game' }))
    await user.click(screen.getByRole('button', { name: /Reopen match/ }))
    await waitFor(() => expect(tournamentsApi.setMatchResult).toHaveBeenCalledWith(4, 9, []))
  })

  it('nothing to save on a match not played yet (and no "reopen" wording)', () => {
    open(match())
    expect(screen.getByRole('button', { name: /Save result/ })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Reopen match/ })).not.toBeInTheDocument()
  })

  it('a malformed score blocks the save', async () => {
    open(match({ best_of: 1 }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Alpha wins' }))
    await user.type(screen.getByLabelText('Score of Alpha, game 1'), '1.5')
    expect(screen.getByText(/whole number from 0 to 9999/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save result/ })).toBeDisabled()
  })

  it('draws only where the tournament allows them', async () => {
    open(match({ best_of: 1 }), 'save', { id: 4, bracket_type: 'round_robin', allow_draws: true })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Draw' }))
    expect(screen.getByText('Match drawn')).toBeInTheDocument()
  })

  it('no draw button in elimination', () => {
    open(match({ best_of: 1 }))
    expect(screen.queryByRole('button', { name: 'Draw' })).not.toBeInTheDocument()
  })

  it('a player declares through /report, once the match is decided', async () => {
    vi.mocked(tournamentsApi.reportMatch).mockResolvedValue(match())
    const { onDone } = open(match(), 'report')
    const user = userEvent.setup()
    const send = screen.getByRole('button', { name: /Send declaration/ })
    await user.click(screen.getByRole('button', { name: 'Bravo wins' }))
    expect(send).toBeDisabled()
    await user.click(last(screen.getAllByRole('button', { name: 'Bravo wins' })))
    expect(send).toBeEnabled()
    await user.click(send)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(tournamentsApi.reportMatch).toHaveBeenCalledWith(4, 9, [{ winner: 'b' }, { winner: 'b' }])
    expect(tournamentsApi.setMatchResult).not.toHaveBeenCalled()
  })

  it('a refusal ends in a toast and keeps what was entered', async () => {
    vi.mocked(tournamentsApi.setMatchResult).mockRejectedValue({
      isAxiosError: true, message: 'Request failed',
      response: { status: 409, data: { detail: 'Reopen the next match first' } },
    })
    const { onClose } = open(match({ best_of: 1 }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Alpha wins' }))
    await user.click(screen.getByRole('button', { name: /Save result/ }))
    expect(await screen.findByText('Reopen the next match first')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Alpha wins the match 1–0')).toBeInTheDocument()
  })
})
