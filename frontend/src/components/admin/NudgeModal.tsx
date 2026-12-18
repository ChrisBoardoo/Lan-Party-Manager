import { useEffect, useState } from 'react'
import { AlertTriangle, Mail, Send, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usersApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { formatDate } from '../../lib/formatDate'
import { useToast } from '../../contexts/ToastContext'
import Button from '../ui/Button'
import type { NudgePreview } from '../../types'

interface NudgeModalProps {
  userId: number
  username: string
  onClose: () => void
  onSent?: (sentAt: string) => void
}

/** Admin FOMO re-engagement email preview & send modal (1.9.0-rc1 Jalon 1.7). */
export default function NudgeModal({ userId, username, onClose, onSent }: NudgeModalProps) {
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const defaultLang: 'fr' | 'en' = (i18n.resolvedLanguage ?? i18n.language).startsWith('fr') ? 'fr' : 'en'
  const [lang, setLang] = useState<'fr' | 'en'>(defaultLang)
  const [customNote, setCustomNote] = useState('')
  const [force, setForce] = useState(false)
  const [preview, setPreview] = useState<NudgePreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [debouncedNote, setDebouncedNote] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedNote(customNote), 220)
    return () => window.clearTimeout(timer)
  }, [customNote])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    usersApi
      .nudgePreview(userId, lang, debouncedNote)
      .then((data) => {
        if (!cancelled) {
          setPreview(data)
          setError(null)
        }
      })
      .catch((e) => {
        if (!cancelled) setError(apiErrorMessage(e, t))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [userId, lang, debouncedNote, t])

  const handleSend = async () => {
    if (sending || !preview?.smtp_configured) return
    setSending(true)
    try {
      const res = await usersApi.sendNudge(userId, {
        lang,
        custom_note: customNote.trim() || undefined,
        force,
      })
      push(t('nudge.sentToast', { username }), 'success')
      onSent?.(res.last_nudge_email_at)
      onClose()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-background/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('nudge.title', { username })}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full sm:max-w-xl bg-card border border-border p-5 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <p className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
              <Mail size={12} /> {t('nudge.badge')}
            </p>
            <h2 className="text-base font-black tracking-tight text-foreground mt-0.5">
              {t('nudge.title', { username })}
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(['fr', 'en'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-3 py-1 border font-mono-label text-[10px] uppercase transition-colors ${
                  lang === code
                    ? 'border-accent bg-accent text-accent-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                {code}
              </button>
            ))}
          </div>
          {preview && (
            <span className="font-mono-label text-[10px] text-muted-foreground">
              {t('nudge.inactiveDays', { days: preview.days_inactive })}
            </span>
          )}
        </div>

        <div>
          <label htmlFor="nudge-note" className="block font-mono-label text-[10px] text-muted-foreground mb-1.5">
            {t('nudge.customNoteLabel')}
          </label>
          <textarea
            id="nudge-note"
            rows={2}
            maxLength={400}
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder={t('nudge.customNotePlaceholder')}
            className="w-full bg-background border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent"
          />
        </div>

        {error && (
          <div className="border border-red-900/60 bg-red-950/20 p-3 text-xs text-red-400">
            {error}
          </div>
        )}

        {preview && !preview.smtp_configured && (
          <div className="border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2 text-xs text-amber-300">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>{t('nudge.smtpMissing')}</span>
          </div>
        )}

        {preview?.cooldown_active && (
          <div className="border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-300">
            <p>
              {t('nudge.cooldownWarning', {
                date: preview.last_nudge_email_at ? formatDate(preview.last_nudge_email_at) : '',
              })}
            </p>
            <label className="flex items-center gap-2 cursor-pointer text-foreground">
              <input
                type="checkbox"
                checked={force}
                onChange={(e) => setForce(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>{t('nudge.forceSend')}</span>
            </label>
          </div>
        )}

        <div className="border border-border bg-background p-4 space-y-2 min-h-[220px] flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono-label text-[10px] text-accent">
              {t('nudge.previewHeader')}
            </p>
            {loading && preview && (
              <span className="font-mono-label text-[9px] text-muted-foreground animate-pulse">
                {t('common.loading')}
              </span>
            )}
          </div>
          {loading && !preview ? (
            <p className="font-mono-label text-xs text-muted-foreground animate-pulse py-6">
              {t('common.loading')}
            </p>
          ) : preview ? (
            <div className={`space-y-2 flex-1 transition-opacity duration-150 ${loading ? 'opacity-60' : 'opacity-100'}`}>
              <p className="text-xs font-bold text-foreground border-b border-border pb-2">
                {t('nudge.subjectLabel')}: <span className="font-normal">{preview.subject}</span>
              </p>
              <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-sans leading-relaxed max-h-56 overflow-y-auto">
                {preview.plain_body}
              </pre>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={sending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSend}
            disabled={
              sending ||
              !preview ||
              !preview.smtp_configured ||
              (preview.cooldown_active && !force)
            }
          >
            <Send size={13} /> {sending ? t('common.saving') : t('nudge.sendButton')}
          </Button>
        </div>
      </div>
    </div>
  )
}
