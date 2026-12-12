import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import i18n from '../../i18n'
import { ToastProvider } from '../../contexts/ToastContext'
import { serversApi } from '../../lib/api'
import type { GameServer } from '../../types'
import ServersCard from './ServersCard'

// The game servers on a LAN's page: nothing while the panel is off or empty;
// otherwise what to type in the game, the password hidden until asked for, and
// a Steam "Join" link only where the admin offered one.

const config = { serversEnabled: true }
vi.mock('../../contexts/AppConfigContext', () => ({ useAppConfig: () => config }))
vi.mock('../../lib/api', () => ({ serversApi: { forEvent: vi.fn() } }))

const forEvent = vi.mocked(serversApi.forEvent)

function server(over: Partial<GameServer>): GameServer {
  return {
    id: 1,
    game_id: 10,
    game_name: 'Counter-Strike 2',
    name: null,
    address: '192.168.1.20',
    port: 27015,
    password: null,
    steam_join: false,
    event_id: null,
    event_title: null,
    ...over,
  }
}

const show = () =>
  render(
    <ToastProvider>
      <ServersCard eventId={7} />
    </ToastProvider>,
  )

describe('ServersCard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    config.serversEnabled = true
    forEvent.mockReset()
  })

  it('shows nothing and asks nothing while the panel is off', () => {
    config.serversEnabled = false
    show()
    expect(screen.queryByText('Game servers')).toBeNull()
    expect(forEvent).not.toHaveBeenCalled()
  })

  it('shows nothing while the LAN has no server', async () => {
    forEvent.mockResolvedValue([])
    show()
    await waitFor(() => expect(forEvent).toHaveBeenCalledWith(7))
    expect(screen.queryByText('Game servers')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("lists the servers, hides the password until asked, links to Steam where offered", async () => {
    forEvent.mockResolvedValue([
      server({ id: 1, name: 'Compé', password: 'gg-wp', steam_join: true }),
      server({ id: 2, game_name: 'Team Fortress 2', address: 'fe80::1', port: 27016 }),
    ])
    show()
    expect(await screen.findByText('Game servers')).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)

    const cs2 = rows[0]
    expect(within(cs2).getByText('192.168.1.20:27015')).toBeInTheDocument()
    expect(within(cs2).getByText(/Compé/)).toBeInTheDocument()
    expect(within(cs2).queryByText('gg-wp')).toBeNull()
    fireEvent.click(within(cs2).getByRole('button', { name: 'Show the password' }))
    expect(within(cs2).getByText('gg-wp')).toBeInTheDocument()
    expect(within(cs2).getByRole('link', { name: /Join/ })).toHaveAttribute(
      'href',
      'steam://connect/192.168.1.20:27015/gg-wp',
    )

    const tf2 = rows[1]
    expect(within(tf2).getByText('[fe80::1]:27016')).toBeInTheDocument()
    expect(within(tf2).queryByRole('link')).toBeNull() // no Steam join offered
    expect(within(tf2).queryByText('Password')).toBeNull()
  })

  it('says so when the list fails to load', async () => {
    forEvent.mockRejectedValue(new Error('boom'))
    show()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
