// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { buildRetryUploadUrl, installUploadImageRecovery } from './avatarRecovery'

describe('avatarRecovery', () => {
  it('appends a single cache-bust param only for same-origin /uploads/ URLs', () => {
    expect(buildRetryUploadUrl('/uploads/avatar_11.webp')).toBe('/uploads/avatar_11.webp?_r=1')
    expect(buildRetryUploadUrl('/uploads/avatar_11.webp?v=2')).toBe('/uploads/avatar_11.webp?v=2&_r=1')
    expect(buildRetryUploadUrl('/uploads/avatar_11.webp?_r=1')).toBeNull()
    expect(buildRetryUploadUrl('https://cdn.example.com/uploads/x.webp')).toBeNull()
    expect(buildRetryUploadUrl('/assets/logo.png')).toBeNull()
  })

  it('retries a failed upload <img> once and never loops', () => {
    const cleanup = installUploadImageRecovery()
    try {
      const img = document.createElement('img')
      img.setAttribute('src', '/uploads/avatar_11.webp')
      document.body.appendChild(img)

      img.dispatchEvent(new Event('error', { bubbles: false }))
      expect(img.getAttribute('src')).toBe('/uploads/avatar_11.webp?_r=1')
      expect(img.dataset.lpmRetried).toBe('1')

      // Second error must not rewrite src again
      img.dispatchEvent(new Event('error', { bubbles: false }))
      expect(img.getAttribute('src')).toBe('/uploads/avatar_11.webp?_r=1')
      document.body.removeChild(img)
    } finally {
      cleanup()
    }
  })
})
