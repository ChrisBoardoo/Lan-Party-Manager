import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import GameFinderTab from './GameFinderTab'
import type { GameLibraryEntry, GameSessionNear } from '../types'

const api = vi.hoisted(() => ({
  matches: vi.fn(),
  getAll: vi.fn(),
  session: vi.fn(),
  events: vi.fn(),
}))
vi.mock('../lib/api', () => ({
  gamesApi: { matches: api.matches, session: api.session },
  usersApi: { getAll: api.getAll },
  eventsApi: { getAll: api.events },
}))
// One object for every render, as the real context gives: the tab selects me
// in an effect on `user`, which a new object each time would rerun for ever.
const auth = vi.hoisted(() => ({ user: { id: 1, username: 'crosswax' } }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }))

function game(id: number, name: string): GameLibraryEntry {
  return { game_id: id, name, genre: null, max_players: 4, is_custom: false, is_favorite: false }
}
const ROSTER = [
  { id: 1, username: 'crosswax', avatar_url: null },
  { id: 2, username: 'alice', avatar_url: null },
  { id: 3, username: 'bob', avatar_url: null },
]
// Far enough ahead to stay "the next LAN" whenever the test runs.
const NEXT_LAN = {
  id: 7,
  title: 'LAN de mars',
  start_date: '2099-03-10',
  end_date: '2099-03-14',
  attendees: [2, 3].map((user_id) => ({ user_id, username: `u${user_id}`, avatar_url: null, arrival_date: null, departure_date: null })),
}

const mount = () => render(<ToastProvider><GameFinderTab /></ToastProvider>)
const find = async () => fireEvent.click(await screen.findByRole('button', { name: i18n.t('games.buildButton') }))

// Games › What do we play? (2026-11-27): the page's rules (a failed load says
// so, a failed search is a toast), the draw at the top (rc5), the games one
// player lacks and the LAN's players in one tap.
describe('GameFinderTab', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })
  beforeEach(() => {
    api.matches.mockReset().mockResolvedValue([])
    api.getAll.mockReset().mockResolvedValue(ROSTER)
    api.events.mockReset().mockResolvedValue([])
    api.session.mockReset()
  })

  it('says a failed load and retries it, instead of showing empty lists', async () => {
    api.getAll.mockRejectedValueOnce(new Error('offline'))
    mount()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }))
    expect(await screen.findByText(i18n.t('games.sessionBuilderTitle'))).toBeInTheDocument()
    expect(api.getAll).toHaveBeenCalledTimes(2)
  })

  it('shows the draw at the top from the start, then draws among what the search finds', async () => {
    api.session.mockResolvedValue({ games: [game(1, 'Valorant'), game(2, 'Rocket League')], near: [] })
    mount()
    const draw = await screen.findByTestId('game-draw')
    expect(screen.getByText(i18n.t('games.draw.idleHint'))).toBeInTheDocument()
    expect(draw.compareDocumentPosition(screen.getByTestId('session-builder')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await find()
    expect(await screen.findByText('2 games in play')).toBeInTheDocument()
    expect(api.session).toHaveBeenCalledWith([1], undefined)
  })

  it('says a single game is not enough for a draw', async () => {
    api.session.mockResolvedValue({ games: [game(1, 'Valorant')], near: [] })
    mount()
    await find()
    expect(await screen.findByText('Valorant')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('games.draw.notEnough'))).toBeInTheDocument()
  })

  it('lists the games one player lacks, with who', async () => {
    const lethal: GameSessionNear = { ...game(3, 'Lethal Company'), missing: [{ user_id: 3, username: 'bob' }] }
    api.session.mockResolvedValue({ games: [], near: [lethal] })
    mount()
    await find()
    expect(await screen.findByText(i18n.t('games.sessionEmptyNear'))).toBeInTheDocument()
    const nearList = screen.getByTestId('session-near')
    expect(nearList.textContent).toContain('Lethal Company')
    expect(nearList.textContent).toContain('missing: bob')
  })

  it("ticks the next LAN's players in one tap, and searches for them", async () => {
    api.events.mockResolvedValue([NEXT_LAN])
    api.session.mockResolvedValue({ games: [], near: [] })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Signed up for LAN de mars (2)' }))
    const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) })
    expect(box('alice')).toBeChecked()
    expect(box('bob')).toBeChecked()
    expect(box('crosswax')).not.toBeChecked()

    await find()
    await waitFor(() => expect(api.session).toHaveBeenCalledWith([2, 3], undefined))
  })

  it('has no LAN shortcut without a LAN to come', async () => {
    mount()
    await screen.findByTestId('session-builder')
    expect(screen.queryByRole('button', { name: /Signed up for|Everyone at the LAN/ })).toBeNull()
  })

  it('turns a failed search into a toast', async () => {
    api.session.mockRejectedValue(new Error('boom'))
    mount()
    await find()
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: i18n.t('games.buildButton') })).toBeEnabled()
  })
})
