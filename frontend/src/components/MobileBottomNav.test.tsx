import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '../i18n'
import MobileBottomNav from './MobileBottomNav'

const authState = vi.hoisted(() => ({
  user: { id: 1, username: 'CrossWax', role: 'admin', avatar_url: null } as {
    id: number; username: string; role: string; avatar_url: string | null
  } | null,
  logout: vi.fn(),
}))

const configState = vi.hoisted(() => ({
  treasuryEnabled: true,
  prizesEnabled: false,
  planningEnabled: true,
  streamsEnabled: false,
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

const unreadState = vi.hoisted(() => ({ count: 4 }))

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => authState }))
vi.mock('../contexts/AppConfigContext', () => ({ useAppConfig: () => configState }))
vi.mock('../hooks/useChatUnread', () => ({ useChatUnread: () => unreadState.count }))
vi.mock('../lib/api', () => ({
  settingsApi: { getDiscordInvite: vi.fn(() => Promise.resolve({ discord_invite_url: null })) },
}))

function renderNav(initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <MobileBottomNav />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authState.user = { id: 1, username: 'CrossWax', role: 'admin', avatar_url: null }
  authState.logout.mockReset()
  unreadState.count = 4
  document.body.style.overflow = ''
})

describe('MobileBottomNav', () => {
  it('shows the unread chat badge on the pinned Chat tab even when the drawer is closed', () => {
    renderNav('/')
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('caps the unread badge at 99+', () => {
    unreadState.count = 142
    renderNav('/')
    expect(screen.getByText('99+')).toBeInTheDocument()
  })

  it('opens the categorized More drawer with Collection and Admin links and closes on Escape', () => {
    renderNav('/')
    fireEvent.click(screen.getByRole('button', { name: /open menu|ouvrir le menu/i }))

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(document.body.style.overflow).toBe('hidden')
    expect(screen.getByRole('link', { name: /collection/i })).toHaveAttribute('href', '/collection')
    expect(screen.getByRole('link', { name: /settings|réglages/i })).toHaveAttribute('href', '/settings')
    expect(screen.getByRole('link', { name: /merch/i })).toHaveAttribute('href', '/merch')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe('')
  })

  it('hides the Admin section for non-admin members', () => {
    authState.user = { id: 2, username: 'Player1', role: 'user', avatar_url: null }
    renderNav('/')
    fireEvent.click(screen.getByRole('button', { name: /open menu|ouvrir le menu/i }))
    expect(screen.queryByRole('link', { name: /settings|réglages/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /collection/i })).toBeInTheDocument()
  })
})
