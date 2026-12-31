import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Kiosk from './Kiosk'
import type { KioskSummary } from '../types'

const mockSummary: KioskSummary = {
  server_time: '2026-12-25T15:00:00Z',
  event: {
    id: 1,
    title: 'Spring LAN VII',
    location: 'The Barn',
    start_date: '2027-01-10',
    end_date: '2027-01-13',
    cover_image_url: null,
  },
  countdown: { label: 'Spring LAN VII', target: '2027-01-10T00:00:00Z' },
  matches: [],
  standings: [],
  arrivals: { expected: 8, online: 3, attendees: [] },
  up_next: [
    { game: 'Counter-Strike 2', locked_start: '2027-01-10T20:00:00', locked_end: '2027-01-10T22:00:00' },
    { game: 'Rocket League', locked_start: '2027-01-11T14:00:00', locked_end: '2027-01-11T16:00:00' },
  ],
  media: [],
  media_total: 0,
  media_reactions_total: 0,
  live_drop: true,
  announcements: [],
  gear: null,
  champion: null,
  wifi: null,
  join_url: 'https://lan.example.com',
  trophies: [],
  trophy_vote: null,
  servers: [],
  merch: [],
  floorplan: {
    room_width_m: 10,
    room_depth_m: 8,
    room_height_m: 2.8,
    seat_width_m: 0.9,
    tables: [
      {
        id: 't1',
        label: 'Alpha Row',
        x: 5,
        z: 4,
        length_m: 3.6,
        depth_m: 1.2,
        rotation_deg: 0,
        seats_front: 4,
        seats_back: 0,
      },
    ],
    markers: [],
    total_seats: 4,
    checked_in_count: 2,
    seats: [
      {
        seat_key: 't1:F1',
        seat_number: 1,
        user_id: 1,
        username: 'Nova',
        avatar_url: null,
        booked_at: '2026-12-25T12:00:00Z',
      },
    ],
  },
}

vi.mock('../lib/api', () => ({
  kioskApi: {
    getSummary: vi.fn().mockImplementation(() => Promise.resolve(mockSummary)),
  },
}))

vi.mock('../components/floorplan/Floorplan3DCanvas', () => ({
  default: ({ kioskMode, cinematicShot }: { kioskMode?: boolean; cinematicShot?: number }) => (
    <div data-testid="mock-floorplan-3d" data-kiosk={String(!!kioskMode)} data-shot={String(cinematicShot)}>
      Mock 3D Floorplan
    </div>
  ),
}))

describe('Kiosk 3D floorplan scene & keyboard/swipe navigation', () => {
  beforeEach(() => {
    window.location.hash = '#token=test-kiosk-token'
  })

  it('navigates slides with ArrowRight/ArrowLeft, pauses with Space, swipes on touch, and cycles 3D shots', async () => {
    render(
      <MemoryRouter initialEntries={['/kiosk']}>
        <Kiosk />
      </MemoryRouter>,
    )

    // Scene 0 = hero ('Spring LAN VII' countdown)
    expect(await screen.findByRole('heading', { name: 'Spring LAN VII' })).toBeInTheDocument()

    // ArrowRight -> Scene 1 = 3D floorplan (shot 1 on first transition from hero)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    const fp1 = await screen.findByTestId('mock-floorplan-3d', {}, { timeout: 5000 })
    expect(fp1).toHaveAttribute('data-kiosk', 'true')
    const shot1 = Number(fp1.getAttribute('data-shot'))

    // Space toggles pause badge
    fireEvent.keyDown(window, { key: ' ' })
    expect(screen.getByRole('button', { name: /Paused/i })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: ' ' })
    expect(screen.queryByRole('button', { name: /Paused/i })).not.toBeInTheDocument()

    // Swipe left -> Scene 2 = Scheduled (up_next) with multi-day badges D1 & D2
    const shell = fp1.closest('.fixed') as HTMLElement
    fireEvent.touchStart(shell, { touches: [{ clientX: 300, clientY: 200 }] })
    fireEvent.touchEnd(shell, { changedTouches: [{ clientX: 120, clientY: 205 }] })
    await waitFor(() => expect(screen.queryByTestId('mock-floorplan-3d')).not.toBeInTheDocument())
    expect(await screen.findByText('Counter-Strike 2', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('D1')).toBeInTheDocument()
    expect(screen.getByText('D2')).toBeInTheDocument()

    // Swipe right -> back to Scene 1 = 3D floorplan with a DIFFERENT cinematic shot!
    fireEvent.touchStart(shell, { touches: [{ clientX: 100, clientY: 200 }] })
    fireEvent.touchEnd(shell, { changedTouches: [{ clientX: 280, clientY: 204 }] })
    const fp2 = await screen.findByTestId('mock-floorplan-3d', {}, { timeout: 5000 })
    expect(Number(fp2.getAttribute('data-shot'))).toBe((shot1 + 1) % 5)

    // ArrowLeft -> back to hero
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(await screen.findByRole('heading', { name: 'Spring LAN VII' })).toBeInTheDocument()
  }, 15_000)
})
