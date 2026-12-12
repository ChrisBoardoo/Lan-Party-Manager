import { describe, expect, it } from 'vitest'
import { NAME_COLORS, NAME_COLOR_KEYS, NAME_SURFACES, contrast } from './nameColors'

// The palette instead of a free pick (CrossWax, 2026-11-27): no name may all
// but vanish on the dark background.
describe('name colours', () => {
  it('say the same keys as the server, in its order', () => {
    expect(NAME_COLOR_KEYS).toEqual(['gold', 'coral', 'rose', 'lilac', 'sky', 'cyan', 'mint', 'lime'])
  })

  it('read at 4.5:1 or more on every surface a name sits on', () => {
    for (const [key, shade] of Object.entries(NAME_COLORS)) {
      for (const surface of NAME_SURFACES) {
        expect(contrast(shade, surface), `${key} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('measures contrast as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5)
  })
})
