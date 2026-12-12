import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAuthedSocket } from './useAuthedSocket'
import { MockWebSocket, lastSocket, liveSockets } from '../test/mockWebSocket'

// Math.random pinned to 1: every wait is the ceiling of its attempt
// (1 s, 2 s, 4 s … 30 s), so the steps below are exact.
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(1)
  MockWebSocket.instances = []
  vi.stubGlobal('WebSocket', MockWebSocket)
  localStorage.setItem('token', 'test-token')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

const PATH = '/api/activity/ws'

/** Advances the clock by `ms` and says whether a new socket was opened. */
function reconnectedAfter(ms: number): boolean {
  const before = MockWebSocket.instances.length
  act(() => vi.advanceTimersByTime(ms))
  return MockWebSocket.instances.length > before
}

describe('useAuthedSocket: connecting', () => {
  it('opens nothing without a path or without a token', () => {
    renderHook(() => useAuthedSocket(null, vi.fn()))
    localStorage.clear()
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    expect(MockWebSocket.instances).toHaveLength(0)
  })

  it('authenticates with its first frame, never through the URL', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    expect(lastSocket().url).toMatch(/\/api\/activity\/ws$/)
    expect(lastSocket().sent).toEqual([])
    act(() => lastSocket().open())
    expect(lastSocket().sent).toEqual([JSON.stringify({ type: 'auth', token: 'test-token' })])
  })

  it('hands parsed frames to the latest callback and drops malformed ones', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = renderHook(({ cb }) => useAuthedSocket(PATH, cb), { initialProps: { cb: first } })
    rerender({ cb: second })
    act(() => lastSocket().emitMessage('not json'))
    act(() => lastSocket().emitMessage({ type: 'activity', items: [1] }))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith({ type: 'activity', items: [1] })
  })

  it('sends only while the socket is open', () => {
    const { result } = renderHook(() => useAuthedSocket(PATH, vi.fn()))
    expect(result.current.send({ type: 'typing' })).toBe(false)
    act(() => lastSocket().open())
    expect(result.current.send({ type: 'typing' })).toBe(true)
    expect(lastSocket().sent).toEqual([JSON.stringify({ type: 'auth', token: 'test-token' }), JSON.stringify({ type: 'typing' })])
  })
})

describe('useAuthedSocket: reconnecting', () => {
  it('backs off 1 s, 2 s, 4 s … up to 30 s while the server stays away', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    const waits = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]
    for (const wait of waits) {
      act(() => lastSocket().drop())
      expect(reconnectedAfter(wait - 1)).toBe(false)
      expect(reconnectedAfter(1)).toBe(true)
    }
  })

  it('spreads retries at random, so tabs dropped together do not knock together', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    act(() => lastSocket().drop())
    expect(reconnectedAfter(499)).toBe(false)
    expect(reconnectedAfter(1)).toBe(true) // 0.5 s with the lowest draw, 1 s with the highest
  })

  it('starts over from 1 s once a connection has held', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    for (const wait of [1_000, 2_000, 4_000]) {
      act(() => lastSocket().drop())
      reconnectedAfter(wait)
    }
    act(() => lastSocket().open())
    act(() => vi.advanceTimersByTime(60_000)) // up and running for a minute
    act(() => lastSocket().drop())
    expect(reconnectedAfter(1_000)).toBe(true)
  })

  it('keeps backing off when the server accepts then closes at once (a refused chat room)', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    for (const wait of [1_000, 2_000, 4_000]) {
      act(() => lastSocket().open())
      act(() => lastSocket().close(4403))
      expect(reconnectedAfter(wait - 1)).toBe(false)
      expect(reconnectedAfter(1)).toBe(true)
    }
  })

  it('stops for good when the server refuses the token (4401)', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    act(() => lastSocket().close(4401))
    expect(reconnectedAfter(120_000)).toBe(false)
  })

  it('stops once the token is gone (logged out in another tab)', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    localStorage.clear()
    act(() => lastSocket().drop())
    expect(reconnectedAfter(120_000)).toBe(false)
  })

  it('never holds more than one socket', () => {
    renderHook(() => useAuthedSocket(PATH, vi.fn()))
    for (let i = 0; i < 20; i++) {
      act(() => lastSocket().drop())
      act(() => vi.advanceTimersByTime(30_000))
      expect(liveSockets()).toHaveLength(1)
    }
  })
})

describe('useAuthedSocket: shutting down', () => {
  it('closes on unmount, with no retry and no late frame', () => {
    const onMessage = vi.fn()
    const { unmount } = renderHook(() => useAuthedSocket(PATH, onMessage))
    const socket = lastSocket()
    unmount()
    expect(socket.readyState).toBe(MockWebSocket.CLOSED)
    socket.emitMessage({ type: 'activity', items: [1] })
    expect(onMessage).not.toHaveBeenCalled()
    expect(reconnectedAfter(120_000)).toBe(false)
  })

  it('cancels a pending retry on unmount', () => {
    const { unmount } = renderHook(() => useAuthedSocket(PATH, vi.fn()))
    act(() => lastSocket().drop())
    unmount()
    expect(reconnectedAfter(120_000)).toBe(false)
  })

  it('closes when the path turns null (logout) and opens a fresh one when it changes', () => {
    const { rerender } = renderHook(({ path }) => useAuthedSocket(path, vi.fn()), {
      initialProps: { path: '/api/chat/1/ws' as string | null },
    })
    rerender({ path: '/api/chat/2/ws' })
    expect(liveSockets().map((s) => s.url.replace(/^.*\/api/, '/api'))).toEqual(['/api/chat/2/ws'])
    rerender({ path: null })
    expect(liveSockets()).toHaveLength(0)
    expect(reconnectedAfter(120_000)).toBe(false)
  })
})
