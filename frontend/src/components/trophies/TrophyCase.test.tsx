import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../i18n'
import TrophyCase, { TrophyCountLine, TrophyEncouragement } from './TrophyCase'
import type { UserTrophy } from '../../types'

// The showcase on a member's page: LAN by LAN, newest first (the order the API
// sends), the trophies won more than once on top, a line under the name that
// leads down to it, and a word of encouragement on one's own empty showcase.

function won(edition: number, trophyId: number, name: string, eventId: number, lan: string, start: string): UserTrophy {
  return {
    edition_id: edition,
    trophy: { id: trophyId, name, emoji: '🏆', image_url: null, description: null },
    event_id: eventId,
    event_title: lan,
    event_start_date: start,
    citation: null,
    revealed_at: `${start}T22:00:00`,
  }
}

const trophies: UserTrophy[] = [
  { ...won(5, 10, 'Golden Mouse', 3, 'LAN October', '2026-10-14'), citation: 'GG' },
  won(4, 11, 'Fair Play', 3, 'LAN October', '2026-10-14'),
  won(2, 10, 'Golden Mouse', 2, 'LAN March', '2026-03-10'),
  won(1, 12, 'First Asleep', 1, 'LAN 2025', '2025-10-20'),
]

const show = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('TrophyCase', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('groups the trophies by LAN, newest first, with the repeated ones on top', () => {
    show(<TrophyCase trophies={trophies} />)
    const lans = screen.getAllByRole('listitem')
    expect(lans.map((li) => within(li).getByRole('link').textContent)).toEqual(['LAN October', 'LAN March', 'LAN 2025'])
    expect(within(lans[0]).getByText('Golden Mouse')).toBeInTheDocument()
    expect(within(lans[0]).getByText('Fair Play')).toBeInTheDocument()
    expect(within(lans[0]).getByText('« GG »')).toBeInTheDocument()
    expect(within(lans[1]).queryByText('Fair Play')).toBeNull()
    expect(screen.getByText('×2')).toBeInTheDocument()  // Golden Mouse, twice; nothing else repeats
    expect(screen.getAllByText(/^×/)).toHaveLength(1)
  })

  it('counts the trophies under the name, shows the last three and scrolls to the showcase', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    show(<><TrophyCountLine trophies={trophies} /><TrophyCase trophies={trophies} /></>)
    const line = screen.getByRole('button', { name: /4 trophies/ })
    expect(within(line).getAllByText('🏆')).toHaveLength(3)
    fireEvent.click(line)
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it('says nothing under the name of a member without trophies', () => {
    const { container } = show(<TrophyCountLine trophies={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('draws one line of encouragement from the list', () => {
    const lines = i18n.t('trophies.encouragements', { returnObjects: true }) as string[]
    expect(lines.length).toBeGreaterThan(1)
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const first = show(<TrophyEncouragement />)
    expect(screen.getByText(lines[0])).toBeInTheDocument()
    first.unmount()
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    show(<TrophyEncouragement />)
    expect(screen.getByText(lines[lines.length - 1])).toBeInTheDocument()
  })
})
