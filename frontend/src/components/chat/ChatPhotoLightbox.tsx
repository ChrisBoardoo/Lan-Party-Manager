import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'

export interface ChatPhotoItem {
  id: number
  url: string
  username: string
  caption: string
}

interface Props {
  photos: ChatPhotoItem[]
  index: number
  onClose: () => void
}

/**
 * In-app fullscreen photo viewer for Craving Chat images. Replaces opening
 * `target="_blank"` (which kicked PWA users out into Safari/Chrome) with
 * swipeable navigation and a 1-tap download button.
 */
export default function ChatPhotoLightbox({ photos, index, onClose }: Props) {
  const { t } = useTranslation()
  const [cur, setCur] = useState(index)
  const touchStartX = useRef<number | null>(null)
  useBodyScrollLock(true)

  useEffect(() => setCur(index), [index])

  const count = photos.length
  const hasMany = count > 1
  const goPrev = useCallback(() => setCur((c) => (c + count - 1) % count), [count])
  const goNext = useCallback(() => setCur((c) => (c + 1) % count), [count])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (hasMany && e.key === 'ArrowLeft') goPrev()
      else if (hasMany && e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, goPrev, goNext, hasMany])

  const photo = photos[cur]
  if (!photo) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={photo.caption || t('cravingChat.photo')}
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center p-4 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overscroll-contain"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('media.close')}
        onClick={onClose}
        className="absolute inset-0 bg-background/95 cursor-default"
      />

      <div className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-3 sm:top-4 sm:right-4 flex items-center gap-1 z-10">
        <a
          href={photo.url}
          download
          aria-label={t('common.download')}
          title={t('common.download')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
        >
          <Download size={20} strokeWidth={1.5} />
        </a>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('media.close')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
        >
          <X size={22} strokeWidth={1.5} />
        </button>
      </div>

      {hasMany && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label={t('media.prev')}
            className="absolute left-1 sm:left-4 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center bg-background/60 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-colors z-10"
          >
            <ChevronLeft size={24} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label={t('media.next')}
            className="absolute right-1 sm:right-4 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center bg-background/60 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-colors z-10"
          >
            <ChevronRight size={24} strokeWidth={1.5} />
          </button>
        </>
      )}

      <div
        className="relative z-[1] max-w-5xl w-full max-h-[90dvh] flex flex-col"
        onTouchStart={(e) => { touchStartX.current = e.changedTouches[0].clientX }}
        onTouchEnd={(e) => {
          if (touchStartX.current === null || !hasMany) return
          const dx = e.changedTouches[0].clientX - touchStartX.current
          if (Math.abs(dx) > 50) (dx > 0 ? goPrev : goNext)()
          touchStartX.current = null
        }}
      >
        <div className="flex items-center justify-between gap-3 mb-3 pr-20 sm:pr-0">
          <p className="font-mono-label text-accent text-xs truncate">{photo.username}</p>
          {hasMany && (
            <span className="font-mono-label text-muted-foreground text-[10px] shrink-0 tabular-nums">
              {cur + 1} / {count}
            </span>
          )}
        </div>
        <div className="flex-1 flex items-center justify-center overflow-hidden border border-border bg-card">
          <img
            key={photo.id}
            src={photo.url}
            alt={photo.caption || t('cravingChat.photo')}
            className="max-w-full max-h-[75dvh] object-contain"
          />
        </div>
        {photo.caption && (
          <p className="mt-3 text-sm text-foreground break-words">{photo.caption}</p>
        )}
      </div>
    </div>
  )
}
