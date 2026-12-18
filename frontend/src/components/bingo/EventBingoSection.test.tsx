import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EventBingoSection from './EventBingoSection'
import type { EventBingoGrid } from '../../types'

const mockGetEvent = vi.fn()
const mockGenerate = vi.fn()
const mockPush = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'fr' } }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'CrossWax', role: 'admin' } }),
}))

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ push: (...args: unknown[]) => mockPush(...args) }),
}))

vi.mock('../../lib/api', () => ({
  bingoApi: {
    getEvent: (id: number) => mockGetEvent(id),
    generate: (id: number, data: unknown) => mockGenerate(id, data),
  },
}))

const SAMPLE_GRID: EventBingoGrid = {
  event_id: 5,
  grid_size: 3,
  cells: Array.from({ length: 9 }, (_, i) => ({
    id: i + 10,
    event_id: 5,
    grid_size: 3,
    position: i,
    label: `Challenge ${i + 1}`,
    status: i < 3 ? 'validated' : 'open',
    claimed_by: i < 3 ? 2 : null,
    claimed_by_username: i < 3 ? 'Alice' : null,
    claimed_by_avatar: null,
    claimed_note: null,
    claimed_at: null,
    media_id: null,
    media_url: null,
    thumbnail_url: null,
    validated_at: null,
    votes_count: 0,
    votes_required: 2,
    viewer_voted: false,
  })),
  completed_lines: [[0, 1, 2]],
  full_bingo: false,
  stats: { validated: 3, pending: 0, open: 6, total: 9 },
}

describe('EventBingoSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetEvent.mockResolvedValue(SAMPLE_GRID)
    mockGenerate.mockResolvedValue(SAMPLE_GRID)
  })

  it('renders grid squares and lets admin regenerate grid', async () => {
    const user = userEvent.setup()
    render(<EventBingoSection eventId={5} isAdmin />)

    await waitFor(() => expect(screen.getByText('Challenge 1')).toBeInTheDocument())
    expect(screen.getByText('Challenge 9')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /bingo\.regenerate/i }))
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledWith(5, { grid_size: 3, lang: 'fr' }))
  })
})
