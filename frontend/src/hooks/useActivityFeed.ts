import { useContext, useEffect, useRef } from 'react'
import { ActivityLogEntry } from '../types'
import { ActivityFeedContext } from '../contexts/ActivityFeedContext'

/**
 * Live push for the Hub activity feed via `WS /api/activity/ws`, instead of
 * each open tab silently going stale until the next full page load (the
 * desktop app's own 30s poll is separate, see `desktopapp/src-tauri/src/main.rs`).
 * `onNewItems` gets each new batch, newest first, while `enabled`.
 *
 * Every caller shares the tab's single socket, owned by ActivityFeedProvider
 * (contexts/ActivityFeedContext.tsx), which reconnects with backoff after a
 * drop. On failure the feed just stays at whatever the initial REST fetch
 * loaded. Outside the provider (a component test) there is simply no live feed.
 */
export function useActivityFeed(enabled: boolean, onNewItems: (items: ActivityLogEntry[]) => void) {
  const feed = useContext(ActivityFeedContext)
  const onNewItemsRef = useRef(onNewItems)
  onNewItemsRef.current = onNewItems

  useEffect(() => {
    if (!enabled || !feed) return
    return feed.subscribe((items) => onNewItemsRef.current(items))
  }, [enabled, feed])
}
