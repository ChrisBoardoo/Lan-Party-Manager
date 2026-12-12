import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import i18n from '../../i18n'
import { ToastProvider } from '../../contexts/ToastContext'
import EventTrophiesSection from './EventTrophiesSection'
import { trophiesApi } from '../../lib/api'
import type { LanEvent, TrophyEdition, TrophyStatus } from '../../types'

// A revealed trophy stays won: the server refuses to remove it, so its card
// offers "Undo the reveal" and no "Remove". A draft can still be removed.

vi.mock('../../lib/api', () => ({
  trophiesApi: { editions: vi.fn(), list: vi.fn(), deleteEdition: vi.fn(), updateEdition: vi.fn() },
}))

const event = { id: 7, title: 'LAN', attendees: [] } as unknown as LanEvent

function edition(id: number, name: string, status: TrophyStatus): TrophyEdition {
  return {
    id,
    event_id: 7,
    trophy: { id, name, emoji: '🏆', image_url: null, description: null },
    mode: 'direct',
    status,
    revealed_at: status === 'revealed' ? '2026-10-17T22:00:00' : null,
    winners: status === 'revealed'
      ? [{ user_id: 2, username: 'bob', avatar_url: null, citation: null, vote_count: null }]
      : [],
    voters_count: 0,
    eligible_count: 0,
    my_vote: null,
    tally: null,
  }
}

// The edition card: the bordered block around the trophy's name.
const card = async (name: string) => (await screen.findByText(name)).closest('div.border.p-4') as HTMLElement

describe('EventTrophiesSection', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(trophiesApi.list).mockResolvedValue([])
    vi.mocked(trophiesApi.editions).mockResolvedValue([
      edition(1, 'Golden Mouse', 'revealed'),
      edition(2, 'Still a draft', 'draft'),
    ])
  })

  it('offers no "Remove" on a revealed trophy, only undoing its reveal', async () => {
    render(<ToastProvider><EventTrophiesSection event={event} isAdmin currentUserId={1} /></ToastProvider>)

    const revealed = await card('Golden Mouse')
    expect(within(revealed).queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(within(revealed).getByRole('button', { name: 'Undo the reveal' })).toBeInTheDocument()

    const draft = await card('Still a draft')
    expect(within(draft).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })
})
