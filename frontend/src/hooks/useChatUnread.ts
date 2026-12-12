import { useEffect, useState } from 'react'
import { chatApi } from '../lib/api'

/** Fired by the chat (CravingChatSection) when it marks messages read, with
 *  the new unread count as `detail`: the badge follows at once. */
export const CHAT_READ_EVENT = 'lpm-chat-read'
const POLL_MS = 60_000

/** The chat's unread count for the Navbar badge (lot 2, backend
 *  GET /chat/unread): read at mount, then every minute while the tab is in
 *  front, and right away when the chat marks messages read. 0 while off. */
export function useChatUnread(enabled: boolean): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) {
      setCount(0)
      return
    }
    let stale = false
    const load = () => {
      if (document.visibilityState !== 'visible') return
      // A badge: if the read fails, it hides until the next minute's try.
      chatApi.getUnread().then((u) => { if (!stale) setCount(u.count) }).catch(() => { if (!stale) setCount(0) })
    }
    load()
    const timer = window.setInterval(load, POLL_MS)
    const onRead = (e: Event) => {
      const n = (e as CustomEvent<number>).detail
      if (typeof n === 'number') setCount(n)
      else load()
    }
    window.addEventListener(CHAT_READ_EVENT, onRead)
    return () => {
      stale = true
      window.clearInterval(timer)
      window.removeEventListener(CHAT_READ_EVENT, onRead)
    }
  }, [enabled])
  return count
}
