import { describe, it, expect, beforeEach, vi } from 'vitest'
import { APP_VERSION, milestoneOf, milestoneTitle } from './milestone'
import { WHATS_NEW, hasWhatsNew, markWhatsNewSeen, shouldShowWhatsNew, unseenWhatsNewItems, whatsNewItems } from './whatsNew'

type Config = Parameters<typeof whatsNewItems>[0]

const allOff = {
  trackingEnabled: false,
  planningEnabled: false,
  cardsEnabled: false,
  trophiesEnabled: false,
  pushEnabled: false,
  serversEnabled: false,
  merchEnabled: false,
  merchHasItems: false,
  duelsEnabled: false,
  cravingChatEnabled: false,
  avatarFramesEnabled: false,
  gamesEnabled: false,
  floorplanEnabled: false,
  predictionsEnabled: false,
  mealsEnabled: false,
  soundboardEnabled: false,
  recapEnabled: false,
} as unknown as Config
const keys = (items: { key: string }[]) => items.map((i) => i.key)

describe('milestone', () => {
  it('reads the milestone out of a version, rc or not', () => {
    expect(milestoneOf('1.6.0-rc1')).toBe('1.6')
    expect(milestoneOf('1.6.2')).toBe('1.6')
    expect(milestoneOf('2.0.0')).toBe('2.0')
  })

  it('names the 1.6 only, with a non-breaking space before "!"', () => {
    expect(milestoneTitle('1.6.0-rc1')).toBe("1.6 - Ok Let's Go !")
    expect(milestoneTitle('1.6.3')).toBe("1.6 - Ok Let's Go !")
    expect(milestoneTitle('1.5.3')).toBeNull()
    expect(milestoneTitle('1.7.0')).toBeNull()
  })

  it('takes the version from package.json', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })
})

// lib/ tests run on node (vite.config.ts): a small in-memory localStorage.
const store = new Map<string, string>()
const memoryStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
}

describe("what's new", () => {
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', memoryStorage)
  })

  it('counts a blocked storage as seen rather than showing it at every visit', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    expect(shouldShowWhatsNew(allOff, '1.6.0')).toBe(false)
    expect(() => markWhatsNewSeen(whatsNewItems(allOff, '1.6.0'), '1.6.0')).not.toThrow()
  })

  it('lists only what is switched on here', () => {
    expect(whatsNewItems(allOff, '1.6.0').map((i) => i.key)).toEqual(['tournaments'])
    const some = { ...allOff, planningEnabled: true, merchEnabled: true } as Config
    // Merch also needs an item in the showcase.
    expect(whatsNewItems(some, '1.6.0').map((i) => i.key)).toEqual(['tournaments', 'planning'])
    const merch = { ...some, merchHasItems: true } as Config
    expect(whatsNewItems(merch, '1.6.0').map((i) => i.key)).toContain('merch')
  })

  it('has nothing to say for a version without notes', () => {
    expect(hasWhatsNew('1.5.3')).toBe(false)
    expect(whatsNewItems(allOff, '1.5.3')).toEqual([])
    expect(shouldShowWhatsNew(allOff, '1.5.3')).toBe(false)
  })

  it('shows each item once on a device, rc and final alike', () => {
    const some = { ...allOff, planningEnabled: true } as Config
    expect(keys(unseenWhatsNewItems(some, '1.6.0-rc2'))).toEqual(['tournaments', 'planning'])
    markWhatsNewSeen(unseenWhatsNewItems(some, '1.6.0-rc2'), '1.6.0-rc2')
    expect(shouldShowWhatsNew(some, '1.6.0-rc2')).toBe(false)
    expect(shouldShowWhatsNew(some, '1.6.0')).toBe(false)
    // An admin turns the cards on later: that one alone, at the next visit.
    expect(keys(unseenWhatsNewItems({ ...some, cardsEnabled: true } as Config, '1.6.0'))).toEqual(['souvenirs'])
  })

  it('shows a device that closed the rc1 screen only what came after', () => {
    store.set('lpm_whats_new_seen', '1.6')  // the rule until rc1: the milestone only
    const on = { ...allOff, planningEnabled: true, duelsEnabled: true, cravingChatEnabled: true, avatarFramesEnabled: true } as Config
    expect(keys(unseenWhatsNewItems(on, '1.6.0-rc2'))).toEqual(['duels', 'chat', 'frames', 'chessBot'])
    markWhatsNewSeen(unseenWhatsNewItems(on, '1.6.0-rc2'), '1.6.0-rc2')
    expect(shouldShowWhatsNew(on, '1.6.0')).toBe(false)
  })

  it('shows a device that saw everything at rc3 only the draw at rc4, if the games page is on', () => {
    const rc3 = { ...allOff, planningEnabled: true, duelsEnabled: true, cravingChatEnabled: true, avatarFramesEnabled: true } as Config
    markWhatsNewSeen(unseenWhatsNewItems(rc3, '1.6.0-rc3'), '1.6.0-rc3')
    expect(shouldShowWhatsNew(rc3, '1.6.0-rc4')).toBe(false)
    expect(keys(unseenWhatsNewItems({ ...rc3, gamesEnabled: true } as Config, '1.6.0-rc4'))).toEqual(['draw'])
  })

  it('shows a device that saw everything at rc7 only the computer at rc8, if the duels are on', () => {
    // What such a device keeps: every key of the rc7 screen, the computer's excepted.
    const rc7 = WHATS_NEW['1.6'].map((i) => i.key).filter((k) => k !== 'chessBot')
    store.set('lpm_whats_new_seen_items', JSON.stringify({ '1.6': rc7 }))
    const on = { ...allOff, planningEnabled: true, duelsEnabled: true } as Config
    expect(keys(unseenWhatsNewItems(on, '1.6.0-rc8'))).toEqual(['chessBot'])
    expect(shouldShowWhatsNew({ ...on, duelsEnabled: false } as Config, '1.6.0-rc8')).toBe(false)
  })

  it('takes garbage in storage as nothing seen, then writes a clean value', () => {
    store.set('lpm_whats_new_seen_items', 'not json')
    expect(keys(unseenWhatsNewItems(allOff, '1.6.0'))).toEqual(['tournaments'])
    markWhatsNewSeen(whatsNewItems(allOff, '1.6.0'), '1.6.0')
    expect(JSON.parse(store.get('lpm_whats_new_seen_items')!)).toEqual({ '1.6': ['tournaments'] })
    expect(shouldShowWhatsNew(allOff, '1.6.0')).toBe(false)
  })

  it('every item has both languages', () => {
    const allOn = {
      ...allOff,
      trackingEnabled: true,
      planningEnabled: true,
      cardsEnabled: true,
      trophiesEnabled: true,
      pushEnabled: true,
      serversEnabled: true,
      merchEnabled: true,
      merchHasItems: true,
      duelsEnabled: true,
      cravingChatEnabled: true,
      avatarFramesEnabled: true,
      gamesEnabled: true,
      floorplanEnabled: true,
      predictionsEnabled: true,
      mealsEnabled: true,
      soundboardEnabled: true,
      recapEnabled: true,
    } as Config
    for (const version of ['1.6.0', '1.7.0']) {
      for (const item of whatsNewItems(allOn, version)) {
        expect(item.fr.title && item.fr.text && item.en.title && item.en.text, `${version}:${item.key}`).toBeTruthy()
      }
    }
  })
})
