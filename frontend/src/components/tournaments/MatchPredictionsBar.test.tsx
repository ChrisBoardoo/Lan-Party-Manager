// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '../../i18n'
import MatchPredictionsBar from './MatchPredictionsBar'
import { Match, MatchPredictionSummary } from '../../types'

const placeMock = vi.fn()
const cancelMock = vi.fn()

vi.mock('../../lib/api', () => ({
  predictionsApi: {
    place: (...args: unknown[]) => placeMock(...args),
    cancel: (...args: unknown[]) => cancelMock(...args),
  },
}))

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ push: vi.fn() }),
}))

const MATCH: Match = {
  id: 10,
  round: 'final',
  round_number: 1,
  match_number: 1,
  team_a_id: 101,
  team_b_id: 102,
  team_a: { id: 101, team_name: 'Alpha', color: '#FF3D00', seed: 1, score: 0, members: [] },
  team_b: { id: 102, team_name: 'Beta', color: '#00B0FF', seed: 2, score: 0, members: [] },
  score_a: 0,
  score_b: 0,
  winner_id: null,
  status: 'pending',
  best_of: 1,
  games: [],
  reported_score_a: null,
  reported_score_b: null,
  reported_games: null,
  reported_by: null,
}

const OPEN_SUMMARY: MatchPredictionSummary = {
  match_id: 10,
  total_xp: 50,
  count: 2,
  team_a_xp: 30,
  team_b_xp: 20,
  team_a_pct: 60,
  team_b_pct: 40,
  is_open: true,
  viewer_is_participant: false,
  my_prediction: null,
}

describe('MatchPredictionsBar', () => {
  beforeEach(() => {
    placeMock.mockReset()
    cancelMock.mockReset()
  })

  it('opens the inline picker and submits a wager', async () => {
    const updated: MatchPredictionSummary = {
      ...OPEN_SUMMARY,
      total_xp: 75,
      count: 3,
      my_prediction: {
        predicted_team_id: 102,
        wager_xp: 25,
        status: 'pending',
        payout_xp: 0,
        net_xp: -25,
      },
    }
    placeMock.mockResolvedValue({ prediction: updated, xp_balance: 75 })
    const onUpdated = vi.fn()

    render(
      <MatchPredictionsBar
        match={MATCH}
        summary={OPEN_SUMMARY}
        xpBalance={100}
        presets={[10, 25, 50]}
        onUpdated={onUpdated}
      />,
    )

    expect(screen.getByText(/60% · 40%/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Predict/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Beta' }))
    fireEvent.click(screen.getByRole('button', { name: '25' }))
    fireEvent.click(screen.getByRole('button', { name: /Bet 25 XP/i }))

    await waitFor(() => {
      expect(placeMock).toHaveBeenCalledWith(10, { predicted_team_id: 102, wager_xp: 25 })
      expect(onUpdated).toHaveBeenCalledWith(updated, 75)
    })
  })

  it('shows the participant lock notice when playing in the match', () => {
    render(
      <MatchPredictionsBar
        match={MATCH}
        summary={{ ...OPEN_SUMMARY, is_open: false, viewer_is_participant: true }}
        xpBalance={100}
        presets={[10, 25, 50]}
        onUpdated={vi.fn()}
      />,
    )
    expect(screen.getByText(/playing in this match/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Predict/i })).toBeNull()
  })
})
