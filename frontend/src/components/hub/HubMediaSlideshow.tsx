import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Expand, Pause, Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { MediaItem } from '../../types'

interface HubMediaSlideshowProps {
  items: MediaItem[]
  onOpenViewer: (index: number) => void
}

const SLIDE_INTERVAL_MS = 6500

/**
 * Ultra-smooth GPU-composited photo slideshow for the Hub (1.9.0-rc1 Jalon 1.3):
 * crossfades recent crew photos with a slow Ken Burns pan/zoom, pauses on hover/tap,
 * respects `prefers-reduced-motion`, and opens the full Lightbox on click.
 */
export default function HubMediaSlideshow({ items, onOpenViewer }: HubMediaSlideshowProps) {
  const { t } = useTranslation()
  const photos = useMemo(
    () =>
      items
        .map((item, originalIndex) => ({ item, originalIndex }))
        .filter(({ item }) => item.file_type === 'image'),
    [items],
  )

  const [activeIdx, setActiveIdx] = useState(0)
  const [paused, setPaused] = useState(false)
  const [hovered, setHovered] = useState(false)

  const safeIdx = photos.length > 0 ? activeIdx % photos.length : 0
  const isPaused = paused || hovered || photos.length <= 1

  useEffect(() => {
    if (isPaused) return
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % photos.length)
    }, SLIDE_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [isPaused, photos.length])

  if (photos.length === 0) return null

  const current = photos[safeIdx]
  const step = (delta: number) => {
    setActiveIdx((prev) => (prev + delta + photos.length) % photos.length)
  }

  return (
    <div
      className="relative border border-border bg-black overflow-hidden mb-3 group select-none"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-roledescription="carousel"
      aria-label={t('dashboard.mediaSlideshowLabel')}
    >
      <div className="relative w-full aspect-[16/9] sm:aspect-[21/9] max-h-[340px] overflow-hidden bg-black">
        {photos.map(({ item, originalIndex }, idx) => {
          const isActive = idx === safeIdx
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenViewer(originalIndex)}
              aria-hidden={!isActive}
              tabIndex={isActive ? 0 : -1}
              className={`absolute inset-0 w-full h-full transition-opacity duration-1000 ease-in-out motion-reduce:transition-none focus:outline-none ${
                isActive ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              <img
                src={item.url}
                alt={item.caption || item.original_name}
                loading={idx === 0 ? 'eager' : 'lazy'}
                decoding="async"
                className={`w-full h-full object-cover ${isActive ? 'lpm-kenburns' : ''}`}
              />
            </button>
          )
        })}

        {/* Cinematic vignette + metadata footer */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/45 to-transparent z-20" />

        <div className="absolute inset-x-0 bottom-0 z-30 p-3 sm:p-4 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono-label text-[10px] text-accent">
              {current.item.uploader?.username} · {safeIdx + 1}/{photos.length}
            </p>
            {current.item.caption && (
              <p className="text-xs sm:text-sm font-bold text-white truncate mt-0.5 max-w-xl">
                {current.item.caption}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => step(-1)}
                  aria-label={t('common.previous')}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center border border-white/20 bg-black/65 text-white/80 hover:text-white hover:border-accent transition-colors"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  aria-label={paused ? t('dashboard.slideshowPlay') : t('dashboard.slideshowPause')}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center border border-white/20 bg-black/65 text-white/80 hover:text-white hover:border-accent transition-colors"
                >
                  {paused ? <Play size={12} /> : <Pause size={12} />}
                </button>
                <button
                  type="button"
                  onClick={() => step(1)}
                  aria-label={t('common.next')}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center border border-white/20 bg-black/65 text-white/80 hover:text-white hover:border-accent transition-colors"
                >
                  <ChevronRight size={14} />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onOpenViewer(current.originalIndex)}
              aria-label={t('dashboard.slideshowExpand')}
              title={t('dashboard.slideshowExpand')}
              className="min-h-[32px] min-w-[32px] flex items-center justify-center border border-white/20 bg-black/65 text-white/80 hover:text-accent hover:border-accent transition-colors"
            >
              <Expand size={12} />
            </button>
          </div>
        </div>

        {/* Thin #FF3D00 progress rail */}
        {photos.length > 1 && (
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/15 z-30">
            <div
              key={`${current.item.id}-${isPaused ? 'p' : 'r'}`}
              className={`h-full bg-accent ${isPaused ? 'w-0' : 'lpm-slide-progress'}`}
              style={{ animationDuration: `${SLIDE_INTERVAL_MS}ms` }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
