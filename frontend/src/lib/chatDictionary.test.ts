import { describe, it, expect } from 'vitest'
import { CHAT_TICKER_DICTIONARY, pickTickerLine } from './chatDictionary'

describe('chatDictionary', () => {
  it('contains all 129 bilingual FR/EN entries with non-empty text and clean UTF-8', () => {
    expect(CHAT_TICKER_DICTIONARY.length).toBe(129)
    for (const entry of CHAT_TICKER_DICTIONARY) {
      expect(entry.fr.trim().length).toBeGreaterThan(0)
      expect(entry.en.trim().length).toBeGreaterThan(0)
      expect(entry.fr).not.toContain('Ã')
      expect(entry.en).not.toContain('Ã')
    }
  })

  it('picks a line in the requested language and never repeats the previous index', () => {
    for (let prev = 0; prev < 15; prev++) {
      const nextFr = pickTickerLine('fr', prev)
      expect(nextFr.index).not.toBe(prev)
      expect(nextFr.text).toBe(CHAT_TICKER_DICTIONARY[nextFr.index].fr)

      const nextEn = pickTickerLine('en', prev)
      expect(nextEn.index).not.toBe(prev)
      expect(nextEn.text).toBe(CHAT_TICKER_DICTIONARY[nextEn.index].en)
    }
  })
})
