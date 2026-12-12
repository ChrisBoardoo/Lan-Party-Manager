import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import LanWrappedModal from './LanWrappedModal'
import { ToastProvider } from '../../contexts/ToastContext'
import type { Recap } from '../../types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}))

const sampleRecap: Recap = {
  event: {
    id: 1,
    title: 'Autumn LAN VI',
    start_date: '2026-10-14',
    end_date: '2026-10-18',
    cover_image_url: null,
    nights: 4,
  },
  attendance: {
    attendee_count: 8,
    total_person_nights: 28,
    longest_stay: 4,
    first_arrival: '2026-10-14',
    last_departure: '2026-10-18',
  },
  mvp: {
    user_id: 1,
    username: 'Nova',
    avatar_url: null,
    wins: 6,
  },
  tournaments: [
    {
      tournament_id: 10,
      game_name: 'Counter-Strike 2',
      bracket_type: 'single_elimination',
      match_count: 3,
      champion: { team_name: 'TILT', color: '#FF3D00', members: ['Nova', 'Mizu'] },
    },
  ],
  trophies: [],
  badges: [],
  media: { total: 12, photo_count: 10, video_count: 2, top: [] },
  money: { total_expenses: 540, per_person_avg: 67.5, currency: '€', settled_lines: 6, total_lines: 8 },
  generated_at: '2026-10-18T18:00:00Z',
  shared: false,
}

describe('LanWrappedModal', () => {
  it('navigates slides via buttons and keyboard and closes on Escape', () => {
    const onClose = vi.fn()
    render(
      <ToastProvider>
        <LanWrappedModal recap={sampleRecap} onClose={onClose} />
      </ToastProvider>,
    )

    // Intro slide shows event title
    expect(screen.getByText('Autumn LAN VI')).toBeInTheDocument()

    // Advance to numbers slide
    fireEvent.click(screen.getByText('wrapped.next'))
    expect(screen.getByText('wrapped.numbersTitle')).toBeInTheDocument()

    // Advance to MVP slide via ArrowRight
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('Nova')).toBeInTheDocument()

    // Advance to Champions slide
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('TILT')).toBeInTheDocument()

    // Advance to Finale slide with PNG download
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('wrapped.downloadPng')).toBeInTheDocument()

    // Escape closes the slideshow
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders a <video> player when the crowd favorite media is a video', () => {
    const videoRecap: Recap = {
      ...sampleRecap,
      media: {
        total: 1,
        photo_count: 0,
        video_count: 1,
        top: [
          {
            id: 99,
            filename: 'clip.mp4',
            original_name: 'clutch.mp4',
            file_type: 'video',
            mime_type: 'video/mp4',
            file_size: 1024,
            url: '/uploads/clip.mp4',
            thumbnail_url: '/uploads/clip_thumb.jpg',
            caption: '1v4 clutch',
            uploaded_by: 1,
            uploader: {
              id: 1,
              username: 'Nova',
              email: 'nova@demo.local',
              role: 'admin',
              avatar_url: null,
              clothing_size: null,
              is_meal_prep_volunteer: false,
              is_tournament_organizer: true,
              profile_complete: true,
              is_active: true,
              created_at: '2026-01-01T00:00:00Z',
            },
            event_id: 1,
            created_at: '2026-10-16T22:00:00Z',
            reactions: [{ emoji: '🔥', count: 8, mine: false, users: ['Nova'] }],
            reaction_total: 8,
          },
        ],
      },
    }
    const { container } = render(
      <ToastProvider>
        <LanWrappedModal recap={videoRecap} onClose={() => {}} />
      </ToastProvider>,
    )
    // Jump straight to the photo/video slide (index 4: intro, numbers, mvp, champions, photo)
    const tabs = screen.getAllByRole('tab')
    fireEvent.click(tabs[4])
    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video?.getAttribute('src')).toBe('/uploads/clip.mp4')
    expect(video?.getAttribute('poster')).toBe('/uploads/clip_thumb.jpg')
  })
})
