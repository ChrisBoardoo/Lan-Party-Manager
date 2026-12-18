import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AchievementsShowcase from './AchievementsShowcase'
import { parseAchievementEvent } from './AchievementToast'
import type { AchievementSummary } from '../../types'

const mockMe = vi.fn()
const mockForUser = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
}))

vi.mock('../../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ xpEnabled: true }),
}))

vi.mock('../../lib/api', () => ({
  achievementsApi: {
    me: () => mockMe(),
    forUser: (id: number) => mockForUser(id),
  },
}))

const SAMPLE_SUMMARY: AchievementSummary = {
  user_id: 1,
  username: 'CrossWax',
  unlocked_count: 2,
  total_count: 3,
  login_streak: 7,
  best_login_streak: 14,
  items: [
    {
      code: 'lan_rsvp',
      category: 'lan',
      xp: 25,
      repeatable: true,
      max_tier: 1,
      secret: false,
      requires_feature: null,
      unlocked: true,
      tier: 1,
      times_earned: 3,
      xp_awarded: 75,
      progress: 1,
      target: 1,
      unlocked_at: '2026-12-10T10:00:00',
      last_unlocked_at: '2026-12-15T10:00:00',
    },
    {
      code: 'photo_10',
      category: 'social',
      xp: 30,
      repeatable: false,
      max_tier: 1,
      secret: false,
      requires_feature: null,
      unlocked: false,
      tier: 0,
      times_earned: 0,
      xp_awarded: 0,
      progress: 4,
      target: 10,
      unlocked_at: null,
      last_unlocked_at: null,
    },
    {
      code: 'secret_easter_egg',
      category: 'night',
      xp: 50,
      repeatable: false,
      max_tier: 1,
      secret: true,
      requires_feature: null,
      unlocked: false,
      tier: 0,
      times_earned: 0,
      xp_awarded: 0,
      progress: 0,
      target: 1,
      unlocked_at: null,
      last_unlocked_at: null,
    },
  ],
}

describe('AchievementsShowcase', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMe.mockResolvedValue(SAMPLE_SUMMARY)
    mockForUser.mockResolvedValue(SAMPLE_SUMMARY)
  })

  it('renders streak, multiplier badge, progress bar and masks locked secrets', async () => {
    render(<AchievementsShowcase />)
    await waitFor(() => expect(screen.getByText('2 / 3 (67%)')).toBeInTheDocument())

    expect(screen.getByText('×3')).toBeInTheDocument()
    expect(screen.getByText('+75 XP')).toBeInTheDocument()
    expect(screen.getByText('4 / 10')).toBeInTheDocument()
    expect(screen.getByText('???')).toBeInTheDocument()
    expect(screen.queryByText('secret_easter_egg')).not.toBeInTheDocument()
  })

  it('filters by category and unlocked/locked status', async () => {
    const user = userEvent.setup()
    render(<AchievementsShowcase userId={42} />)
    await waitFor(() => expect(mockForUser).toHaveBeenCalledWith(42))

    await user.click(screen.getByRole('button', { name: 'achievements.status.unlocked' }))
    expect(screen.getByText('lan_rsvp')).toBeInTheDocument()
    expect(screen.queryByText('photo_10')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'achievements.status.all' }))
    await user.click(screen.getByRole('button', { name: 'achievements.categories.social' }))
    expect(screen.getByText('photo_10')).toBeInTheDocument()
    expect(screen.queryByText('lan_rsvp')).not.toBeInTheDocument()
  })

  it('parses ActivityLog achievement descriptions safely', () => {
    expect(
      parseAchievementEvent({
        description: '🏆 Lan Rsvp ×3 (+25 XP)',
        achievement: { code: 'lan_rsvp', times_earned: 3, tier: 1, xp_delta: 25 },
      }),
    ).toEqual({
      code: 'lan_rsvp',
      timesEarned: 3,
      tier: 1,
      xpDelta: 25,
    })
    expect(parseAchievementEvent('lan_rsvp|3|1|25')).toEqual({
      code: 'lan_rsvp',
      timesEarned: 3,
      tier: 1,
      xpDelta: 25,
    })
    expect(parseAchievementEvent('malformed')).toBeNull()
  })
})
