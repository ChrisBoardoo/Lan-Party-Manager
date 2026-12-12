import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import BotGamePage from './BotGamePage'
import { botApi } from '../lib/api'

// Chess against the computer, the page's side (lot E.6.2): the ladder, a game
// played against the worker (mocked here: the engine has its own tests), the
// copy kept on the device for a reload, a game left open elsewhere, and the
// result sent to the server, which moves the Elo.

vi.mock('../lib/api', () => ({
  botApi: { me: vi.fn(), start: vi.fn(), finish: vi.fn(), leaderboard: vi.fn() },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 7, username: 'alice', avatar_url: null } }),
}))
vi.mock('../lib/chessSound', () => ({ chessSoundOn: () => false, setChessSound: vi.fn(), playChessMove: vi.fn() }))
const bot = vi.hoisted(() => ({ ask: vi.fn(), dispose: vi.fn() }))
vi.mock('../lib/chessBot/client', () => ({ createBotClient: () => bot }))

const LEVELS = [400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600]
  .map((bot_elo) => ({ bot_elo, win: 20, draw: 0, loss: -20 }))
const me = (over: object = {}) => ({
  rating: 600, provisional: true, best_win: null, open_game: null, last_game: null,
  next_color: 'white', start: 600, levels: LEVELS, ...over,
})
const game = (over: object = {}) => ({
  id: 5, bot_elo: 600, color: 'white', status: 'playing', result: null, end_reason: null, plies: 0,
  rating_before: null, rating_after: null, started_at: '2026-12-04T18:00:00', finished_at: null, ...over,
})
const SAVED = 'lpm.chess.bot.7'
const saved = () => JSON.parse(localStorage.getItem(SAVED) ?? 'null')
const square = (name: string) => document.querySelector<HTMLButtonElement>(`button[data-square="${name}"]`)!
// 1. f3 e5 2. g4: Black mates with Qh4.
const FOOLS = ['f2f3', 'e7e5', 'g2g4']

const renderPage = () => render(<MemoryRouter><ToastProvider><BotGamePage /></ToastProvider></MemoryRouter>)

describe('BotGamePage', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    localStorage.clear()
    vi.mocked(botApi.me).mockReset().mockResolvedValue(me() as never)
    vi.mocked(botApi.start).mockReset()
    vi.mocked(botApi.finish).mockReset()
    bot.ask.mockReset()
    vi.spyOn(Math, 'random').mockReturnValue(0) // the bot's pause: its shortest
  })
  afterEach(() => vi.restoreAllMocks())

  it('starts on the 600 bot, plays a move, gets the bot\'s answer and keeps the game on the device', async () => {
    vi.mocked(botApi.start).mockResolvedValue({ game: game(), abandoned: null, rating: 600 } as never)
    bot.ask.mockResolvedValue({ uci: 'e7e5', kind: 'search', depth: 1, nodes: 1, score: 0 })
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByText('600')).toBeInTheDocument() // the Elo
    expect(screen.getByText('provisional')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Play the 600 bot\s*\+20 \/ −20/ }))
    expect(botApi.start).toHaveBeenCalledWith(600)
    expect(await screen.findByRole('heading', { name: 'Your move' })).toBeInTheDocument()
    expect(screen.getByText('Computer 600')).toBeInTheDocument()
    expect(saved()).toEqual({ id: 5, botElo: 600, color: 'white', moves: [] })

    await user.click(square('e2'))
    await user.click(square('e4'))
    expect(bot.ask).toHaveBeenCalledWith(['e2e4'], 600)
    expect(screen.getByRole('heading', { name: 'The computer is thinking…' })).toBeInTheDocument()
    await waitFor(() => expect(square('e5')).toHaveAccessibleName('e5, black pawn'), { timeout: 2000 })
    expect(screen.getByRole('heading', { name: 'Your move' })).toBeInTheDocument()
    expect(saved().moves).toEqual(['e2e4', 'e7e5'])
    expect(botApi.finish).not.toHaveBeenCalled()
  })

  it('resumes the game this device kept, without starting another', async () => {
    localStorage.setItem(SAVED, JSON.stringify({ id: 5, botElo: 600, color: 'white', moves: ['e2e4', 'e7e5'] }))
    vi.mocked(botApi.me).mockResolvedValue(me({ open_game: game() }) as never)
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Your move' })).toBeInTheDocument()
    expect(square('e4')).toHaveAccessibleName('e4, white pawn')
    expect(square('e5')).toHaveAccessibleName('e5, black pawn')
    expect(botApi.start).not.toHaveBeenCalled()
    expect(bot.ask).not.toHaveBeenCalled() // White to move: the member's turn
  })

  it('offers to give up a game left open on another device, which counts as lost', async () => {
    localStorage.setItem(SAVED, JSON.stringify({ id: 3, botElo: 600, color: 'white', moves: [] })) // an older game
    vi.mocked(botApi.me)
      .mockResolvedValueOnce(me({ open_game: game({ id: 9, bot_elo: 800 }) }) as never)
      .mockResolvedValue(me({
        rating: 588,
        last_game: game({ id: 9, bot_elo: 800, status: 'finished', result: 'loss', end_reason: 'resignation', rating_before: 600, rating_after: 588 }),
      }) as never)
    vi.mocked(botApi.finish).mockResolvedValue({} as never)
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByText(/still open on another device/)).toBeInTheDocument()
    expect(saved()).toBeNull() // the stale copy is gone
    expect(screen.queryByRole('button', { name: /Play the/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Give it up' }))
    expect(botApi.finish).toHaveBeenCalledWith(9, [], 'resignation')
    expect(await screen.findByText('Lost against the 800 bot')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Step down to 700/ })).toBeInTheDocument()
  })

  it('sends a checkmate with every move, then shows the Elo and the next step up', async () => {
    localStorage.setItem(SAVED, JSON.stringify({ id: 5, botElo: 600, color: 'black', moves: FOOLS }))
    vi.mocked(botApi.me).mockResolvedValue(me({ open_game: game({ color: 'black' }) }) as never)
    const done = game({
      color: 'black', status: 'finished', result: 'win', end_reason: 'checkmate', plies: 4, rating_before: 600, rating_after: 620,
    })
    vi.mocked(botApi.finish).mockResolvedValue({ game: done, rating: 620, provisional: true, best_win: 600 } as never)
    const user = userEvent.setup()
    renderPage()

    await screen.findByRole('heading', { name: 'Your move' })
    await user.click(square('d8'))
    await user.click(square('h4'))
    expect(botApi.finish).toHaveBeenCalledWith(5, [...FOOLS, 'd8h4'], 'checkmate')
    expect(await screen.findByRole('heading', { name: 'You win' })).toBeInTheDocument()
    expect(screen.getByText('by checkmate')).toBeInTheDocument()
    expect(screen.getByText('Elo 600 → 620 (+20)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Climb to 700/ })).toBeInTheDocument()
    expect(saved()).toBeNull()
    expect(bot.ask).not.toHaveBeenCalled()
  })

  it('sends on load a game that ended before its result reached the server', async () => {
    localStorage.setItem(SAVED, JSON.stringify({ id: 5, botElo: 600, color: 'white', moves: ['e2e4'], end: 'resignation' }))
    vi.mocked(botApi.me).mockResolvedValue(me({ open_game: game() }) as never)
    vi.mocked(botApi.finish).mockResolvedValue({
      game: game({ status: 'finished', result: 'loss', end_reason: 'resignation', plies: 1, rating_before: 600, rating_after: 580 }),
      rating: 580, provisional: true, best_win: null,
    } as never)
    renderPage()

    expect(await screen.findByRole('heading', { name: 'You lose' })).toBeInTheDocument()
    expect(botApi.finish).toHaveBeenCalledTimes(1)
    expect(botApi.finish).toHaveBeenCalledWith(5, ['e2e4'], 'resignation')
    expect(await screen.findByText('Elo 600 → 580 (−20)')).toBeInTheDocument()
  })

  it('keeps a resigned game when the server can\'t be reached, and sends it again', async () => {
    localStorage.setItem(SAVED, JSON.stringify({ id: 5, botElo: 600, color: 'white', moves: [] }))
    vi.mocked(botApi.me).mockResolvedValue(me({ open_game: game() }) as never)
    vi.mocked(botApi.finish)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValue({
        game: game({ status: 'finished', result: 'loss', end_reason: 'resignation', rating_before: 600, rating_after: 580 }),
        rating: 580, provisional: true, best_win: null,
      } as never)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Resign' }))
    expect(await screen.findByText(/didn't reach the server/)).toBeInTheDocument()
    expect(saved()).toEqual({ id: 5, botElo: 600, color: 'white', moves: [], end: 'resignation' })
    await user.click(screen.getByRole('button', { name: 'Send again' }))
    expect(await screen.findByText('Elo 600 → 580 (−20)')).toBeInTheDocument()
    expect(botApi.finish).toHaveBeenCalledTimes(2)
    expect(saved()).toBeNull()
  })
})
