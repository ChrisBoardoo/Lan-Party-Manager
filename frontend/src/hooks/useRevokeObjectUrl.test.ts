import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useRevokeObjectUrl } from './useRevokeObjectUrl'

// jsdom has no URL.revokeObjectURL of its own.
const original = URL.revokeObjectURL
const revoke = vi.fn()

beforeEach(() => {
  revoke.mockReset()
  URL.revokeObjectURL = revoke
})

afterEach(() => {
  URL.revokeObjectURL = original
})

describe('useRevokeObjectUrl', () => {
  it('revokes a preview once another file replaces it, and the last one on unmount', () => {
    const { rerender, unmount } = renderHook(({ url }) => useRevokeObjectUrl(url), {
      initialProps: { url: 'blob:http://localhost/first' as string | null },
    })
    expect(revoke).not.toHaveBeenCalled()
    rerender({ url: 'blob:http://localhost/second' })
    expect(revoke).toHaveBeenCalledWith('blob:http://localhost/first')
    rerender({ url: null })
    expect(revoke).toHaveBeenLastCalledWith('blob:http://localhost/second')
    rerender({ url: 'blob:http://localhost/third' })
    unmount()
    expect(revoke).toHaveBeenLastCalledWith('blob:http://localhost/third')
    expect(revoke).toHaveBeenCalledTimes(3)
  })

  it('leaves a stored image address alone', () => {
    const { rerender, unmount } = renderHook(({ url }) => useRevokeObjectUrl(url), {
      initialProps: { url: '/uploads/covers/1.webp' as string | null },
    })
    rerender({ url: null })
    unmount()
    expect(revoke).not.toHaveBeenCalled()
  })
})
