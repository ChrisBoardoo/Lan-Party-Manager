import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LanEvent, MediaItem } from '../../types'
import { formatDate } from '../../lib/formatDate'
import { mediaApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useToast } from '../../contexts/ToastContext'
import { useAuth } from '../../contexts/AuthContext'
import MediaReactions from '../MediaReactions'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { X, ChevronLeft, ChevronRight, Pencil, Check, Download, Trash2 } from 'lucide-react'

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Fullscreen media viewer / slideshow.
 * Pass the list of items and the index that was clicked; when the list has more
 * than one item, prev/next arrows, keyboard ←/→ and touch-swipe are enabled.
 *
 * This is also where reacting and editing live. The gallery cards deliberately
 * carry only a read-only count: their hover overlay is pointer-events-none so it
 * can't swallow the click that opens this viewer, and putting buttons there
 * would fight that.
 */
export default function Lightbox({
  items,
  index,
  onClose,
  onItemUpdated,
  onDelete,
  canDelete,
  events,
}: {
  items: MediaItem[]
  index: number
  onClose: () => void
  /** Called with the updated item after a reaction/caption/re-tag, so the
   *  caller can keep its own list in sync. Omit for read-only surfaces. */
  onItemUpdated?: (item: MediaItem) => void
  /** Optional delete action shown in the top bar for items where canDelete returns true. */
  onDelete?: (item: MediaItem) => void
  canDelete?: (item: MediaItem) => boolean
  /** Enables re-tagging an item's event. Omit to hide that control. */
  events?: LanEvent[]
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { user } = useAuth()
  const [cur, setCur] = useState(index)
  const [editingCaption, setEditingCaption] = useState(false)
  const [draftCaption, setDraftCaption] = useState('')
  const [saving, setSaving] = useState(false)
  const touchStartX = useRef<number | null>(null)
  useBodyScrollLock(true)

  // Re-seed when the caller opens the viewer at a different item.
  useEffect(() => setCur(index), [index])

  const count = items.length
  const hasMany = count > 1

  const goPrev = useCallback(() => setCur((c) => (c + count - 1) % count), [count])
  const goNext = useCallback(() => setCur((c) => (c + 1) % count), [count])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Do not hijack Escape / Left / Right while editing a caption or focused in a form field.
      const tag = (e.target as HTMLElement | null)?.tagName
      if (editingCaption || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'Escape') onClose()
      else if (hasMany && e.key === 'ArrowLeft') goPrev()
      else if (hasMany && e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, goPrev, goNext, hasMany, editingCaption])

  // Leave edit mode when navigating away, so a half-typed caption can't land on
  // the wrong photo.
  useEffect(() => setEditingCaption(false), [cur])

  const item = items[cur]
  if (!item) return null

  const canEdit = !!user && (user.role === 'admin' || user.id === item.uploaded_by)

  const saveCaption = async () => {
    setSaving(true)
    try {
      const trimmed = draftCaption.trim()
      onItemUpdated?.(await mediaApi.update(item.id, { caption: trimmed || null }))
      setEditingCaption(false)
    } catch (e) {
      // The caption stays in edit mode with what was typed.
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const retag = async (value: string) => {
    setSaving(true)
    try {
      onItemUpdated?.(await mediaApi.update(item.id, { event_id: value ? Number(value) : null }))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.changedTouches[0].clientX
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || !hasMany) return
    const dx = e.changedTouches[0].clientX - touchStartX.current
    if (Math.abs(dx) > 50) (dx > 0 ? goPrev : goNext)()
    touchStartX.current = null
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.original_name}
      className="fixed inset-0 bg-background/95 z-50 flex flex-col items-center justify-center p-4 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overscroll-contain"
      onClick={onClose}
    >
      {/* Top-right actions: delete (if allowed) + download + close (44px tap targets) */}
      <div className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-3 sm:top-4 sm:right-4 flex items-center gap-1 z-10">
        {onDelete && (!canDelete || canDelete(item)) && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDelete(item) }}
            aria-label={t('common.delete')}
            title={t('common.delete')}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground hover:text-red-400 transition-colors"
          >
            <Trash2 size={19} strokeWidth={1.5} />
          </button>
        )}
        <a
          href={item.url}
          download={item.original_name}
          onClick={(e) => e.stopPropagation()}
          aria-label={t('common.download')}
          title={t('common.download')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
        >
          <Download size={20} strokeWidth={1.5} />
        </a>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClose() }}
          aria-label={t('media.close')}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
        >
          <X size={22} strokeWidth={1.5} />
        </button>
      </div>

      {/* Prev / Next arrows */}
      {hasMany && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); goPrev() }}
            aria-label={t('media.prev')}
            className="absolute left-1 sm:left-4 top-1/2 -translate-y-1/2 p-2 sm:p-3 bg-background/60 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-colors z-10"
          >
            <ChevronLeft size={24} strokeWidth={1.5} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); goNext() }}
            aria-label={t('media.next')}
            className="absolute right-1 sm:right-4 top-1/2 -translate-y-1/2 p-2 sm:p-3 bg-background/60 border border-border text-muted-foreground hover:text-accent hover:border-accent transition-colors z-10"
          >
            <ChevronRight size={24} strokeWidth={1.5} />
          </button>
        </>
      )}

      <div
        className="relative max-w-5xl w-full max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div className="flex items-center justify-between mb-3 gap-3 pr-20 sm:pr-0">
          <div className="min-w-0">
            <p className="font-mono-label text-foreground text-sm truncate">{item.original_name}</p>
            <p className="font-mono-label text-muted-foreground text-[10px] truncate">
              {t('media.by')} {item.uploader.username} · {formatDate(item.created_at)} · {formatBytes(item.file_size)}
            </p>
          </div>
          {hasMany && (
            <span className="font-mono-label text-muted-foreground text-[10px] shrink-0 tabular-nums">
              {cur + 1} / {count}
            </span>
          )}
        </div>

        <div className="flex-1 flex items-center justify-center overflow-hidden border border-border bg-card">
          {item.file_type === 'image' ? (
            // key forces a fresh element per item so the browser doesn't reuse
            // the previous frame while the next image loads.
            <img
              key={item.id}
              src={item.url}
              alt={item.original_name}
              className="max-w-full max-h-[70dvh] sm:max-h-[75dvh] object-contain"
            />
          ) : (
            // key remounts the <video> on navigation so the previous clip stops
            // and the new one autoplays from the start.
            <video
              key={item.id}
              src={item.url}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-[70dvh] sm:max-h-[75dvh]"
            />
          )}
        </div>

        {/* Caption — editable in place by its uploader or an admin. */}
        <div className="mt-3 flex items-start gap-2">
          {editingCaption ? (
            <>
              <input
                autoFocus
                value={draftCaption}
                onChange={(e) => setDraftCaption(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveCaption()
                  if (e.key === 'Escape') setEditingCaption(false)
                }}
                maxLength={500}
                placeholder={t('media.captionPlaceholder')}
                className="flex-1 bg-input border border-border px-3 py-1.5 text-base sm:text-sm text-foreground focus:border-accent outline-none"
              />
              <button
                onClick={saveCaption}
                disabled={saving}
                aria-label={t('media.captionSave')}
                className="p-2 text-muted-foreground hover:text-accent transition-colors disabled:opacity-50"
              >
                <Check size={16} strokeWidth={1.5} />
              </button>
            </>
          ) : (
            <>
              <p className="flex-1 font-mono-label text-muted-foreground text-sm">
                {item.caption || (canEdit ? t('media.noCaption') : '')}
              </p>
              {canEdit && onItemUpdated && (
                <button
                  onClick={() => { setDraftCaption(item.caption ?? ''); setEditingCaption(true) }}
                  aria-label={t('media.captionEdit')}
                  className="p-1 text-muted-foreground hover:text-accent transition-colors"
                >
                  <Pencil size={14} strokeWidth={1.5} />
                </button>
              )}
            </>
          )}
        </div>

        {/* Reactions — the crew's vote, and what "best of" is derived from. */}
        {onItemUpdated && (
          <div className="mt-3">
            <MediaReactions item={item} onChange={onItemUpdated} />
          </div>
        )}

        {/* Re-tagging: media event_id is nullable and uploads inherit whatever
            filter was selected, so plenty of photos end up tied to no event and
            invisible to that event's recap. This is how they get put right. */}
        {canEdit && onItemUpdated && events && events.length > 0 && (
          <div className="mt-3 flex items-center gap-2">
            <label className="font-mono-label text-muted-foreground text-[10px]">
              {t('media.eventTag')}
            </label>
            <select
              value={item.event_id ?? ''}
              onChange={(e) => retag(e.target.value)}
              disabled={saving}
              className="bg-input border border-border px-2 py-1 text-xs text-foreground focus:border-accent outline-none disabled:opacity-50"
            >
              <option value="">{t('media.noEvent')}</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  )
}
