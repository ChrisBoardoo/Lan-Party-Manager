import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles, X } from 'lucide-react'
import Button from '../ui/Button'

const STORAGE_PREFIX = 'lpm_new_year_seen_'

/** Returns true between January 1 and January 3 (inclusive) in local time. */
export function isNewYearWindow(now: Date = new Date()): boolean {
  return now.getMonth() === 0 && now.getDate() >= 1 && now.getDate() <= 3
}

interface Props {
  onOpenWrapped: (year: number) => void
  /** Optional clock override for deterministic tests. */
  now?: Date
}

/** One-time-per-device New Year greeting banner (Jan 1–3) with lightweight
 *  canvas confetti (respecting prefers-reduced-motion) and a 1-click button to
 *  launch the previous year's Crew Wrapped. */
export default function NewYearBanner({ onOpenWrapped, now }: Props) {
  const { t } = useTranslation()
  const refDate = now ?? new Date()
  const year = refDate.getFullYear()
  const prevYear = year - 1
  const storageKey = `${STORAGE_PREFIX}${year}`

  const [visible, setVisible] = useState(() => {
    if (!isNewYearWindow(refDate)) return false
    try {
      return localStorage.getItem(storageKey) !== '1'
    } catch {
      return false
    }
  })
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const dismiss = () => {
    setVisible(false)
    try {
      localStorage.setItem(storageKey, '1')
    } catch {
      // Storage blocked — dismisses for the current render only.
    }
  }

  useEffect(() => {
    if (!visible) return
    if (typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = canvas.clientWidth || 640
    const H = canvas.clientHeight || 120
    canvas.width = W
    canvas.height = H

    const colors = ['#F5C451', '#FFF3B0', '#FF3D00', '#38BDF8', '#FAFAFA']
    const pieces = Array.from({ length: 42 }, (_, i) => ({
      x: ((i + 0.5) / 42) * W + (Math.random() - 0.5) * 18,
      y: -10 - Math.random() * 60,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 1.1 + Math.random() * 1.8,
      size: 4 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.16,
      color: colors[i % colors.length],
    }))

    let raf = 0
    let frame = 0
    const maxFrames = 160
    const tick = () => {
      frame++
      ctx.clearRect(0, 0, W, H)
      const alpha = frame > 110 ? Math.max(0, 1 - (frame - 110) / 50) : 0.9
      ctx.globalAlpha = alpha
      for (const p of pieces) {
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vrot
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65)
        ctx.restore()
      }
      if (frame < maxFrames) {
        raf = window.requestAnimationFrame(tick)
      } else {
        ctx.clearRect(0, 0, W, H)
      }
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [visible])

  if (!visible) return null

  return (
    <div
      data-testid="new-year-banner"
      className="relative overflow-hidden border border-amber-400/50 bg-gradient-to-r from-amber-500/[0.10] via-card to-accent/[0.08] p-4 sm:p-5 mb-6"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full"
      />
      <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 pr-6 sm:pr-0">
          <p className="font-mono-label text-[10px] text-amber-400 flex items-center gap-1.5">
            <Sparkles size={12} aria-hidden="true" />
            {t('newYear.kicker', { year })}
          </p>
          <p className="text-base sm:text-lg font-black tracking-tight text-foreground mt-0.5">
            {t('newYear.title', { year })}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t('newYear.subtitle', { year, prevYear })}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => {
              dismiss()
              onOpenWrapped(prevYear)
            }}
          >
            <Sparkles size={13} aria-hidden="true" />
            {t('newYear.openWrapped', { prevYear })}
          </Button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('common.close')}
            className="hidden sm:inline-flex items-center justify-center p-1.5 text-muted-foreground hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('common.close')}
          className="sm:hidden absolute top-0 right-0 p-1 text-muted-foreground hover:text-foreground"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
