// Games › What do we play? › Pick randomly (CrossWax, 2026-11-27): one game
// drawn among those the whole group owns, after a reel of names that slows
// down for 2–3 s (components/games/GameDraw.tsx). Drawn in the browser and
// seen only by whoever draws: nothing is sent or stored.

/** Names the reel passes, the winner last: the strip's size whatever the
 *  pool (a library of 300 games still makes 28 rows). */
export const REEL_LENGTH = 28
/** How long the reel turns before it stops. */
export const DRAW_MS = 2600

/** A uniform integer in [0, n), from the browser's crypto. Values past the
 *  last whole multiple of n are drawn again, so no game is likelier than
 *  another. `fill` is injectable for tests. */
export function randomIndex(n: number, fill: (a: Uint32Array) => Uint32Array = (a) => crypto.getRandomValues(a)): number {
  if (!Number.isInteger(n) || n <= 0) throw new RangeError(`randomIndex: ${n}`)
  const limit = Math.floor(0x1_0000_0000 / n) * n
  const buf = new Uint32Array(1)
  for (;;) {
    fill(buf)
    if (buf[0] < limit) return buf[0] % n
  }
}

/** "Reduce motion" is on: no reel, and the tab jumps instead of gliding. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** The names the reel shows, in order, ending on the winner. Two neighbours
 *  are never the same game while the pool has more than one, so the strip
 *  visibly moves: it's built backwards from the winner, each name picked
 *  unlike the one after it. `pick` is injectable for tests. */
export function reel<T>(pool: readonly T[], winner: T, length = REEL_LENGTH, pick: (n: number) => number = randomIndex): T[] {
  const out: T[] = new Array(Math.max(1, length))
  out[out.length - 1] = winner
  for (let i = out.length - 2; i >= 0; i--) {
    let item = pool[pick(pool.length)]
    if (pool.length > 1 && item === out[i + 1]) item = pool[(pool.indexOf(item) + 1) % pool.length]
    out[i] = item
  }
  return out
}
