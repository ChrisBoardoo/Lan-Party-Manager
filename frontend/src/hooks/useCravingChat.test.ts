import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCravingChat } from './useCravingChat'
import { MockWebSocket, lastSocket } from '../test/mockWebSocket'
import { RECONNECT_MAX_MS, RECONNECT_MIN_MS } from '../lib/backoff'

function handlers() {
  return {
    onMessages: vi.fn(),
    onTyping: vi.fn(),
    onPinned: vi.fn(),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  MockWebSocket.instances = []
  vi.stubGlobal('WebSocket', MockWebSocket)
  localStorage.setItem('token', 'test-token')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

describe('useCravingChat connection', () => {
  it('does not open a socket while the chat is off', () => {
    renderHook(() => useCravingChat(false, handlers()))
    expect(MockWebSocket.instances).toHaveLength(0)
  })

  it('does not open a socket when there is no auth token', () => {
    localStorage.clear()
    renderHook(() => useCravingChat(true, handlers()))
    expect(MockWebSocket.instances).toHaveLength(0)
  })

  it('opens exactly one socket, on the thread, with no token in the URL', () => {
    renderHook(() => useCravingChat(true, handlers()))
    expect(MockWebSocket.instances).toHaveLength(1)
    const url = lastSocket().url
    expect(url).toContain('/api/chat/ws')
    // A query string ends up in nginx's and uvicorn's access logs.
    expect(url).not.toContain('token')
  })

  it('authenticates with its first frame once the socket opens', () => {
    renderHook(() => useCravingChat(true, handlers()))
    expect(lastSocket().sent).toEqual([]) // nothing before the socket is open
    act(() => lastSocket().open())
    expect(lastSocket().sent[0]).toBe(JSON.stringify({ type: 'auth', token: 'test-token' }))
  })
})

describe('useCravingChat message dispatch', () => {
  it('forwards a non-empty messages frame to onMessages', () => {
    const h = handlers()
    renderHook(() => useCravingChat(true, h))
    const items = [{ id: 1, content: 'hi' }]
    act(() => lastSocket().emitMessage({ type: 'messages', items }))
    expect(h.onMessages).toHaveBeenCalledWith(items)
  })

  it('ignores an empty messages frame', () => {
    const h = handlers()
    renderHook(() => useCravingChat(true, h))
    act(() => lastSocket().emitMessage({ type: 'messages', items: [] }))
    expect(h.onMessages).not.toHaveBeenCalled()
  })

  it('forwards a typing frame to onTyping', () => {
    const h = handlers()
    renderHook(() => useCravingChat(true, h))
    act(() => lastSocket().emitMessage({ type: 'typing', user_id: 7, username: 'Chris' }))
    expect(h.onTyping).toHaveBeenCalledWith({ user_id: 7, username: 'Chris' })
  })

  it('forwards a pinned frame, including an explicit unpin (null message)', () => {
    const h = handlers()
    renderHook(() => useCravingChat(true, h))
    act(() => lastSocket().emitMessage({ type: 'pinned', message: { id: 5 } }))
    expect(h.onPinned).toHaveBeenLastCalledWith({ id: 5 })
    act(() => lastSocket().emitMessage({ type: 'pinned', message: null }))
    expect(h.onPinned).toHaveBeenLastCalledWith(null)
  })

  it('does not crash the socket handler on a malformed frame', () => {
    const h = handlers()
    renderHook(() => useCravingChat(true, h))
    expect(() => act(() => lastSocket().emitMessage('not json'))).not.toThrow()
    expect(h.onMessages).not.toHaveBeenCalled()
  })
})

describe('useCravingChat reconnection', () => {
  it('reconnects after the socket closes', () => {
    renderHook(() => useCravingChat(true, handlers()))
    expect(MockWebSocket.instances).toHaveLength(1)

    act(() => lastSocket().close())
    expect(MockWebSocket.instances).toHaveLength(1) // not yet — waits for the backoff

    // The first retry comes within a second (useAuthedSocket.test.ts covers the backoff).
    act(() => vi.advanceTimersByTime(RECONNECT_MIN_MS))
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('does not reconnect when the server refused the token (4401)', () => {
    renderHook(() => useCravingChat(true, handlers()))
    act(() => lastSocket().close(4401))
    act(() => vi.advanceTimersByTime(RECONNECT_MAX_MS * 2))
    expect(MockWebSocket.instances).toHaveLength(1) // retrying the same token can't succeed
  })

  it('stops reconnecting once the component unmounts', () => {
    const { unmount } = renderHook(() => useCravingChat(true, handlers()))
    const socket = lastSocket()
    unmount()
    act(() => socket.close())
    act(() => vi.advanceTimersByTime(RECONNECT_MAX_MS * 2))
    expect(MockWebSocket.instances).toHaveLength(1) // the one from initial mount only
  })
})

describe('sendTyping', () => {
  it('sends a typing ping while the socket is open', () => {
    const { result } = renderHook(() => useCravingChat(true, handlers()))
    lastSocket().readyState = MockWebSocket.OPEN
    act(() => result.current.sendTyping())
    expect(lastSocket().sent).toEqual([JSON.stringify({ type: 'typing' })])
  })

  it('is a silent no-op while the socket is still connecting', () => {
    const { result } = renderHook(() => useCravingChat(true, handlers()))
    expect(lastSocket().readyState).toBe(MockWebSocket.CONNECTING)
    act(() => result.current.sendTyping())
    expect(lastSocket().sent).toEqual([])
  })
})
