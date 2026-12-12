import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '../i18n'
import Navbar from './Navbar'

const authState = vi.hoisted(() => ({
  user: { id: 1, username: 'CrossWax', role: 'admin', avatar_url: null } as {
    id: number; username: string; role: string; avatar_url: string | null
  } | null,
  logout: vi.fn(),
}))

const configState = vi.hoisted(() => ({
  treasuryEnabled: true,
  prizesEnabled: true,
  planningEnabled: true,
  streamsEnabled: true,
  gamesEnabled: true,
  lolStatsEnabled: false,
  gametimeEnabled: false,
  trackingEnabled: false,
  minigamesEnabled: true,
  cardsEnabled: true,
  merchEnabled: true,
  merchHasItems: true,
  cravingChatEnabled: true,
}))

const unreadState = vi.hoisted(() => ({ count: 3 }))

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => authState }))
vi.mock('../contexts/AppConfigContext', () => ({ useAppConfig: () => configState }))
vi.mock('../hooks/useChatUnread', () => ({ useChatUnread: () => unreadState.count }))
vi.mock('../lib/api', () => ({
  settingsApi: { getDiscordInvite: vi.fn(() => Promise.resolve({ discord_invite_url: null })) },
}))

function renderNavbar(initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Navbar />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authState.user = { id: 1, username: 'CrossWax', role: 'admin', avatar_url: null }
  authState.logout.mockReset()
  unreadState.count = 3
})

describe('Navbar', () => {
  it('renders the 5 primary links, the Menu trigger, and the discrete admin Settings shortcut', () => {
    renderNavbar('/')
    expect(screen.getByRole('link', { name: /hub|accueil/i })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: /chat/i })).toHaveAttribute('href', '/craving-chat')
    expect(screen.getByRole('link', { name: /^lan party$/i })).toHaveAttribute('href', '/events')
    expect(screen.getByRole('link', { name: /arena|arène/i })).toHaveAttribute('href', '/tournaments')
    expect(screen.getByRole('link', { name: /media|médias/i })).toHaveAttribute('href', '/media')
    expect(screen.getByRole('link', { name: /settings|réglages/i })).toHaveAttribute('href', '/settings')
    expect(screen.getByRole('button', { name: /all features|toutes les fonctionnalités/i })).toBeInTheDocument()
  })

  it('opens the panoramic All Features panel with categorized links and closes on Escape', () => {
    renderNavbar('/')
    fireEvent.click(screen.getByRole('button', { name: /all features|toutes les fonctionnalités/i }))

    const panel = screen.getByRole('dialog')
    expect(panel).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /planning|planification/i })).toHaveAttribute('href', '/planning')
    expect(screen.getByRole('link', { name: /treasury|trésorerie/i })).toHaveAttribute('href', '/finances')
    expect(screen.getByRole('link', { name: /collection/i })).toHaveAttribute('href', '/collection')
    expect(screen.getByRole('link', { name: /merch/i })).toHaveAttribute('href', '/merch')
    expect(screen.getByRole('link', { name: /audit/i })).toHaveAttribute('href', '/audit')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('hides the direct Settings icon and Admin section for regular members', () => {
    authState.user = { id: 2, username: 'Player1', role: 'user', avatar_url: null }
    renderNavbar('/')
    expect(screen.queryByRole('link', { name: /settings|réglages/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /all features|toutes les fonctionnalités/i }))
    expect(screen.queryByRole('link', { name: /audit/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /collection/i })).toBeInTheDocument()
  })
})
