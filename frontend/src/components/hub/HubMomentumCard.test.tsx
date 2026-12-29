import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import HubMomentumCard, { achievementActionRoute, pickNextUpAchievements } from './HubMomentumCard'
import type { AchievementItem, AchievementSummary, XpSummary } from '../../types'

const mockXpUser = vi.fn<() => Promise<XpSummary>>()
const mockAchMe = vi.fn<() => Promise<AchievementSummary>>()

vi.mock('../../lib/api', () => ({
  xpApi: { user: () => mockXpUser() },
  achievementsApi: { me: () => mockAchMe() },
}))

vi.mock('../../contexts/CosmeticsContext', () => ({
  useCosmetics: () => ({ active: false, styleOf: () => null, refresh: vi.fn() }),
}))

function makeAch(partial: Partial<AchievementItem> & { code: string }): AchievementItem {
  return {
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
    progress: 0,
    target: 1,
    unlocked_at: null,
    last_unlocked_at: null,
    ...partial,
  }
}

describe('pickNextUpAchievements & achievementActionRoute', () => {
  it('ignores unlocked and secret achievements and prioritizes started progress closest to 100%', () => {
    const items = [
      makeAch({ code: 'done', unlocked: true, progress: 10, target: 10 }),
      makeAch({ code: 'secret_x', secret: true, progress: 9, target: 10 }),
      makeAch({ code: 'chat_50', progress: 45, target: 50, xp: 40 }),
      makeAch({ code: 'photo_10', progress: 8, target: 10, xp: 35 }),
      makeAch({ code: 'booster_10', progress: 2, target: 10, xp: 25 }),
      makeAch({ code: 'welcome', progress: 0, target: 1, xp: 10 }),
    ]
    const picked = pickNextUpAchievements(items, 2)
    expect(picked.map((i) => i.code)).toEqual(['chat_50', 'photo_10'])
  })

  it('falls back to quick single-step milestones when nothing has started yet', () => {
    const items = [
      makeAch({ code: 'chat_1000', progress: 0, target: 1000, xp: 100 }),
      makeAch({ code: 'profile_complete', progress: 0, target: 1, xp: 20 }),
      makeAch({ code: 'lan_rsvp', progress: 0, target: 1, xp: 30 }),
    ]
    const picked = pickNextUpAchievements(items, 2)
    expect(picked.map((i) => i.code)).toEqual(['lan_rsvp', 'profile_complete'])
  })

  it('maps achievement codes to their natural destination route', () => {
    expect(achievementActionRoute(makeAch({ code: 'photo_10' }))).toBe('/media')
    expect(achievementActionRoute(makeAch({ code: 'chat_50' }))).toBe('/craving-chat')
    expect(achievementActionRoute(makeAch({ code: 'booster_10' }))).toBe('/collection')
    expect(achievementActionRoute(makeAch({ code: 'tournament_first_win' }))).toBe('/tournaments')
    expect(achievementActionRoute(makeAch({ code: 'lan_rsvp' }))).toBe('/events')
    expect(achievementActionRoute(makeAch({ code: 'steam_linked' }))).toBe('/profile')
  })
})

describe('HubMomentumCard', () => {
  beforeEach(() => {
    localStorage.clear()
    mockXpUser.mockResolvedValue({
      user_id: 1,
      total: 1420,
      level: 14,
      level_floor: 1300,
      next_level_at: 1500,
      title: 'LAN Regular',
      breakdown: [],
    })
    mockAchMe.mockResolvedValue({
      user_id: 1,
      username: 'CrossWax',
      unlocked_count: 18,
      total_count: 100,
      login_streak: 7,
      best_login_streak: 10,
      items: [
        makeAch({ code: 'photo_10', progress: 8, target: 10, xp: 35 }),
        makeAch({ code: 'chat_50', progress: 47, target: 50, xp: 40 }),
      ],
    })
  })

  it('renders Player HUD, segmented level progress, and top 2 closest achievements with collapse support', async () => {
    const onStreakChange = vi.fn()
    const { container } = render(
      <MemoryRouter>
        <HubMomentumCard
          userId={1}
          username="CrossWax"
          xpEnabled
          achievementsEnabled
          loginStreak={6}
          onStreakChange={onStreakChange}
          crewXp={[{ user_id: 1, username: 'CrossWax', avatar_url: null, total: 1420, level: 14, title: 'LAN Regular' }]}
          hallOfFame={[{ user_id: 1, username: 'CrossWax', avatar_url: null, wins: 3, participations: 5 }]}
        />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('LVL 14')).toBeTruthy()
      expect(screen.getByText('47/50')).toBeTruthy()
      expect(screen.getByText('8/10')).toBeTruthy()
      expect(onStreakChange).toHaveBeenCalledWith(7)
    })

    // Circular loading ring must not be rendered inside the HUD plaque (1.9.1)
    expect(container.querySelector('.lpm-save__ring')).toBeNull()

    const toggle = screen.getByRole('button', { expanded: true })
    fireEvent.click(toggle)
    expect(screen.queryByText('47/50')).toBeNull()
    expect(localStorage.getItem('lpm:hub-momentum-collapsed')).toBe('1')
  })

  it('renders nothing when XP, achievements, and Hall of Fame entry are all absent', () => {
    const { container } = render(
      <MemoryRouter>
        <HubMomentumCard
          userId={1}
          username="CrossWax"
          xpEnabled={false}
          achievementsEnabled={false}
          crewXp={[]}
          hallOfFame={[]}
        />
      </MemoryRouter>,
    )
    expect(container.firstChild).toBeNull()
  })
})
