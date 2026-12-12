import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, Loader2, Upload, X } from 'lucide-react'
import { mediaApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import Button from './ui/Button'
import { formatBytes } from './ui/Lightbox'

export const MEDIA_ACCEPTED =
  'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime,video/x-msvideo'
export const MEDIA_MAX_BYTES = 100 * 1024 * 1024

interface QueueItem {
  id: number
  file: File
  status: 'queued' | 'uploading' | 'done' | 'error'
  progress: number
  error?: string
}

interface Props {
  selectedEventId?: number
  onUploaded: () => void
}

/**
 * Multi-file media uploader with desktop drag-and-drop and sequential per-file
 * upload progress bars (gentle on a Raspberry Pi generating video thumbnails).
 */
export default function MediaUploadZone({ selectedEventId, onUploaded }: Props) {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)

  const enqueueFiles = async (rawList: FileList | File[]) => {
    const files = Array.from(rawList)
    if (files.length === 0) return

    const batch: QueueItem[] = files.map((file) => {
      const id = ++nextId.current
      if (file.size > MEDIA_MAX_BYTES) {
        return { id, file, status: 'error', progress: 0, error: t('media.fileTooLarge') }
      }
      return { id, file, status: 'queued', progress: 0 }
    })

    setQueue((prev) => [...prev.filter((item) => item.status !== 'done'), ...batch])
    setUploading(true)

    let uploadedAny = false
    for (const item of batch) {
      if (item.status === 'error') continue
      setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', progress: 0 } : q)))
      try {
        await mediaApi.upload(item.file, undefined, selectedEventId, (pct) => {
          setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q)))
        })
        uploadedAny = true
        setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, status: 'done', progress: 100 } : q)))
      } catch (err) {
        const msg = apiErrorMessage(err, t)
        setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: msg } : q)))
      }
    }

    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
    if (uploadedAny) onUploaded()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (uploading) return
    if (e.dataTransfer.files?.length) void enqueueFiles(e.dataTransfer.files)
  }

  return (
    <div className="mb-6 space-y-3">
      <section
        aria-label={t('media.dropTitle')}
        onDragOver={(e) => { e.preventDefault(); if (!uploading) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`border border-dashed px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
          dragging ? 'border-accent bg-accent/10' : 'border-border bg-card/60'
        }`}
      >
        <div className="min-w-0">
          <p className="font-mono-label text-xs text-foreground">{t('media.dropTitle')}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{t('media.dropHint')}</p>
        </div>
        <Button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="flex-shrink-0"
        >
          {uploading ? (
            <><Loader2 size={14} className="animate-spin" /> {t('media.uploading')}</>
          ) : (
            <><Upload size={14} /> {t('media.upload')}</>
          )}
        </Button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={MEDIA_ACCEPTED}
          className="hidden"
          aria-label={t('media.upload')}
          onChange={(e) => {
            if (e.target.files?.length) void enqueueFiles(e.target.files)
          }}
        />
      </section>

      {queue.length > 0 && (
        <div className="border border-border bg-card divide-y divide-border">
          <div className="px-3 py-2 flex items-center justify-between bg-muted/40">
            <span className="font-mono-label text-[10px] text-muted-foreground">
              {t('media.uploadQueueTitle', {
                done: queue.filter((q) => q.status === 'done').length,
                total: queue.length,
              })}
            </span>
            {!uploading && (
              <button
                type="button"
                onClick={() => setQueue([])}
                aria-label={t('common.close')}
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            )}
          </div>
          {queue.map((item) => (
            <div key={item.id} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-foreground">{item.file.name}</span>
                <span className="font-mono text-[10px] text-muted-foreground flex items-center gap-1.5 flex-shrink-0 tabular-nums">
                  <span>{formatBytes(item.file.size)}</span>
                  {item.status === 'uploading' && <span className="text-accent">{item.progress}%</span>}
                  {item.status === 'queued' && <span>{t('media.uploadQueued')}</span>}
                  {item.status === 'done' && <Check size={12} className="text-emerald-400" />}
                  {item.status === 'error' && <AlertTriangle size={12} className="text-red-400" />}
                </span>
              </div>
              {item.status === 'uploading' && (
                <div className="mt-1.5 h-1 w-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-150"
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              )}
              {item.error && (
                <p className="font-mono-label text-[10px] text-red-400 mt-1">{item.error}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
