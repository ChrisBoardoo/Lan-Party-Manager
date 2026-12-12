import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  buildSharedText,
  consumePendingShare,
  SHARE_CACHE_NAME,
  SHARE_META_KEY,
  SHARE_FILE_KEY,
} from './shareTarget'

describe('buildSharedText', () => {
  it('joins title, text and url without duplicating substrings', () => {
    expect(buildSharedText({ title: 'Clip', text: 'Check https://lpm.test', url: 'https://lpm.test' }))
      .toBe('Clip Check https://lpm.test')
  })

  it('returns empty string when all fields are blank', () => {
    expect(buildSharedText({ title: '  ', text: '', url: undefined })).toBe('')
  })
})

describe('consumePendingShare', () => {
  const origCaches = globalThis.caches

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', { value: origCaches, configurable: true })
  })

  it('reads stashed photo and text from Cache Storage and deletes the cache immediately', async () => {
    const entries = new Map<string, Response>([
      [SHARE_META_KEY, new Response(JSON.stringify({ title: 'LAN pic', filename: 'lan.png', type: 'image/png' }))],
      [SHARE_FILE_KEY, new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Type': 'image/png' } })],
    ])
    const deleteFn = vi.fn().mockResolvedValue(true)
    const mockCaches = {
      open: vi.fn().mockResolvedValue({
        match: vi.fn((key: string) => Promise.resolve(entries.get(key))),
      }),
      delete: deleteFn,
    }
    Object.defineProperty(globalThis, 'caches', { value: mockCaches, configurable: true })

    const payload = await consumePendingShare()
    expect(payload).not.toBeNull()
    expect(payload?.text).toBe('LAN pic')
    expect(payload?.file).toBeInstanceOf(File)
    expect(payload?.file?.name).toBe('lan.png')
    expect(payload?.file?.type).toBe('image/png')
    expect(deleteFn).toHaveBeenCalledWith(SHARE_CACHE_NAME)
  })

  it('returns null when no share entries exist', async () => {
    const mockCaches = {
      open: vi.fn().mockResolvedValue({ match: vi.fn().mockResolvedValue(undefined) }),
      delete: vi.fn(),
    }
    Object.defineProperty(globalThis, 'caches', { value: mockCaches, configurable: true })

    expect(await consumePendingShare()).toBeNull()
    expect(mockCaches.delete).not.toHaveBeenCalled()
  })
})
