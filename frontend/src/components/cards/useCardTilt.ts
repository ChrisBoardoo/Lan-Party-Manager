import { useRef } from 'react'

// The pointer's light and tilt on a card (crew or Souvenir): the card follows
// the mouse — and a finger, where the page doesn't scroll — through the
// --lpm-mx / --lpm-my / --lpm-rx / --lpm-ry variables index.css reads.

const TILT_DEG = 14

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function useCardTilt(interactive: boolean) {
  const ref = useRef<HTMLDivElement>(null)

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el || !interactive || reducedMotion()) return
    const r = el.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    el.style.setProperty('--lpm-mx', `${(x * 100).toFixed(1)}%`)
    el.style.setProperty('--lpm-my', `${(y * 100).toFixed(1)}%`)
    el.style.setProperty('--lpm-rx', `${((0.5 - y) * TILT_DEG).toFixed(2)}deg`)
    el.style.setProperty('--lpm-ry', `${((x - 0.5) * TILT_DEG).toFixed(2)}deg`)
    el.dataset.active = 'true'
  }

  const leave = () => {
    const el = ref.current
    if (!el) return
    for (const v of ['--lpm-mx', '--lpm-my', '--lpm-rx', '--lpm-ry']) el.style.removeProperty(v)
    el.dataset.active = 'false'
  }

  return { ref, move, leave }
}
