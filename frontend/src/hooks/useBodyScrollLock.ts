import { useEffect } from 'react'

// Keep the page behind a full-screen layer still. One count for the whole app:
// the first lock saves the body's overflow, the last release puts it back.
//
// Each modal used to save and restore `document.body.style.overflow` itself.
// Nested, that breaks: React runs a child's effects before its parent's, so a
// parent whose effect re-ran while the child was open (the Souvenirs workshop
// opening its studio, 2026-11-14) saved the child's "hidden" as the page's
// own value, and put it back on close — the page never scrolled again until a
// reload. A counter doesn't care in which order the layers come and go.

let locks = 0
let saved = ''

/** Lock now; the returned function releases this lock (once, however often it's called). */
export function lockBodyScroll(): () => void {
  if (locks === 0) {
    saved = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  locks += 1
  let released = false
  return () => {
    if (released) return
    released = true
    locks -= 1
    if (locks === 0) document.body.style.overflow = saved
  }
}

/** Lock the page's scroll while `active` (default: as long as the component is mounted). */
export function useBodyScrollLock(active = true) {
  useEffect(() => (active ? lockBodyScroll() : undefined), [active])
}
