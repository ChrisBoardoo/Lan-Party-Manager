import { createContext, useCallback, useMemo, useRef, useState, ReactNode } from 'react'
import { ActivityLogEntry } from '../types'
import { useAuthedSocket } from '../hooks/useAuthedSocket'
import { useAuth } from './AuthContext'

export type ActivityListener = (items: ActivityLogEntry[]) => void

interface ActivityFeedContextType {
  /** Start receiving new feed entries (newest first); returns the unsubscribe. */
  subscribe: (listener: ActivityListener) => () => void
}

export const ActivityFeedContext = createContext<ActivityFeedContextType | null>(null)

const ACTIVITY_WS_PATH = '/api/activity/ws'

function isActivityFrame(data: unknown): data is { type: 'activity'; items: ActivityLogEntry[] } {
  if (!data || typeof data !== 'object') return false
  const frame = data as { type?: unknown; items?: unknown }
  return frame.type === 'activity' && Array.isArray(frame.items) && frame.items.length > 0
}

/**
 * The tab's one `WS /api/activity/ws` (F-6 of the 2026-10-20 review). The Hub
 * and the trophy vote modal (mounted in every page's layout) used to open a
 * socket each — two per tab, each costing the server a query every 2 s. Both
 * now subscribe here through useActivityFeed, and the socket is open while
 * someone is logged in and at least one subscriber is mounted: no socket on a
 * page that doesn't listen, one socket however many do.
 *
 * Mounted once above the routes, inside AuthProvider: the page layout remounts
 * on every route change, and the socket now survives it instead of closing and
 * reopening each time.
 */
export function ActivityFeedProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const listenersRef = useRef(new Set<ActivityListener>())
  const [subscribers, setSubscribers] = useState(0)

  const subscribe = useCallback((listener: ActivityListener) => {
    listenersRef.current.add(listener)
    setSubscribers(listenersRef.current.size)
    return () => {
      listenersRef.current.delete(listener)
      setSubscribers(listenersRef.current.size)
    }
  }, [])

  useAuthedSocket(user && subscribers > 0 ? ACTIVITY_WS_PATH : null, (data) => {
    if (!isActivityFrame(data)) return
    // The backend sends the new batch oldest-first; the feed itself is
    // newest-first (see router_activity.py's list_activity ordering).
    const items = [...data.items].reverse()
    // A copy: a listener may unsubscribe (or another subscribe) as it runs.
    for (const listener of Array.from(listenersRef.current)) listener(items)
  })

  const value = useMemo(() => ({ subscribe }), [subscribe])
  return <ActivityFeedContext.Provider value={value}>{children}</ActivityFeedContext.Provider>
}
