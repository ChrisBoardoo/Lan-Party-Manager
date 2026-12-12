import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../i18n'
import { ToastProvider } from '../../contexts/ToastContext'
import DuelsBlock from './DuelsBlock'
import { botApi, duelsApi } from '../../lib/api'

// The Duels block's leaderboard has two tabs (lot E.6.3): the duels' points,
// and the Elo against the computer, a number of another kind, loaded only
// when its tab opens. A provisional Elo carries a "?".

vi.mock('../../lib/api', () => ({
  duelsApi: { overview: vi.fn(), history: vi.fn(), leaderboard: vi.fn(), members: vi.fn() },
  botApi: { me: vi.fn(), leaderboard: vi.fn() },
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, username: 'alice' } }) }))
vi.mock('../../contexts/AppConfigContext', () => ({ useAppConfig: () => ({ xpEnabled: false }) }))

const member = (id: number, username: string) => ({ id, username, avatar_url: null })
const LEVELS = [400, 500, 600].map((bot_elo) => ({ bot_elo, win: 20, draw: 0, loss: -20 }))

describe('DuelsBlock: the leaderboard and the computer', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(duelsApi.overview).mockResolvedValue({
      active: null, incoming: [], outgoing: [], live: [], record: { wins: 0, draws: 0, losses: 0 },
      rules: {
        max_incoming: 3, max_outgoing: 1, move_days: [1, 3, 7], default_move_days: 3, challenge_days: 14,
        abandon_days: 14, win_xp: 35, win_xp_per_month: 175, xp_min_ply: 10,
      },
    } as never)
    vi.mocked(duelsApi.history).mockResolvedValue([])
    vi.mocked(duelsApi.leaderboard).mockResolvedValue([
      { user: member(2, 'bob'), points: 2, games: 2, wins: 2, draws: 0, losses: 0 },
    ] as never)
    vi.mocked(botApi.me).mockResolvedValue({
      rating: 640, provisional: true, best_win: 600, open_game: null, last_game: null,
      next_color: 'white', start: 600, levels: LEVELS,
    } as never)
    vi.mocked(botApi.leaderboard).mockReset().mockResolvedValue([
      { user: member(3, 'carol'), rating: 1012, provisional: false, best_win: 1000 },
      { user: member(1, 'alice'), rating: 640, provisional: true, best_win: 600 },
    ] as never)
  })

  it('opens on the duels, and shows the Elo against the computer in its own tab', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><ToastProvider><DuelsBlock /></ToastProvider></MemoryRouter>)

    expect(await screen.findByText('bob')).toBeInTheDocument()
    expect(botApi.leaderboard).not.toHaveBeenCalled() // not before its tab opens
    expect(screen.getByRole('button', { name: 'Duels' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Computer' }))
    expect(screen.getByRole('button', { name: 'Computer' })).toHaveAttribute('aria-pressed', 'true')
    expect(botApi.leaderboard).toHaveBeenCalledWith(10)
    const list = (await screen.findByText('carol')).closest('ol')!
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('carol')
    expect(rows[0]).toHaveTextContent('1012')
    expect(rows[0]).not.toHaveTextContent('provisional')
    expect(rows[1]).toHaveTextContent('alice (you)')
    expect(rows[1]).toHaveTextContent('640?provisional') // the mark, and its words for a screen reader
    expect(screen.queryByText('bob')).not.toBeInTheDocument()
    expect(screen.getByText(/Elo against the computer/)).toBeInTheDocument()

    // The card next to it: the member's own Elo and the way in.
    expect(screen.getByRole('link', { name: /Elo 640.*Play/ })).toHaveAttribute('href', '/duels/bot')
  })
})
