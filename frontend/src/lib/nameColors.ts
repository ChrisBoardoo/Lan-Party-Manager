import type { NameColorKey } from '../types'

/** The name colours a frame owner picks from (backend cosmetics.NAME_COLORS:
 *  the same keys, in the same order). A palette, not a free pick (CrossWax,
 *  2026-11-27): each shade reads at 4.5:1 or more on every surface a name sits
 *  on, the chat's grey bubble (#404040) included — nameColors.test.ts checks
 *  it. On my own green bubble my name stays white. */
export const NAME_COLORS: Record<NameColorKey, string> = {
  gold: '#f5c542',
  coral: '#ff8f7a',
  rose: '#ff9ed2',
  lilac: '#c9a8ff',
  sky: '#7cc4ff',
  cyan: '#5ee0f0',
  mint: '#6ee7b7',
  lime: '#bef264',
}

export const NAME_COLOR_KEYS = Object.keys(NAME_COLORS) as NameColorKey[]

/** The surfaces a member's name is drawn on: page, card, muted, chat bubble. */
export const NAME_SURFACES = ['#0a0a0a', '#0f0f0f', '#1a1a1a', '#404040'] as const

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
