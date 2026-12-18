import { useEffect, useRef, useState } from 'react'
import { Camera, Send, Upload, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { mediaApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useToast } from '../../contexts/ToastContext'
import Button from '../ui/Button'
import type { MediaItem } from '../../types'

interface FlashLanModalProps {
  eventId?: number
  onClose: () => void
  onUploaded?: (item: MediaItem) => void
}

export default function FlashLanModal({ eventId, onClose, onUploaded }: FlashLanModalProps) {
  const { t } = useTranslation()
  const { push } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [caption, setCaption] = useState('')
  const [progress, setProgress] = useState(0)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file || uploading) return
    setUploading(true)
    setProgress(0)
    try {
      const item = await mediaApi.upload(file, caption.trim() || undefined, eventId, setProgress, true)
      push(t('flashLan.sentSuccess'), 'success')
      onUploaded?.(item)
      onClose()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-background/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('flashLan.modalTitle')}
    >
      <div className="w-full sm:max-w-md bg-card border border-border p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <p className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
              <Camera size={12} /> {t('flashLan.eyebrow')}
            </p>
            <h2 className="text-lg font-black tracking-tight text-foreground mt-0.5">
              {t('flashLan.modalTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center border border-border text-muted-foreground hover:text-foreground"
          >
            <X size={14} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0] ?? null
              setFile(picked)
            }}
          />

          {previewUrl ? (
            <div className="relative border border-accent bg-background overflow-hidden">
              <img src={previewUrl} alt="" className="w-full max-h-64 object-contain bg-black" />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="absolute bottom-2 right-2 px-2.5 py-1.5 bg-background/90 border border-border font-mono-label text-[10px] text-foreground hover:border-accent"
              >
                {t('flashLan.retake')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="w-full min-h-[150px] border border-dashed border-accent/60 bg-accent/5 hover:bg-accent/10 flex flex-col items-center justify-center gap-2 p-6 text-center transition-colors"
            >
              <Upload size={22} className="text-accent" />
              <span className="font-mono-label text-xs text-foreground">{t('flashLan.pickPhoto')}</span>
              <span className="text-xs text-muted-foreground">{t('flashLan.pickHint')}</span>
            </button>
          )}

          <div>
            <label htmlFor="flash-lan-caption" className="block font-mono-label text-[10px] text-muted-foreground mb-1.5">
              {t('flashLan.captionLabel')}
            </label>
            <input
              id="flash-lan-caption"
              type="text"
              maxLength={120}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={t('flashLan.captionPlaceholder')}
              className="w-full bg-background border border-border px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent"
            />
          </div>

          {uploading && (
            <div className="h-1.5 w-full bg-muted overflow-hidden">
              <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={uploading}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!file || uploading}>
              <Send size={13} />
              {uploading ? t('flashLan.sending', { pct: progress }) : t('flashLan.sendToKiosk')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
