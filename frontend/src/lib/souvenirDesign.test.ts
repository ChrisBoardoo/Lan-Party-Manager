import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DESIGN, FILTERS, FOILS, FRAMES, clip, costSymbols, designPayload, inkVariables, insertAt, isHexColor,
  randomLook, textLength, withDefaults,
} from './souvenirDesign'

// A Souvenir card's look (backend schemas.SouvenirDesign): what the editor
// sends must be what the server accepts — named values, #rrggbb colours, texts
// counted in code points like Python — and emoji must never be cut in half.

describe('souvenirDesign', () => {
  it('fills a card without a design with the default look', () => {
    expect(withDefaults(null)).toEqual(DEFAULT_DESIGN)
    expect(withDefaults({ frame: 'red', flavor: 'GG' })).toEqual({ ...DEFAULT_DESIGN, frame: 'red', flavor: 'GG' })
  })

  it('lets only #rrggbb colours reach a style attribute', () => {
    expect(isHexColor('#FFD700')).toBe(true)
    for (const bad of ['gold', '#fff', '#ffd70g', '#ffd700; background:url(x)', 'url(#ffd700)', null, 7]) {
      expect(isHexColor(bad)).toBe(false)
    }
    expect(inkVariables({ title_color: '#ffd700', flavor_color: 'red; x', stat_color: null })).toEqual({ '--sv-title': '#ffd700' })
  })

  it('counts and cuts texts in code points, like the server', () => {
    expect(textLength('GG 🔥')).toBe(4) // 5 UTF-16 units
    expect(clip('🔥🔥🔥', 2)).toBe('🔥🔥')
    expect(clip('abc', 5)).toBe('abc')
  })

  it('puts an emoji at the caret, and refuses one that would not fit', () => {
    expect(insertAt('GG wp', '🔥', 2, 2, 60)).toEqual({ text: 'GG🔥 wp', caret: 4 })
    expect(insertAt('GG', '🏆', null, null, 60)).toEqual({ text: 'GG🏆', caret: 4 })
    expect(insertAt('abcd', '🔥', 1, 3, 60)).toEqual({ text: 'a🔥d', caret: 3 }) // replaces the selection
    expect(insertAt('4/2', '⚔️', 0, 0, 3)).toBeNull()
  })

  it('splits the mana cost into whole emoji, five at most', () => {
    expect(costSymbols('🔥⚔️🇫🇷')).toEqual(['🔥', '⚔️', '🇫🇷'])
    expect(costSymbols('  ')).toEqual([])
    expect(costSymbols(null)).toEqual([])
    expect(costSymbols('🔥🔥🔥🔥🔥🔥🔥')).toHaveLength(5)
  })

  it('deals another frame, foil and filter, and keeps the texts', () => {
    const look = { ...DEFAULT_DESIGN, flavor: 'GG', title_color: '#ffffff' }
    const next = randomLook(look, () => 0)
    expect(next.frame).not.toBe(look.frame)
    expect(next.foil).not.toBe(look.foil)
    expect(next.filter).not.toBe(look.filter)
    expect(FRAMES).toContain(next.frame)
    expect(FOILS).toContain(next.foil)
    expect(FILTERS).toContain(next.filter)
    expect(next.flavor).toBe('GG')
    expect(next.title_color).toBe('#ffffff')
  })

  it('sends the server known keys only, trimmed, empty texts and bad colours left out', () => {
    const sent = designPayload({
      ...DEFAULT_DESIGN,
      zoom: 1.23456,
      type_line: '  ',
      flavor: '  Il restait 1 PV. 🔥 ',
      stat: '4/2',
      title_color: '#FFD700',
      type_color: 'blue',
      // A stray key from somewhere must not reach a server that refuses it.
      ...({ css: 'x' } as object),
    })
    expect(sent).toEqual({
      frame: 'gold',
      foil: 'none',
      filter: 'none',
      zoom: 1.23,
      flavor: 'Il restait 1 PV. 🔥',
      stat: '4/2',
      title_color: '#ffd700',
    })
    expect(designPayload({ ...DEFAULT_DESIGN, zoom: 9 }).zoom).toBe(3)
  })
})
