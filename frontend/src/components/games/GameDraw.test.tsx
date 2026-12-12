import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../../i18n'
import GameDraw from './GameDraw'
import { DRAW_MS, REEL_LENGTH } from '../../lib/gameDraw'
import type { GameLibraryEntry, GameSessionNear, GameSessionResult } from '../../types'

// The winner is whatever index the test queues; the reel's filler stays random.
const picks = vi.hoisted(() => ({ next: [] as number[] }))
vi.mock('../../lib/gameDraw', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/gameDraw')>()
  return { ...real, randomIndex: (n: number) => (picks.next.shift() ?? 0) % n }
})

function game(id: number, name: string, genre: string | null = null): GameLibraryEntry {
  return { game_id: id, name, genre, max_players: 4, is_custom: false, is_favorite: false }
}
function near(id: number, name: string, missing: string): GameSessionNear {
  return { ...game(id, name), missing: [{ user_id: 100 + id, username: missing }] }
}
function session(games: GameLibraryEntry[], nearGames: GameSessionNear[] = []): GameSessionResult {
  return { games, near: nearGames }
}
const GAMES = [game(1, 'Valorant', 'FPS'), game(2, 'Rocket League'), game(3, 'Lethal Company')]
const noop = () => {}

function setReducedMotion(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: on && query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

const nearBox = () => screen.getByRole('checkbox', { name: /one player lacks/ })

describe('GameDraw', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })
  beforeEach(() => {
    vi.useFakeTimers()
    picks.next = []
    setReducedMotion(false)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('before any session, says how to get one and leads to the builder', () => {
    const onCompose = vi.fn()
    render(<GameDraw session={null} onCompose={onCompose} />)
    expect(screen.getByText(i18n.t('games.draw.idleHint'))).toBeInTheDocument()
    expect(screen.queryByTestId('game-draw-window')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Build the session/ }))
    expect(onCompose).toHaveBeenCalledTimes(1)
  })

  it('says a draw needs two games when the session found fewer', () => {
    render(<GameDraw session={session([game(1, 'Valorant')])} onCompose={noop} />)
    expect(screen.getByText(i18n.t('games.draw.notEnough'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Draw a game/ })).toBeNull()
  })

  it('rolls the reel for the draw time, then lands on the game drawn', () => {
    picks.next = [1]
    render(<GameDraw session={session(GAMES)} onCompose={noop} />)
    expect(screen.getByText('3 games in play')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Draw a game/ }))

    const strip = screen.getByTestId('game-draw-window').firstElementChild as HTMLElement
    expect(strip.children).toHaveLength(REEL_LENGTH)
    expect(strip.lastElementChild?.textContent).toBe('Rocket League')
    expect(strip.style.transform).toBe(`translateY(-${((REEL_LENGTH - 1) / REEL_LENGTH) * 100}%)`)
    expect(strip.style.transition).toContain(`${DRAW_MS}ms`)
    // While it turns: no result announced, the buttons wait.
    expect(screen.getByRole('button', { name: /Rolling/ })).toBeDisabled()
    expect(document.querySelector('[aria-live]')?.textContent).toBe('')

    act(() => {
      vi.advanceTimersByTime(DRAW_MS)
    })
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Drawn: Rocket League')
    expect(screen.getByTestId('game-draw-window').className).toContain('border-accent')
    expect(screen.getByRole('button', { name: /Draw again/ })).toBeEnabled()
  })

  it('sets a game aside and draws among the rest, then puts them all back', () => {
    picks.next = [0, 0]
    render(<GameDraw session={session(GAMES)} onCompose={noop} />)
    fireEvent.click(screen.getByRole('button', { name: /Draw a game/ }))
    act(() => {
      vi.advanceTimersByTime(DRAW_MS)
    })
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Drawn: Valorant')
    expect(screen.getByTestId('game-draw-details').textContent).toBe('FPS')

    fireEvent.click(screen.getByRole('button', { name: /Not this one/ }))
    expect(screen.getByText('2 games in play')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(DRAW_MS)
    })
    // Index 0 of what's left: Valorant is out of the reel's pool now.
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Drawn: Rocket League')
    const strip = screen.getByTestId('game-draw-window').firstElementChild as HTMLElement
    expect([...strip.children].some((row) => row.textContent === 'Valorant')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /Put them all back/ }))
    expect(screen.getByText('3 games in play')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Draw a game/ })).toBeInTheDocument()
  })

  it('with reduced motion, shows the game drawn at once, without a reel', () => {
    setReducedMotion(true)
    picks.next = [2]
    render(<GameDraw session={session(GAMES)} onCompose={noop} />)
    fireEvent.click(screen.getByRole('button', { name: /Draw a game/ }))
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Drawn: Lethal Company')
    const box = screen.getByTestId('game-draw-window')
    expect(box.querySelectorAll('.h-14')).toHaveLength(1)
  })

  it('starts over when the session result changes', () => {
    picks.next = [0]
    const { rerender } = render(<GameDraw session={session(GAMES)} onCompose={noop} />)
    fireEvent.click(screen.getByRole('button', { name: /Draw a game/ }))
    act(() => {
      vi.advanceTimersByTime(DRAW_MS)
    })
    rerender(<GameDraw session={session([game(4, 'Among Us'), game(5, 'Golf With Your Friends')])} onCompose={noop} />)
    expect(screen.getByText('2 games in play')).toBeInTheDocument()
    expect(screen.getByText('Ready to draw')).toBeInTheDocument()
    expect(document.querySelector('[aria-live]')?.textContent).toBe('')
  })

  it('takes the games one player lacks by itself when the group shares fewer than two, and says who lacks it', () => {
    setReducedMotion(true)
    picks.next = [1]
    render(
      <GameDraw
        session={session([game(1, 'Valorant', 'FPS')], [near(2, 'Lethal Company', 'carol'), near(3, 'Among Us', 'dave')])}
        onCompose={noop}
      />,
    )
    expect(nearBox()).toBeChecked()
    expect(screen.getByText('3 games in play')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Draw a game/ }))
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Drawn: Lethal Company')
    expect(screen.getByTestId('game-draw-details').textContent).toBe('missing: carol')

    // Out again: one game left, no draw.
    fireEvent.click(nearBox())
    expect(screen.getByText(i18n.t('games.draw.notEnough'))).toBeInTheDocument()
  })

  it('leaves them out while the whole group shares two games, until the box is ticked', () => {
    render(<GameDraw session={session(GAMES.slice(0, 2), [near(3, 'Among Us', 'dave')])} onCompose={noop} />)
    expect(nearBox()).not.toBeChecked()
    expect(screen.getByText('2 games in play')).toBeInTheDocument()
    fireEvent.click(nearBox())
    expect(screen.getByText('3 games in play')).toBeInTheDocument()
  })
})
