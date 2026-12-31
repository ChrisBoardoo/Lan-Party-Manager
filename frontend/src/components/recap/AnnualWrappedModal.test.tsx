import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { defaultWrappedYear } from './AnnualWrappedModal'
import NewYearBanner, { isNewYearWindow } from '../hub/NewYearBanner'
import { buildAnnualWrappedDiscordText } from '../../lib/annualWrappedCard'
import type { AnnualWrapped } from '../../types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts ? `${k}:${JSON.stringify(opts)}` : k,
    i18n: { language: 'fr' },
  }),
}))

const SAMPLE_WRAPPED: AnnualWrapped = {
  year: 2026,
  available_years: [2026],
  crew_name: 'Les Brocos',
  crew_tagline: null,
  show_signature: true,
  member_count: 8,
  lan_count: 2,
  total_lan_nights: 6,
  total_person_nights: 42,
  events: [],
  tournaments_count: 4,
  matches_completed: 28,
  photos_count: 64,
  videos_count: 5,
  chat_messages_count: 412,
  cards_pulled_count: 88,
  trophies_revealed_count: 7,
  top_winner: { user_id: 1, username: 'CrossWax', avatar_url: null, count: 2 },
  top_chatter: { user_id: 2, username: 'Byndou', avatar_url: null, count: 140 },
  top_photographer: { user_id: 3, username: 'HugeP', avatar_url: null, count: 25 },
  highlight_media: [],
  generated_at: '2026-12-31T12:00:00Z',
}

describe('Annual Wrapped & New Year helpers', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  it('picks previous year in Jan–Feb and current year otherwise', () => {
    expect(defaultWrappedYear(new Date(2026, 11, 31))).toBe(2026)
    expect(defaultWrappedYear(new Date(2027, 0, 1))).toBe(2026)
    expect(defaultWrappedYear(new Date(2027, 1, 15))).toBe(2026)
    expect(defaultWrappedYear(new Date(2027, 2, 1))).toBe(2027)
  })

  it('matches the Jan 1–3 New Year window strictly', () => {
    expect(isNewYearWindow(new Date(2026, 11, 31))).toBe(false)
    expect(isNewYearWindow(new Date(2027, 0, 1))).toBe(true)
    expect(isNewYearWindow(new Date(2027, 0, 3))).toBe(true)
    expect(isNewYearWindow(new Date(2027, 0, 4))).toBe(false)
  })

  it('formats a clean Discord summary in FR and EN', () => {
    const fr = buildAnnualWrappedDiscordText(SAMPLE_WRAPPED, 'fr')
    expect(fr).toContain('Les Brocos — Crew Wrapped 2026')
    expect(fr).toContain('**2** LAN (42 nuits-joueurs)')
    expect(fr).toContain('**CrossWax** (2)')

    const en = buildAnnualWrappedDiscordText(SAMPLE_WRAPPED, 'en')
    expect(en).toContain('Champion of the Year: **CrossWax** (2)')
    expect(en).toContain('**28** matches played')
  })

  it('shows NewYearBanner once on Jan 1 and triggers Crew Wrapped for previous year', () => {
    const onOpen = vi.fn()
    render(<NewYearBanner now={new Date(2027, 0, 1, 10, 0)} onOpenWrapped={onOpen} />)
    expect(screen.getByTestId('new-year-banner')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /newYear\.openWrapped/ }))
    expect(onOpen).toHaveBeenCalledWith(2026)
    expect(localStorage.getItem('lpm_new_year_seen_2027')).toBe('1')
  })
})
