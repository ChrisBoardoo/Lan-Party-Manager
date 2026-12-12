import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { WallMedia } from './LoveWall'
import type { KioskMedia } from '../../types'

// The kiosk runs all weekend and swaps a #LoveWall tile every few seconds: a
// video taken off the wall must stop and drop its stream at once, not hold its
// decoder until the garbage collector finds the detached element (Piste D).

const video: KioskMedia = {
  id: 1, url: '/uploads/media/clip.mp4', caption: null, file_type: 'video', thumbnail_url: '/uploads/media/clip.webp',
  uploader: null, uploader_avatar_url: null, created_at: null, reactions: [], reaction_total: 0, love_pick: false,
}

let pause: ReturnType<typeof vi.spyOn>
let load: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  // jsdom implements neither: stand-ins that just record the calls.
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})

afterEach(() => {
  cleanup() // while the stand-ins are still in place: unmounting pauses
  vi.restoreAllMocks()
})

describe('WallMedia video', () => {
  it('stops and releases its source when it leaves the wall', () => {
    const { container, unmount } = render(<WallMedia item={video} onReady={() => {}} />)
    const el = container.querySelector('video')!
    expect(el.getAttribute('src')).toBe(video.url)
    unmount()
    expect(pause).toHaveBeenCalledTimes(1)
    expect(el.hasAttribute('src')).toBe(false)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("keeps playing through StrictMode's replayed mount", () => {
    const { container } = render(<StrictMode><WallMedia item={video} onReady={() => {}} /></StrictMode>)
    expect(container.querySelector('video')!.getAttribute('src')).toBe(video.url)
  })
})
