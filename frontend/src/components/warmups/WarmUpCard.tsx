import { useState } from 'react'
import { CalendarPlus, Check, Clock, Flag, Users, X, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/AuthContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { useToast } from '../../contexts/ToastContext'
import { warmupsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { parseUtc } from '../../lib/formatDate'
import AddToCalendarModal from '../ui/AddToCalendarModal'
import type { WarmUpRsvpStatus, WarmUpSession } from '../../types'

interface WarmUpCardProps {
  session: WarmUpSession
  compact?: boolean
  onUpdate?: (next: WarmUpSession) => void
}

function formatWarmupTime(iso: string): string {
  const d = parseUtc(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Interactive WAN Warmup card rendered both on the Hub and inside a Craving Chat
 * bubble, providing 1-tap RSVPs ('in' | 'late' | 'out'), capacity counter, and host cancellation.
 */
export default function WarmUpCard({ session, compact = false, onUpdate }: WarmUpCardProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const [busy, setBusy] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const isCancelled = session.status === 'cancelled'
  const isFull = session.max_players !== null && session.in_count >= session.max_players
  const canCancel = !isCancelled && (user?.id === session.created_by || user?.role === 'admin')

  const startsAtMs = parseUtc(session.starts_at).getTime()
  const diffMin = Math.round((startsAtMs - Date.now()) / 60_000)
  const timeStatus = isCancelled
    ? t('warmups.cancelled')
    : diffMin <= 0
      ? t('warmups.liveNow')
      : diffMin < 60
        ? t('warmups.inMinutes', { count: diffMin })
        : t('warmups.inHours', { count: Math.round(diffMin / 60) })

  const handleRsvp = async (status: WarmUpRsvpStatus) => {
    if (busy || isCancelled) return
    setBusy(true)
    try {
      const updated = await warmupsApi.rsvp(session.id, status)
      onUpdate?.(updated)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    if (busy || !canCancel) return
    if (!(await confirm({ message: t('warmups.cancelConfirm'), destructive: true }))) return
    setBusy(true)
    try {
      const updated = await warmupsApi.cancel(session.id)
      onUpdate?.(updated)
      push(t('warmups.cancelledToast'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const canPostRecap = canCancel && diffMin <= 0 && !session.recap_posted_at

  const handlePostRecap = async () => {
    if (busy || !canPostRecap) return
    setBusy(true)
    try {
      const updated = await warmupsApi.postRecap(session.id)
      onUpdate?.(updated)
      push(t('warmups.recapPostedToast'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const going = session.rsvps.filter((r) => r.status === 'in' || r.status === 'late')

  return (
    <div
      className={`border ${isCancelled ? 'border-border/60 bg-muted/30 opacity-75' : 'border-accent/50 bg-background/80'} ${
        compact ? 'mt-2 p-2.5 min-w-[14.5rem]' : 'p-4'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-accent">
              <Zap size={11} strokeWidth={2} aria-hidden="true" />
              {t('warmups.badge')}
            </span>
            <span className="font-mono-label text-[10px] text-muted-foreground">·</span>
            <span className="font-mono text-[11px] tabular-nums text-foreground font-bold">
              {formatWarmupTime(session.starts_at)}
            </span>
            <span className={`font-mono-label text-[10px] ${diffMin <= 0 && !isCancelled ? 'text-emerald-400' : 'text-muted-foreground'}`}>
              ({timeStatus})
            </span>
          </div>
          <p className={`font-black tracking-tight text-foreground truncate ${compact ? 'text-sm mt-0.5' : 'text-base mt-1'}`}>
            {session.game_name}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 border font-mono text-[11px] tabular-nums ${
              isFull ? 'border-accent text-accent bg-accent/10' : 'border-border text-foreground bg-card'
            }`}
            title={t('warmups.playersTitle')}
          >
            <Users size={11} strokeWidth={1.75} aria-hidden="true" />
            {session.max_players !== null ? `${session.in_count}/${session.max_players}` : session.in_count}
          </span>
          {canPostRecap && (
            <button
              type="button"
              onClick={() => { void handlePostRecap() }}
              disabled={busy}
              aria-label={t('warmups.postRecapButton')}
              title={t('warmups.postRecapButton')}
              className="p-1 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/15 transition-colors disabled:opacity-40"
            >
              <Flag size={12} strokeWidth={1.75} />
            </button>
          )}
          {session.recap_posted_at && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-emerald-500/40 bg-emerald-500/10 font-mono-label text-[9px] text-emerald-300"
              title={t('warmups.recapPostedBadge')}
            >
              <Flag size={9} strokeWidth={2} aria-hidden="true" />
              {t('warmups.recapPostedBadge')}
            </span>
          )}
          {!isCancelled && (
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              aria-label={t('calendar.addToCalendar')}
              title={t('calendar.addToCalendar')}
              className="p-1 border border-border text-muted-foreground hover:text-accent hover:border-accent/60 transition-colors"
            >
              <CalendarPlus size={12} strokeWidth={1.75} />
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              onClick={() => { void handleCancel() }}
              disabled={busy}
              aria-label={t('warmups.cancelButton')}
              title={t('warmups.cancelButton')}
              className="p-1 border border-border text-muted-foreground hover:text-red-400 hover:border-red-400/60 transition-colors"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {session.note && (
        <p className="text-xs text-muted-foreground mt-1.5 break-words">{session.note}</p>
      )}

      {going.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {going.map((r) => (
            <span
              key={r.user_id}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono-label border ${
                r.status === 'in'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}
            >
              {r.status === 'late' && <Clock size={9} strokeWidth={2} aria-hidden="true" />}
              {r.username}
            </span>
          ))}
        </div>
      )}

      {!isCancelled && (
        <div className="grid grid-cols-3 gap-1.5 mt-2.5">
          <button
            type="button"
            disabled={busy || (isFull && session.my_status !== 'in')}
            onClick={() => { void handleRsvp('in') }}
            aria-pressed={session.my_status === 'in'}
            className={`min-h-[38px] px-2 py-1 border font-mono-label text-[10px] inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
              session.my_status === 'in'
                ? 'border-emerald-500 bg-emerald-600 text-white'
                : 'border-border bg-card text-foreground hover:border-accent'
            }`}
          >
            <Check size={11} strokeWidth={2.2} aria-hidden="true" />
            {isFull && session.my_status !== 'in' ? t('warmups.full') : t('warmups.btnIn')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleRsvp('late') }}
            aria-pressed={session.my_status === 'late'}
            className={`min-h-[38px] px-2 py-1 border font-mono-label text-[10px] inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
              session.my_status === 'late'
                ? 'border-amber-500 bg-amber-500/25 text-amber-200'
                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent'
            }`}
          >
            <Clock size={11} strokeWidth={1.75} aria-hidden="true" />
            {t('warmups.btnLate')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleRsvp('out') }}
            aria-pressed={session.my_status === 'out'}
            className={`min-h-[38px] px-2 py-1 border font-mono-label text-[10px] inline-flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
              session.my_status === 'out'
                ? 'border-red-500/60 bg-red-500/15 text-red-300'
                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-border'
            }`}
          >
            <X size={11} strokeWidth={1.75} aria-hidden="true" />
            {t('warmups.btnOut')}
          </button>
        </div>
      )}
      {calendarOpen && (
        <AddToCalendarModal
          title={`WAN Warmup — ${session.game_name}`}
          timing={{ allDay: false, startIso: session.starts_at, durationHours: 2 }}
          description={session.note}
          url={typeof window !== 'undefined' ? window.location.origin : undefined}
          onDownloadIcs={() => warmupsApi.downloadIcs(session.id)}
          onClose={() => setCalendarOpen(false)}
        />
      )}
    </div>
  )
}
