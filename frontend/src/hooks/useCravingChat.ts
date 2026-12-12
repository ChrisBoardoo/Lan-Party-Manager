import { useCallback, useRef } from 'react'
import { ChatMessage, PinnedMessage } from '../types'
import { useAuthedSocket, type SocketStatus } from './useAuthedSocket'

export interface TypingEvent {
  user_id: number
  username: string
}

interface Handlers {
  onMessages: (items: ChatMessage[]) => void
  /** Ephemeral, never persisted — see backend/router_chat.py's
   *  _receive_loop/_broadcast. Fired whenever another attendee's client
   *  pings "I'm typing"; the caller owns expiring it after a short timeout,
   *  since no "stopped typing" frame is ever sent. */
  onTyping: (event: TypingEvent) => void
  /** Fired whenever the thread's pinned message changes (pin, unpin, or a
   *  different message getting pinned) — including for the admin who made
   *  the change themselves, so there's no separate "optimistic" path to
   *  keep in sync with this one. */
  onPinned: (message: PinnedMessage | null) => void
  /** Messages deleted by their author since the last tick (lot 1, point 7). */
  onDeleted?: (ids: number[]) => void
}

/**
 * Live push for the Craving Chat's continuous thread via `WS /api/chat/ws` —
 * same "poll every 2s, only push new rows" shape as the activity feed
 * (backend/router_activity.py), just for the chat's one thread instead
 * of the global feed. The connection itself (first-frame auth, reconnect with
 * backoff, one socket at a time) is useAuthedSocket's. Falls back to doing
 * nothing on failure — the chat just stays at whatever the initial REST fetch
 * loaded — and keeps retrying rather than giving up (the backend closes the
 * socket outright while the chat is switched off, so a refused caller backs
 * off to a retry every 15–30 s instead of erroring loudly).
 *
 * Also the one place this app sends anything *up* a WebSocket rather than
 * only receiving — `sendTyping()` pings the backend, which relays it to
 * every other currently-connected client in the room (see router_chat.py's
 * _receive_loop). Best-effort: silently a no-op while the socket is down or
 * still connecting, same as every other transient failure mode here.
 */
export function useCravingChat(enabled: boolean, handlers: Handlers) {
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers

  const { send, status } = useAuthedSocket(enabled ? '/api/chat/ws' : null, (frame) => {
    if (!frame || typeof frame !== 'object') return
    const data = frame as { type?: unknown; items?: unknown; user_id?: unknown; username?: unknown; message?: unknown }
    if (data.type === 'messages' && Array.isArray(data.items) && data.items.length) {
      handlersRef.current.onMessages(data.items as ChatMessage[])
    } else if (data.type === 'typing' && typeof data.user_id === 'number') {
      handlersRef.current.onTyping({ user_id: data.user_id, username: String(data.username ?? '') })
    } else if (data.type === 'deleted' && Array.isArray((data as { ids?: unknown }).ids)) {
      handlersRef.current.onDeleted?.((data as { ids: number[] }).ids)
    } else if (data.type === 'pinned') {
      handlersRef.current.onPinned((data.message as PinnedMessage | null | undefined) ?? null)
    }
  })

  const sendTyping = useCallback(() => {
    send({ type: 'typing' })
  }, [send])

  return { sendTyping, status }
}

export type { SocketStatus }
