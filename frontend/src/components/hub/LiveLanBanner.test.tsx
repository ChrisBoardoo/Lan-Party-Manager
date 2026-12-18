import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LiveLanBanner from './LiveLanBanner'
import type { EventLiveSummary } from '../../types'

const mockGetLive = vi.fn()
const mockSetStatus = vi.fn()
const mockRefreshUser = vi.fn(async () => {})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, opts?: Record<string, unknown>) => (opts ? `${k}:${JSON.stringify(opts)}` : k), i18n: { language: 'fr' } }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'CrossWax', live_status: null }, refreshUser: mockRefreshUser }),
}))

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ push: vi.fn() }),
}))

vi.mock('../../lib/api', () => ({
  eventsApi: { getLive: (id: number) => mockGetLive(id) },
  presenceApi: { setStatus: (st: string | null) => mockSetStatus(st) },
}))

const SAMPLE_LIVE: EventLiveSummary = {
  event_id: 7,
  event_title: 'CestLaLAN #3',
  is_live: true,
  server_time: '2026-12-16T15:00:00',
  now_slots: [{ id: 1, game: 'CS2 5v5', start: '2026-12-16T14:00:00Z', end: '2026-12-16T16:00:00Z', color: null }],
  next_slots: [],
  active_tournaments: [{ id: 12, game_name: 'Rocket League', bracket_type: 'single_elimination', status: 'final', pending_matches: 1 }],
  upcoming_meals: [{ id: 3, slot: 'dinner', title: 'Tartiflette', chef_username: 'Bob' }],
  my_seat_number: 4,
  crew_statuses: [{ user_id: 2, username: 'Bob', avatar_url: null, live_status: 'available', live_status_note: null }],
}

describe('LiveLanBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetLive.mockResolvedValue(SAMPLE_LIVE)
    mockSetStatus.mockResolvedValue({ live_status: 'available', live_status_note: null, live_status_until: null })
  })

  it('renders live NOW/NEXT blocks, seat shortcut and sends 1-tap status', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <LiveLanBanner eventId={7} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('CestLaLAN #3')).toBeInTheDocument())
    expect(screen.getByText('CS2 5v5')).toBeInTheDocument()
    expect(screen.getByText('Rocket League')).toBeInTheDocument()
    expect(screen.getByText('Tartiflette')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /presence\.status\.available/ }))
    await waitFor(() => expect(mockSetStatus).toHaveBeenCalledWith('available'))
    expect(mockRefreshUser).toHaveBeenCalled()
  })
})
