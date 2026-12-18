import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import HubMediaSlideshow from './HubMediaSlideshow'
import { isRecentAchievement, ACHIEVEMENT_NEW_DAYS } from '../achievements/AchievementsShowcase'
import type { AchievementItem, MediaItem } from '../../types'

const makeMedia = (id: number, fileType: 'image' | 'video' = 'image'): MediaItem => ({
  id,
  filename: `f${id}.jpg`,
  original_name: `photo-${id}.jpg`,
  file_type: fileType,
  mime_type: fileType === 'image' ? 'image/jpeg' : 'video/mp4',
  file_size: 1024,
  url: `/uploads/media/f${id}.jpg`,
  thumbnail_url: `/uploads/media/thumbs/f${id}.jpg`,
  caption: `Caption ${id}`,
  event_id: 1,
  uploaded_by: 1,
  created_at: new Date().toISOString(),
  uploader: {
    id: 1,
    username: 'CrossWax',
    role: 'admin',
    avatar_url: null,
    clothing_size: null,
    is_meal_prep_volunteer: false,
    is_tournament_organizer: false,
    profile_complete: true,
    is_active: true,
    created_at: new Date().toISOString(),
  },
  reactions: [],
  reaction_total: 0,
})

describe('HubMediaSlideshow', () => {
  it('renders nothing when there are only videos', () => {
    const { container } = render(
      <HubMediaSlideshow items={[makeMedia(1, 'video')]} onOpenViewer={vi.fn()} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('cycles photos and opens viewer at the matching original index', () => {
    const onOpen = vi.fn()
    const items = [makeMedia(1, 'video'), makeMedia(2, 'image'), makeMedia(3, 'image')]
    render(<HubMediaSlideshow items={items} onOpenViewer={onOpen} />)

    expect(screen.getByText('Caption 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next|suivant/i }))
    expect(screen.getByText('Caption 3')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /full screen|plein écran/i }))
    expect(onOpen).toHaveBeenCalledWith(2)
  })
})

describe('isRecentAchievement (10-day NEW badge)', () => {
  const base: AchievementItem = {
    code: 'welcome_aboard',
    category: 'onboarding',
    xp: 20,
    repeatable: false,
    max_tier: 1,
    secret: false,
    requires_feature: null,
    unlocked: true,
    tier: 1,
    times_earned: 1,
    xp_awarded: 20,
    progress: 1,
    target: 1,
    unlocked_at: null,
    last_unlocked_at: null,
  }

  it('marks achievements unlocked within 10 days as NEW and older ones as not NEW', () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0)
    const threeDaysAgo = new Date(now - 3 * 86400_000).toISOString()
    const twelveDaysAgo = new Date(now - (ACHIEVEMENT_NEW_DAYS + 2) * 86400_000).toISOString()

    expect(isRecentAchievement({ ...base, unlocked_at: threeDaysAgo }, now)).toBe(true)
    expect(isRecentAchievement({ ...base, unlocked_at: twelveDaysAgo }, now)).toBe(false)
    expect(isRecentAchievement({ ...base, unlocked: false, unlocked_at: threeDaysAgo }, now)).toBe(false)
  })
})
