/** Reconnect timing for the app's WebSockets (F-6 of the 2026-10-20 review).
 *  Before 1.6.0 every socket retried after a fixed 3 s: when the backend
 *  restarted, every open tab knocked at the same instant, then again 3 s
 *  later, for as long as the Pi took to come back. */

export const RECONNECT_MIN_MS = 1_000
export const RECONNECT_MAX_MS = 30_000

/**
 * How long to wait before reconnect attempt `attempt` (0 = the first retry
 * after a drop). The ceiling doubles from 1 s up to 30 s; the wait itself is
 * drawn at random in the upper half of it, [ceiling / 2, ceiling] ("equal
 * jitter"): two tabs that lost the server at the same instant never retry
 * together, and the spread is kept at the 30 s cap too, where a plain
 * "ceiling + jitter, capped" would line every client up again.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const n = Number.isFinite(attempt) ? Math.min(Math.max(0, Math.floor(attempt)), 16) : 0
  const ceiling = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** n)
  const r = Math.min(Math.max(random(), 0), 1)
  return Math.round(ceiling / 2 + r * (ceiling / 2))
}
