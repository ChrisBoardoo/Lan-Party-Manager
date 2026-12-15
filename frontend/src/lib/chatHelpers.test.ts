import { describe, it, expect } from 'vitest'
import { compressChatImage, isEmojiOnlyMessage } from './chatHelpers'

describe('isEmojiOnlyMessage', () => {
  it('matches 1 to 3 emojis (with optional spaces or variation selectors)', () => {
    expect(isEmojiOnlyMessage('🔥')).toBe(true)
    expect(isEmojiOnlyMessage('😂🤣')).toBe(true)
    expect(isEmojiOnlyMessage('👍 ❤️ 🎮')).toBe(true)
    expect(isEmojiOnlyMessage('🇫🇷')).toBe(true)
  })

  it('rejects text, numbers, 4+ emojis, or empty strings', () => {
    expect(isEmojiOnlyMessage('')).toBe(false)
    expect(isEmojiOnlyMessage('   ')).toBe(false)
    expect(isEmojiOnlyMessage('GG 🔥')).toBe(false)
    expect(isEmojiOnlyMessage('123')).toBe(false)
    expect(isEmojiOnlyMessage('🔥🔥🔥🔥')).toBe(false)
  })
})

describe('compressChatImage', () => {
  it('leaves GIF files untouched to preserve animations', async () => {
    const gif = new File([new Uint8Array(600_000)], 'party.gif', { type: 'image/gif' })
    const out = await compressChatImage(gif)
    expect(out).toBe(gif)
  })

  it('leaves small images untouched below the threshold', async () => {
    const small = new File([new Uint8Array(50_000)], 'thumb.jpg', { type: 'image/jpeg' })
    const out = await compressChatImage(small)
    expect(out).toBe(small)
  })
})
