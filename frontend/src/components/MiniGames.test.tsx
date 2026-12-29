import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MiniGames from './MiniGames'

let duelsEnabled = true
let mobileViewport = false

vi.mock('../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ duelsEnabled }),
}))

vi.mock('../hooks/useMediaQuery', () => ({
  useMediaQuery: () => mobileViewport,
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
    mobileViewport = false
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
    expect(arcadeTab).toHaveTextContent(/Neon Survivor/i)
    expect(arcadeTab).not.toHaveTextContent(/Georges Apinball/i)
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

  it('toggles desktop fullscreen modal without remounting the iframe and supports postMessage bridge', async () => {
    duelsEnabled = false
    render(
      <MemoryRouter initialEntries={['/minigames']}>
        <MiniGames />
      </MemoryRouter>,
    )

    const iframeBefore = (await screen.findByTitle(/neon-survivor|Neon Survivor/i)) as HTMLIFrameElement
    const stage = screen.getByTestId('minigame-stage')
    expect(stage).toHaveAttribute('data-fullscreen', 'false')

    fireEvent.click(screen.getByRole('button', { name: /Fullscreen/i }))
    expect(stage).toHaveAttribute('data-fullscreen', 'true')
    expect(screen.getByTitle(/neon-survivor|Neon Survivor/i)).toBe(iframeBefore)

    // Exit via modal header button
    fireEvent.click(screen.getByRole('button', { name: /Exit/i }))
    expect(stage).toHaveAttribute('data-fullscreen', 'false')

    // Toggle via postMessage from the embedded game
    const fakeSource = iframeBefore.contentWindow
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: fakeSource,
          data: { source: 'lpm-minigame', id: 42, type: 'toggle-fullscreen' },
        }),
      )
    })
    expect(stage).toHaveAttribute('data-fullscreen', 'true')
  })

  it('uses a launch card on mobile and opens the iframe directly inside a fullscreen modal', async () => {
    duelsEnabled = false
    mobileViewport = true
    render(
      <MemoryRouter initialEntries={['/minigames']}>
        <MiniGames />
      </MemoryRouter>,
    )

    // Wait for games to load — mobile shows launch card, NOT inline iframe
    const playBtn = await screen.findByRole('button', { name: /Play fullscreen/i })
    expect(screen.queryByTitle(/neon-survivor|Neon Survivor/i)).not.toBeInTheDocument()

    // Tap launch card -> mounts fullscreen modal with iframe + Exit button
    fireEvent.click(playBtn)
    expect(screen.getByTestId('minigame-stage')).toHaveAttribute('data-fullscreen', 'true')
    expect(screen.getByTitle(/neon-survivor|Neon Survivor/i)).toBeInTheDocument()

    // Tap Exit -> returns cleanly to the launch card
    fireEvent.click(screen.getByRole('button', { name: /Exit/i }))
    expect(screen.queryByTitle(/neon-survivor|Neon Survivor/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Play fullscreen/i })).toBeInTheDocument()
  })
})
