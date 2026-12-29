import { useEffect, useRef, useState } from 'react'
import { Camera, Check, CheckCircle2, Clock, RotateCcw, ShieldCheck, ThumbsUp, Upload, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { bingoApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { localizeBingoLabel } from '../../lib/bingoLabels'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import Button from '../ui/Button'
import type { BingoCell, EventBingoGrid } from '../../types'

interface BingoCellModalProps {
  cell: BingoCell
  onClose: () => void
  onUpdated: (grid: EventBingoGrid) => void
}

export default function BingoCellModal({ cell, onClose, onUpdated }: BingoCellModalProps) {
  const { t, i18n } = useTranslation()
  const displayLabel = localizeBingoLabel(cell.label, i18n.resolvedLanguage ?? i18n.language ?? 'fr')
  const { user } = useAuth()
  const { push } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [shareToGallery, setShareToGallery] = useState(false)
  const [busy, setBusy] = useState(false)

  const isAdmin = user?.role === 'admin'
  const isClaimer = user?.id === cell.claimed_by

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const next = await bingoApi.claimCell(cell.id, file, note, shareToGallery)
      push(t('bingo.claimedToast'), 'success')
      onUpdated(next)
      onClose()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleVote = async (force = false) => {
    if (busy) return
    setBusy(true)
    try {
      const next = await bingoApi.voteCell(cell.id, force)
      push(force ? t('bingo.validatedToast') : t('bingo.votedToast'), 'success')
      onUpdated(next)
      onClose()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleReject = async () => {
    if (busy) return
    setBusy(true)
    try {
      const next = await bingoApi.rejectCell(cell.id)
      push(t('bingo.rejectedToast'), 'success')
      onUpdated(next)
      onClose()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-background/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={displayLabel}
    >
      <div className="w-full sm:max-w-md bg-card border border-border p-5 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div className="min-w-0">
            <p className="font-mono-label text-[10px] text-accent">
              {t('bingo.cellTag', { index: cell.position + 1 })}
            </p>
            <h2 className="text-base font-black tracking-tight text-foreground mt-0.5 leading-snug">
              {displayLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center border border-border text-muted-foreground hover:text-foreground shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {cell.status === 'open' && (
          <form onSubmit={handleClaim} className="space-y-4">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />

            {previewUrl ? (
              <div className="relative border border-accent bg-black overflow-hidden">
                <img src={previewUrl} alt="" className="w-full max-h-56 object-contain" />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="absolute bottom-2 right-2 px-2.5 py-1.5 bg-background/90 border border-border font-mono-label text-[10px] text-foreground hover:border-accent"
                >
                  {t('bingo.changePhoto')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full min-h-[120px] border border-dashed border-accent/60 bg-accent/5 hover:bg-accent/10 flex flex-col items-center justify-center gap-2 p-4 text-center transition-colors"
              >
                <Camera size={20} className="text-accent" />
                <span className="font-mono-label text-xs text-foreground">{t('bingo.addPhotoProof')}</span>
                <span className="text-xs text-muted-foreground">{t('bingo.photoOptionalHint')}</span>
              </button>
            )}

            <div>
              <label htmlFor="bingo-claim-note" className="block font-mono-label text-[10px] text-muted-foreground mb-1.5">
                {t('bingo.noteLabel')}
              </label>
              <input
                id="bingo-claim-note"
                type="text"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('bingo.notePlaceholder')}
                className="w-full bg-background border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent"
              />
            </div>

            {file && (
              <label className="flex items-start gap-2.5 border border-border bg-background/60 px-3 py-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={shareToGallery}
                  onChange={(e) => setShareToGallery(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span className="text-xs text-muted-foreground leading-snug">
                  <span className="font-semibold text-foreground block">{t('bingo.shareToGalleryLabel')}</span>
                  {t('bingo.shareToGalleryHint')}
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" size="sm" disabled={busy}>
                <Upload size={13} /> {busy ? t('common.saving') : t('bingo.claimButton')}
              </Button>
            </div>
          </form>
        )}

        {cell.status !== 'open' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border border-border bg-background">
              <div className="flex items-center gap-2 min-w-0">
                {cell.status === 'validated' ? (
                  <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                ) : (
                  <Clock size={14} className="text-amber-400 shrink-0" />
                )}
                <span className="font-mono-label text-xs text-foreground truncate">
                  {cell.status === 'validated'
                    ? t('bingo.validatedByCrew', { name: cell.claimed_by_username ?? '?' })
                    : t('bingo.claimedByWaiting', { name: cell.claimed_by_username ?? '?' })}
                </span>
              </div>
              {cell.status === 'pending' && (
                <span className="font-mono-label text-[11px] text-amber-400 shrink-0">
                  {cell.votes_count}/{cell.votes_required}
                </span>
              )}
            </div>

            {cell.media_url && (
              <div className="border border-border bg-black overflow-hidden">
                <img
                  src={cell.media_url}
                  alt={displayLabel}
                  className="w-full max-h-64 object-contain"
                />
              </div>
            )}

            {cell.claimed_note && (
              <p className="text-sm text-foreground border-l-2 border-accent pl-3 py-0.5 italic">
                “{cell.claimed_note}”
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {cell.status === 'pending' && !isClaimer && (
                <Button
                  size="sm"
                  onClick={() => handleVote(false)}
                  disabled={busy || cell.viewer_voted}
                >
                  {cell.viewer_voted ? <Check size={13} /> : <ThumbsUp size={13} />}
                  {cell.viewer_voted ? t('bingo.alreadyVoted') : t('bingo.confirmPeer')}
                </Button>
              )}

              {isAdmin && cell.status === 'pending' && (
                <Button size="sm" variant="outline" onClick={() => handleVote(true)} disabled={busy}>
                  <ShieldCheck size={13} /> {t('bingo.forceValidate')}
                </Button>
              )}

              {isAdmin && (
                <Button size="sm" variant="danger" onClick={handleReject} disabled={busy}>
                  <RotateCcw size={13} /> {cell.status === 'validated' ? t('bingo.resetCell') : t('bingo.rejectClaim')}
                </Button>
              )}

              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
