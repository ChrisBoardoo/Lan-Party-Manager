import { describe, it, expect } from 'vitest'
import {
  desktopPrimaryTabs, isDesktopMenuActive, isMoreTabActive, isNavActive,
  menuSections, mobileBottomTabs, type NavFlags,
} from './nav'

const BASE_FLAGS: NavFlags = {
  treasuryEnabled: false,
  prizesEnabled: false,
  planningEnabled: false,
  streamsEnabled: false,
  gamesEnabled: false,
  lolStatsEnabled: false,
  gametimeEnabled: false,
  trackingEnabled: false,
  minigamesEnabled: false,
  cardsEnabled: false,
  merchEnabled: false,
  merchHasItems: false,
  cravingChatEnabled: true,
}

const ALL_FLAGS: NavFlags = {
  treasuryEnabled: true,
  prizesEnabled: true,
  planningEnabled: true,
  streamsEnabled: true,
  gamesEnabled: true,
  lolStatsEnabled: true,
  gametimeEnabled: true,
  trackingEnabled: true,
  minigamesEnabled: true,
  cardsEnabled: true,
  merchEnabled: true,
  merchHasItems: true,
  cravingChatEnabled: true,
}

describe('isNavActive', () => {
  it('matches root exactly and nested routes by prefix', () => {
    expect(isNavActive('/', '/')).toBe(true)
    expect(isNavActive('/events', '/')).toBe(false)
    expect(isNavActive('/events/42', '/events')).toBe(true)
    expect(isNavActive('/events/42/recap', '/events')).toBe(true)
    expect(isNavActive('/tournaments/7/bracket', '/tournaments')).toBe(true)
    expect(isNavActive('/collection/3', '/collection')).toBe(true)
    expect(isNavActive('/events-other', '/events')).toBe(false)
  })

  it('maps duel pages to minigames', () => {
    expect(isNavActive('/duels/12', '/minigames')).toBe(true)
    expect(isNavActive('/duels/bot', '/minigames')).toBe(true)
    expect(isNavActive('/minigames', '/minigames')).toBe(true)
  })
})

describe('desktopPrimaryTabs', () => {
  it('keeps the 6 named essentials when Craving Chat and Games are on', () => {
    expect(desktopPrimaryTabs(ALL_FLAGS).map((t) => t.id)).toEqual(['hub', 'chat', 'events', 'arena', 'games', 'media'])
  })

  it('omits Chat and Games when disabled', () => {
    expect(desktopPrimaryTabs({ ...BASE_FLAGS, cravingChatEnabled: false }).map((t) => t.id)).toEqual([
      'hub', 'events', 'arena', 'media',
    ])
  })
})

describe('mobileBottomTabs', () => {
  it('pins Hub, Chat, LAN and Arena when Craving Chat is on', () => {
    const ids = mobileBottomTabs(BASE_FLAGS).map((t) => t.id)
    expect(ids).toEqual(['hub', 'chat', 'events', 'arena'])
  })

  it('replaces Chat with Media when Craving Chat is off', () => {
    const ids = mobileBottomTabs({ ...BASE_FLAGS, cravingChatEnabled: false }).map((t) => t.id)
    expect(ids).toEqual(['hub', 'media', 'events', 'arena'])
  })
})

describe('menuSections', () => {
  it('hides optional features and admin section for regular members', () => {
    const sections = menuSections(BASE_FLAGS, false)
    expect(sections.map((s) => s.id)).toEqual(['lan', 'games', 'crew'])
    expect(sections[0].items.map((i) => i.id)).toEqual(['events'])
    expect(sections[1].items.map((i) => i.id)).toEqual(['arena'])
    expect(sections[2].items.map((i) => i.id)).toEqual(['chat', 'media'])
  })

  it('groups all enabled features into 3 pillars plus Administration for admins', () => {
    const sections = menuSections(ALL_FLAGS, true)
    expect(sections.map((s) => s.id)).toEqual(['lan', 'games', 'crew', 'admin'])
    expect(sections[0].items.map((i) => i.id)).toEqual(['events', 'planning', 'finances', 'prizes'])
    expect(sections[1].items.map((i) => i.id)).toEqual(['arena', 'games', 'minigames', 'streams'])
    expect(sections[2].items.map((i) => i.id)).toEqual(['chat', 'media', 'collection', 'merch'])
    expect(sections[3].items.map((i) => i.id)).toEqual(['settings', 'audit'])
  })

  it('omits Merch when enabled but catalogue is empty', () => {
    const sections = menuSections({ ...ALL_FLAGS, merchHasItems: false }, false)
    const crew = sections.find((s) => s.id === 'crew')!
    expect(crew.items.map((i) => i.id)).not.toContain('merch')
  })
})

describe('isDesktopMenuActive', () => {
  it('lights up only for routes living inside the Menu panel', () => {
    expect(isDesktopMenuActive('/', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/craving-chat', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/events/12', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/tournaments/4/bracket', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/games', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/games-finder', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/media', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/profile', ALL_FLAGS, true)).toBe(false)
    expect(isDesktopMenuActive('/settings', ALL_FLAGS, true)).toBe(false)

    expect(isDesktopMenuActive('/planning', ALL_FLAGS, true)).toBe(true)
    expect(isDesktopMenuActive('/finances', ALL_FLAGS, true)).toBe(true)
    expect(isDesktopMenuActive('/collection', ALL_FLAGS, true)).toBe(true)
    expect(isDesktopMenuActive('/duels/9', ALL_FLAGS, true)).toBe(true)
    expect(isDesktopMenuActive('/audit', ALL_FLAGS, true)).toBe(true)
    expect(isDesktopMenuActive('/audit', ALL_FLAGS, false)).toBe(false)
  })
})

describe('isMoreTabActive', () => {
  it('is false for pinned bottom tabs and /profile, true for secondary drawer routes', () => {
    expect(isMoreTabActive('/', ALL_FLAGS, true)).toBe(false)
    expect(isMoreTabActive('/craving-chat', ALL_FLAGS, true)).toBe(false)
    expect(isMoreTabActive('/events/12', ALL_FLAGS, true)).toBe(false)
    expect(isMoreTabActive('/tournaments/4/bracket', ALL_FLAGS, true)).toBe(false)
    expect(isMoreTabActive('/profile', ALL_FLAGS, true)).toBe(false)

    expect(isMoreTabActive('/media', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/planning', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/finances', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/collection', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/duels/9', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/settings', ALL_FLAGS, true)).toBe(true)
    expect(isMoreTabActive('/settings', ALL_FLAGS, false)).toBe(false)
  })
})
