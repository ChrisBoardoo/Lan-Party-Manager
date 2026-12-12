import type { SouvenirDesign, SouvenirFilter, SouvenirFoil, SouvenirFrame } from '../types'

// A Souvenir card's look (backend schemas.SouvenirDesign): the values the deck's
// editor offers, the look of a card without a design, and the small text helpers
// of the "mini Canva" editor. A new frame, foil or filter = a value here, its
// Literal in schemas.py, and its CSS in index.css (`.lpm-souvenir*`).

export const FRAMES: SouvenirFrame[] = ['gold', 'white', 'blue', 'black', 'red', 'green', 'artifact']
export const FOILS: SouvenirFoil[] = ['none', 'holo', 'gold', 'rainbow']
export const FILTERS: SouvenirFilter[] = ['none', 'vintage', 'noir', 'vivid', 'warm', 'cold']

export const ZOOM_MIN = 1
export const ZOOM_MAX = 3

/** Mirrors the backend's caps, counted like Python does: in code points. */
export const TEXT_LIMITS = { caption: 120, emoji: 16, type_line: 60, flavor: 200, stat: 10 } as const

export const DEFAULT_DESIGN: SouvenirDesign = { frame: 'gold', foil: 'none', filter: 'none', zoom: 1 }

export function withDefaults(design: Partial<SouvenirDesign> | null | undefined): SouvenirDesign {
  return { ...DEFAULT_DESIGN, ...(design ?? {}) }
}

/** The texts that take a colour, and the CSS variable each one sets. */
export const TEXT_COLORS = {
  title_color: '--sv-title',
  type_color: '--sv-type',
  flavor_color: '--sv-flavor',
  stat_color: '--sv-stat',
} as const
export type TextColorKey = keyof typeof TEXT_COLORS

const HEX = /^#[0-9a-fA-F]{6}$/

/** Only #rrggbb reaches a style attribute — the server refuses anything else too. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}

/** The CSS variables of a design's text colours (unset = the frame's own ink). */
export function inkVariables(design: Partial<SouvenirDesign>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, variable] of Object.entries(TEXT_COLORS)) {
    const value = design[key as TextColorKey]
    if (isHexColor(value)) out[variable] = value
  }
  return out
}

/** Inks the editor offers for any text, besides the frame's own and a free pick. */
export const INK_SWATCHES = [
  '#111111', '#ffffff', '#ffd700', '#ff3d00', '#c0392b', '#2e86de', '#27ae60', '#8e44ad', '#f5e6c8',
]

/** The emoji palette of the editor's texts — a LAN's usual suspects. */
export const EMOJIS = [
  '🔥', '🏆', '👑', '💀', '🎮', '🕹️', '⚔️', '🛡️', '🎯', '💥', '⭐', '✨',
  '😂', '🤣', '😱', '🥳', '😎', '🤡', '🐐', '🧠', '💪', '🙏', '💯', '🎉',
  '🥇', '🥈', '🥉', '🎲', '🃏', '🍕', '🍔', '🍺', '☕', '🌙', '🚀', '⚡',
  '❤️', '💔', '🖥️', '⌨️', '🖱️', '🎧', '📸', '🏁',
]

/** Length as the server counts it (Python's len: code points, not UTF-16 units). */
export function textLength(text: string): number {
  return [...text].length
}

/** Cut to `max` code points — never in the middle of a surrogate pair. */
export function clip(text: string, max: number): string {
  return textLength(text) > max ? [...text].slice(0, max).join('') : text
}

/** Puts `emoji` in place of the selection (the caret, or the end when there's
 *  none). Null when the result would go past `max`: nothing is cut to fit. */
export function insertAt(
  text: string,
  emoji: string,
  start: number | null | undefined,
  end: number | null | undefined,
  max: number,
): { text: string; caret: number } | null {
  const from = start ?? text.length
  const to = end ?? from
  const next = text.slice(0, from) + emoji + text.slice(to)
  if (textLength(next) > max) return null
  return { text: next, caret: from + emoji.length }
}

/** The emotes of a card's "mana cost", one bubble each (graphemes, so 🇫🇷 or
 *  ⚔️ stay whole). */
export function costSymbols(emoji: string | null | undefined): string[] {
  const text = (emoji ?? '').trim()
  if (!text) return []
  const Segmenter = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter
  const parts = Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment)
    : [...text]
  return parts.filter((p) => p.trim() !== '').slice(0, 5)
}

/** "Surprise me": another frame, foil and filter; texts, colours and framing stay. */
export function randomLook(design: SouvenirDesign, random: () => number = Math.random): SouvenirDesign {
  const pick = <T,>(list: T[], current: T): T => {
    const others = list.filter((v) => v !== current)
    return others[Math.floor(random() * others.length)] ?? current
  }
  return {
    ...design,
    frame: pick(FRAMES, design.frame),
    foil: pick(FOILS, design.foil),
    filter: pick(FILTERS, design.filter),
  }
}

/** What the server stores: the design's known keys only (it refuses unknown
 *  ones), texts trimmed, empty texts and unset colours left out. */
export function designPayload(design: SouvenirDesign): SouvenirDesign {
  const out: SouvenirDesign = {
    frame: design.frame,
    foil: design.foil,
    filter: design.filter,
    zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(design.zoom * 100) / 100)),
  }
  for (const key of ['type_line', 'flavor', 'stat'] as const) {
    const value = design[key]?.trim()
    if (value) out[key] = value
  }
  for (const key of Object.keys(TEXT_COLORS) as TextColorKey[]) {
    const value = design[key]
    if (isHexColor(value)) out[key] = value.toLowerCase()
  }
  return out
}
