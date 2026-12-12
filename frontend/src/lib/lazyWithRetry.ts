import { ComponentType, lazy } from 'react'

const RELOAD_KEY = 'lpm_chunk_reload_at'
const RELOAD_COOLDOWN_MS = 15_000

/**
 * `React.lazy` wrapper that handles post-deploy stale chunk errors gracefully:
 * if a member left LPM open across a release and navigates to a lazy route whose
 * hashed chunk no longer exists on nginx, reload the page once (guarded by a
 * cooldown in `sessionStorage` so a real offline outage never loops).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await factory()
    } catch (err) {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) || '0')
        const now = Date.now()
        if (!last || now - last > RELOAD_COOLDOWN_MS) {
          sessionStorage.setItem(RELOAD_KEY, String(now))
          window.location.reload()
          // Keep Suspense showing its fallback while the browser reloads.
          return await new Promise<never>(() => {})
        }
      } catch {
        // Private browsing / restricted sessionStorage: fall through to ErrorBoundary.
      }
      throw err
    }
  })
}
