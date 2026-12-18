import { useEffect, useState } from 'react'
import { CalendarDays, CalendarPlus, Download, ExternalLink as ExternalLinkIcon, MapPin, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ExternalLink from './ExternalLink'
import { isEmbeddedInDesktop } from '../../lib/desktopBridge'
import { formatDate, parseUtc } from '../../lib/formatDate'
import { apiErrorMessage } from '../../lib/apiError'
import { useToast } from '../../contexts/ToastContext'

export type CalendarTiming =
  | { allDay: true; startDate: string; endDate: string }
  | { allDay: false; startIso: string; durationHours?: number }

export interface AddToCalendarModalProps {
  title: string
  timing: CalendarTiming
  location?: string | null
  description?: string | null
  url?: string
  onDownloadIcs: () => Promise<void>
  onClose: () => void
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

function fmtGoogleUtc(dt: Date): string {
  return dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

export function buildGoogleCalendarUrl(opts: {
  title: string
  timing: CalendarTiming
  location?: string | null
  description?: string | null
  url?: string
}): string {
  const detailsParts = [opts.description?.trim(), opts.url?.trim()].filter(Boolean)
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: opts.title,
  })
  if (opts.timing.allDay) {
    const start = opts.timing.startDate.replace(/-/g, '')
    const endExcl = addDaysIso(opts.timing.endDate, 1).replace(/-/g, '')
    params.set('dates', `${start}/${endExcl}`)
  } else {
    const startDt = parseUtc(opts.timing.startIso)
    const endDt = new Date(startDt.getTime() + (opts.timing.durationHours ?? 2) * 3600_000)
    params.set('dates', `${fmtGoogleUtc(startDt)}/${fmtGoogleUtc(endDt)}`)
  }
  if (opts.location?.trim()) params.set('location', opts.location.trim())
  if (detailsParts.length > 0) params.set('details', detailsParts.join('\n\n'))
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export function buildOutlookCalendarUrl(opts: {
  title: string
  timing: CalendarTiming
  location?: string | null
  description?: string | null
  url?: string
}): string {
  const bodyParts = [opts.description?.trim(), opts.url?.trim()].filter(Boolean)
  const params = new URLSearchParams({
    rru: 'addevent',
    subject: opts.title,
  })
  if (opts.timing.allDay) {
    params.set('allday', 'true')
    params.set('startdt', opts.timing.startDate)
    params.set('enddt', addDaysIso(opts.timing.endDate, 1))
  } else {
    const startDt = parseUtc(opts.timing.startIso)
    const endDt = new Date(startDt.getTime() + (opts.timing.durationHours ?? 2) * 3600_000)
    params.set('startdt', startDt.toISOString())
    params.set('enddt', endDt.toISOString())
  }
  if (opts.location?.trim()) params.set('location', opts.location.trim())
  if (bodyParts.length > 0) params.set('body', bodyParts.join('\n\n'))
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`
}

/** Confirmation & provider picker modal for adding a LAN or WAN Warmup to any calendar
 *  (works on Web, Mobile PWA, and LPM Desktop via ExternalLink). */
export default function AddToCalendarModal({
  title,
  timing,
  location,
  description,
  url,
  onDownloadIcs,
  onClose,
}: AddToCalendarModalProps) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [downloading, setDownloading] = useState(false)
  const inDesktop = isEmbeddedInDesktop()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const googleUrl = buildGoogleCalendarUrl({ title, timing, location, description, url })
  const outlookUrl = buildOutlookCalendarUrl({ title, timing, location, description, url })

  const whenLabel = timing.allDay
    ? `${formatDate(timing.startDate)} → ${formatDate(timing.endDate)}`
    : (() => {
        const d = parseUtc(timing.startIso)
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        return `${formatDate(timing.startIso)} · ${hh}:${mm} (${timing.durationHours ?? 2}h)`
      })()

  const handleIcs = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      await onDownloadIcs()
      push(t('calendar.icsDownloaded'), 'success')
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-background/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('calendar.modalTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full sm:max-w-md bg-card border border-border p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div className="min-w-0">
            <p className="font-mono-label text-[10px] text-accent flex items-center gap-1.5">
              <CalendarPlus size={12} /> {t('calendar.modalTitle')}
            </p>
            <h2 className="text-base font-black tracking-tight text-foreground mt-0.5 truncate">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center border border-border text-muted-foreground hover:text-foreground hover:border-accent shrink-0 transition-colors"
          >
            <X size={14} />
          </button>
        </div>

        <div className="border border-border bg-background/60 p-3.5 space-y-1.5 text-xs">
          <p className="flex items-center gap-2 text-foreground font-semibold">
            <CalendarDays size={13} className="text-accent shrink-0" />
            <span>{whenLabel}</span>
          </p>
          {location && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <MapPin size={13} className="text-accent shrink-0" />
              <span className="truncate">{location}</span>
            </p>
          )}
        </div>

        <div className="space-y-2">
          <ExternalLink
            href={googleUrl}
            className="w-full min-h-[42px] px-4 py-2.5 border border-accent bg-accent/10 hover:bg-accent hover:text-accent-foreground text-foreground font-mono-label text-xs flex items-center justify-between gap-2 transition-colors"
          >
            <span>{t('calendar.openGoogle')}</span>
            <ExternalLinkIcon size={13} />
          </ExternalLink>

          <ExternalLink
            href={outlookUrl}
            className="w-full min-h-[42px] px-4 py-2.5 border border-border bg-background hover:border-accent text-foreground font-mono-label text-xs flex items-center justify-between gap-2 transition-colors"
          >
            <span>{t('calendar.openOutlook')}</span>
            <ExternalLinkIcon size={13} />
          </ExternalLink>

          <button
            type="button"
            onClick={() => { void handleIcs() }}
            disabled={downloading}
            className="w-full min-h-[42px] px-4 py-2.5 border border-border bg-background hover:border-accent text-muted-foreground hover:text-foreground font-mono-label text-xs flex items-center justify-between gap-2 transition-colors disabled:opacity-50"
          >
            <span>{downloading ? t('common.loading') : t('calendar.downloadIcs')}</span>
            <Download size={13} />
          </button>

          {inDesktop && (
            <p className="text-[11px] text-muted-foreground leading-relaxed pt-1">
              {t('calendar.desktopIcsHint')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
