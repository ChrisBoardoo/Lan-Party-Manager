import { useCallback, useEffect, useRef, useState } from 'react'
import { reconnectDelay } from '../lib/backoff'

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting'

/** The server refused the token (backend auth.WS_CLOSE_UNAUTHORIZED): retrying
 *  with the same one can't succeed. */
const CLOSE_UNAUTHORIZED = 4401

/** A socket that stayed open this long was a working connection: the next
 *  drop starts the backoff over from 1 s. `open` alone proves nothing — the
 *  server accepts every socket before reading its auth frame
 *  (auth.authenticate_websocket), and a chat room that won't have the member
 *  (4403, 4404, 4429) closes it right after: resetting there would knock every
 *  second instead of backing off. */
const STABLE_MS = 5_000

/**
 * One authenticated WebSocket to `path` on this origin (`null` = none), shared
 * by the activity feed and the Craving Chat (F-6 of the 2026-10-20 review).
 *
 * - The token goes in the first frame, never the URL: a query string ends up
 *   in nginx's and uvicorn's access logs, and from there in every screenshot
 *   or paste of those logs. It is read at each attempt, so a logout (here or
 *   in another tab) ends the retries and a password change's fresh token is
 *   picked up.
 * - A dropped socket comes back after `reconnectDelay` (1 s → 30 s, with
 *   jitter), not after a fixed delay that had every tab knock at once when
 *   the backend restarted. 4401 stops for good.
 * - At most one socket per hook at any time, none after unmount or once
 *   `path` turns null, and no frame reaches the caller after that.
 *
 * Frames are parsed as JSON and handed to `onMessage`; a malformed one is
 * dropped. `send` is a no-op (returns false) while the socket isn't open.
 */
export function useAuthedSocket(path: string | null, onMessage: (data: unknown) => void) {
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage
  const socketRef = useRef<WebSocket | null>(null)
  const [status, setStatus] = useState<SocketStatus>(path ? 'connecting' : 'idle')

  useEffect(() => {
    if (!path) {
      setStatus('idle')
      return
    }
    let socket: WebSocket | null = null
    let timer: number | null = null
    let attempt = 0
    let stopped = false
    let hadOpen = false

    const connect = () => {
      timer = null
      if (stopped) return
      const token = localStorage.getItem('token')
      if (!token) {
        setStatus('idle')
        return
      }
      setStatus(hadOpen ? 'reconnecting' : 'connecting')
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new WebSocket(`${protocol}//${window.location.host}${path}`)
      let openedAt: number | null = null
      socket = ws
      socketRef.current = ws

      ws.onopen = () => {
        openedAt = Date.now()
        hadOpen = true
        setStatus('open')
        ws.send(JSON.stringify({ type: 'auth', token }))
      }
      ws.onmessage = (event) => {
        let data: unknown
        try {
          data = JSON.parse(event.data)
        } catch {
          return // malformed frame: ignore it, keep the socket
        }
        onMessageRef.current(data)
      }
      ws.onerror = () => ws.close()
      ws.onclose = (event) => {
        if (socketRef.current === ws) socketRef.current = null
        if (socket === ws) socket = null
        if (stopped || event.code === CLOSE_UNAUTHORIZED) {
          if (!stopped) setStatus('idle')
          return
        }
        setStatus('reconnecting')
        if (openedAt !== null && Date.now() - openedAt >= STABLE_MS) attempt = 0
        timer = window.setTimeout(connect, reconnectDelay(attempt))
        attempt += 1
      }
    }

    connect()
    return () => {
      stopped = true
      if (timer !== null) window.clearTimeout(timer)
      if (socket) {
        if (socketRef.current === socket) socketRef.current = null
        socket.onmessage = null
        socket.close()
        socket = null
      }
    }
  }, [path])

  const send = useCallback((data: unknown): boolean => {
    const ws = socketRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(data))
    return true
  }, [])

  return { send, status }
}
