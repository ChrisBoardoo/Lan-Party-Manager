import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MiniGames from './MiniGames'

let duelsEnabled = true

vi.mock('../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ duelsEnabled }),
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'CrossWax', role: 'admin' } }),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ push: vi.fn() }),
}))

vi.mock('../contexts/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: vi.fn().mockResolvedValue(false) }),
}))

vi.mock('./duels/DuelsBlock', () => ({
  default: () => <div data-testid="duels-block">Chess Duels Block</div>,
}))

vi.mock('../lib/api', () => ({
  miniGamesApi: {
    listGames: vi.fn().mockResolvedValue([
      { slug: 'neon-survivor', metric: 'seconds_survived', detail_fields: ['kills'] },
    ]),
    leaderboard: vi.fn().mockResolvedValue([]),
    myBest: vi.fn().mockResolvedValue(null),
  },
}))

describe('MiniGames tabs', () => {
  beforeEach(() => {
    duelsEnabled = true
  })

  it('defaults to Chess tab first and switches to Solo Arcade on click', async () => {
    render(
      <MemoryRouter initialEntries={['/minigames']}>
        <MiniGames />
      </MemoryRouter>,
    )

    const chessTab = screen.getByRole('tab', { name: /Chess/i })
    const arcadeTab = screen.getByRole('tab', { name: /Solo Arcade/i })
    expect(chessTab).toHaveAttribute('aria-selected', 'true')
    expect(arcadeTab).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('duels-block')).toBeInTheDocument()

    fireEvent.click(arcadeTab)
    expect(arcadeTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('duels-block')).not.toBeInTheDocument()
    expect(await screen.findByTitle(/neon-survivor|Neon Survivor/i)).toBeInTheDocument()
  })

  it('opens directly on Solo Arcade when ?mode=arcade is set', async () => {
    render(
      <MemoryRouter initialEntries={['/minigames?mode=arcade']}>
        <MiniGames />
      </MemoryRouter>,
    )

    const arcadeTab = screen.getByRole('tab', { name: /Solo Arcade/i })
    expect(arcadeTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('duels-block')).not.toBeInTheDocument()
    expect(await screen.findByTitle(/neon-survivor|Neon Survivor/i)).toBeInTheDocument()
  })

  it('renders Solo Arcade directly without tabs when duels are disabled', async () => {
    duelsEnabled = false
    render(
      <MemoryRouter initialEntries={['/minigames']}>
        <MiniGames />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(await screen.findByTitle(/neon-survivor|Neon Survivor/i)).toBeInTheDocument()
  })
})
