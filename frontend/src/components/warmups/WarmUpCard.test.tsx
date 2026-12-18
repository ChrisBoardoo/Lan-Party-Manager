import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '../../i18n'
import { ToastProvider } from '../../contexts/ToastContext'
import { ConfirmProvider } from '../../contexts/ConfirmContext'
import { warmupsApi } from '../../lib/api'
import type { WarmUpSession } from '../../types'
import WarmUpCard from './WarmUpCard'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 2, username: 'Bob', role: 'user' } }),
}))

vi.mock('../../lib/api', () => ({
  warmupsApi: {
    rsvp: vi.fn(),
    cancel: vi.fn(),
  },
}))

const baseSession: WarmUpSession = {
  id: 7,
  created_by: 1,
  creator_username: 'CrossWax',
  creator_avatar_url: null,
  event_id: 10,
  chat_message_id: 99,
  game_name: 'Counter-Strike 2',
  note: 'Premier 5v5 chill',
  starts_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  expires_at: new Date(Date.now() + 270 * 60_000).toISOString(),
  max_players: 5,
  status: 'open',
  in_count: 2,
  late_count: 1,
  my_status: null,
  rsvps: [
    { user_id: 1, username: 'CrossWax', avatar_url: null, status: 'in' },
    { user_id: 3, username: 'Mizu', avatar_url: null, status: 'in' },
    { user_id: 4, username: 'Rekt', avatar_url: null, status: 'late' },
  ],
}

describe('WarmUpCard', () => {
  it('renders game info, capacity, attendees and triggers 1-tap RSVP', async () => {
    const updated: WarmUpSession = { ...baseSession, in_count: 3, my_status: 'in' }
    vi.mocked(warmupsApi.rsvp).mockResolvedValueOnce(updated)
    const onUpdate = vi.fn()

    render(
      <ToastProvider>
        <ConfirmProvider>
          <WarmUpCard session={baseSession} onUpdate={onUpdate} />
        </ConfirmProvider>
      </ToastProvider>,
    )

    expect(screen.getByText('Counter-Strike 2')).toBeTruthy()
    expect(screen.getByText('2/5')).toBeTruthy()
    expect(screen.getByText('CrossWax')).toBeTruthy()
    expect(screen.getByText('Rekt')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /in/i }))
    await waitFor(() => {
      expect(warmupsApi.rsvp).toHaveBeenCalledWith(7, 'in')
      expect(onUpdate).toHaveBeenCalledWith(updated)
    })
  })

  it('disables joining when capacity is reached and viewer is not in', () => {
    const fullSession: WarmUpSession = { ...baseSession, max_players: 2, in_count: 2, my_status: null }
    render(
      <ToastProvider>
        <ConfirmProvider>
          <WarmUpCard session={fullSession} />
        </ConfirmProvider>
      </ToastProvider>,
    )

    const fullBtn = screen.getByRole('button', { name: /full|complet/i }) as HTMLButtonElement
    expect(fullBtn.disabled).toBe(true)
  })
})
