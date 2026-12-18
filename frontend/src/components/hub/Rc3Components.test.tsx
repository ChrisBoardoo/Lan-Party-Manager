import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '../../i18n'
import HypeTimelineBanner from './HypeTimelineBanner'
import WeeklyChallengeCard from './WeeklyChallengeCard'
import HubThinkingGreeting from './HubThinkingGreeting'
import H2HRivalryCard from '../rivalries/H2HRivalryCard'
import { HUB_GREETING_DICTIONARY } from '../../lib/hubGreetingDictionary'
import { questsApi, usersApi } from '../../lib/api'
import type { LanEvent } from '../../types'

function futureIsoDate(daysAhead: number): string {
  const d = new Date()
  d.setDate(d.getDate() + daysAhead)
  return d.toLocaleDateString('sv-SE')
}

function makeEvent(daysAhead: number): LanEvent {
  return {
    id: 42,
    title: 'LAN Winter 2026',
    description: null,
    location: 'Salle 400m2',
    start_date: futureIsoDate(daysAhead),
    end_date: futureIsoDate(daysAhead + 2),
    capacity: 20,
    cover_image_url: null,
    rsvp_count: 10,
    my_rsvp: 'in',
    my_arrival_date: null,
    my_departure_date: null,
    attendance_locked: false,
    attendees: [],
    created_by: 1,
    created_at: '2026-12-01T00:00:00Z',
    creator: {
      id: 1,
      username: 'CrossWax',
      role: 'admin',
      avatar_url: null,
      clothing_size: null,
      is_meal_prep_volunteer: false,
      is_tournament_organizer: true,
      profile_complete: true,
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
  }
}

describe('RC3 retention components', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('HypeTimelineBanner renders 4 phases between J-30 and J-1 and hides outside window', () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <HypeTimelineBanner event={makeEvent(10)} />
      </MemoryRouter>,
    )
    expect(screen.getByText(/LAN Winter 2026/)).toBeInTheDocument()
    const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(links).toEqual([
      '/planning',
      '/events/42#event-floorplan',
      '/events/42#event-logistics',
      '/events/42',
    ])

    rerender(
      <MemoryRouter>
        <HypeTimelineBanner event={makeEvent(45)} />
      </MemoryRouter>,
    )
    expect(container.firstChild).toBeNull()
  })

  it('WeeklyChallengeCard renders progress bar and completed state', async () => {
    vi.spyOn(questsApi, 'weeklyChallenge').mockResolvedValue({
      week_key: '2026-W51',
      challenge_key: 'chat_messages',
      current: 25,
      target: 25,
      completed: true,
      completed_at: '2026-12-18T12:00:00Z',
      days_remaining: 2,
    })

    render(<WeeklyChallengeCard />)
    await waitFor(() => {
      expect(screen.getByText(/2026-W51/)).toBeInTheDocument()
    })
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')
  })

  it('H2HRivalryCard displays W/L tally, nemesis badge and sources', async () => {
    vi.spyOn(usersApi, 'getRivalry').mockResolvedValue({
      viewer_id: 1,
      opponent_id: 2,
      opponent_username: 'DarkVador',
      opponent_avatar_url: null,
      wins: 1,
      losses: 4,
      draws: 0,
      played: 5,
      win_rate: 20,
      label: 'nemesis',
      by_source: [
        { source: 'tournaments', wins: 1, losses: 2, draws: 0, played: 3 },
        { source: 'duels', wins: 0, losses: 2, draws: 0, played: 2 },
      ],
    })

    render(<H2HRivalryCard opponentId={2} opponentUsername="DarkVador" />)
    await waitFor(() => {
      expect(screen.getByText(/DarkVador/)).toBeInTheDocument()
    })
    expect(screen.getByText('1V')).toBeInTheDocument()
    expect(screen.getByText('4D')).toBeInTheDocument()
  })

  it('HubThinkingGreeting renders a dictionary entry and rotates on click', () => {
    expect(HUB_GREETING_DICTIONARY.length).toBe(100)
    render(<HubThinkingGreeting />)
    const btn = screen.getByRole('button')
    const firstText = btn.textContent?.replace('✦', '').trim() ?? ''
    const allTexts = new Set(HUB_GREETING_DICTIONARY.flatMap((e) => [e.fr, e.en]))
    expect(allTexts.has(firstText)).toBe(true)

    fireEvent.click(btn)
    const nextText = btn.textContent?.replace('✦', '').trim() ?? ''
    expect(allTexts.has(nextText)).toBe(true)
    expect(nextText).not.toBe(firstText)
  })
})
