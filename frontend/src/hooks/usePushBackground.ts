import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { listenForPushNavigation, syncPushSubscription } from '../lib/push'

/**
 * The app-wide half of Web Push (lib/push.ts), mounted once in AppRoutes:
 * - a tapped notification takes the open app to its screen (sw.js asks, this
 *   answers with react-router, no reload);
 * - once per launch, a signed-in member's device subscription is sent again
 *   while the admin has push on, so a subscription the browser rotated still
 *   reaches the server.
 */
export function usePushBackground(userId: number | null, pushEnabled: boolean) {
  const navigate = useNavigate()
  // navigate changes identity with the location: keep one listener for the
  // app's lifetime and let it read the latest.
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate

  useEffect(() => listenForPushNavigation((path) => navigateRef.current(path)), [])

  useEffect(() => {
    if (!userId || !pushEnabled) return
    syncPushSubscription(userId).catch((e) => {
      // Background: the member sees the device's real state on the Profile
      // card, which reads it again.
      console.warn('[push] subscription sync failed', e)
    })
  }, [userId, pushEnabled])
}
