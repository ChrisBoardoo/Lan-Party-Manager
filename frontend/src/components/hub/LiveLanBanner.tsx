import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, MapPin, Radio, Swords, Utensils, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { eventsApi, presenceApi } from '../../lib/api'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'
import { LIVE_STATUS_OPTIONS } from '../../lib/liveStatus'
import type { EventLiveSummary, UserLiveStatus } from '../../types'

interface LiveLanBannerProps {
  eventId: number
  onFlashClick?: () => void
  onStatusChanged?: () => void
}

const POLL_MS = 30_000

export default function LiveLanBanner({ eventId, onFlashClick, onStatusChanged }: LiveLanBannerProps) {
  const { t, i18n } = useTranslation()
  const { user, refreshUser } = useAuth()
  const { push } = useToast()
  const [summary, setSummary] = useState<EventLiveSummary | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    eventsApi.getLive(eventId).then(setSummary).catch(() => {})
  }, [eventId])

  useEffect(() => {
    load()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, POLL_MS)
    const onVis = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [load])

  const handleSetStatus = async (status: UserLiveStatus | null) => {
    if (busy) return
    const next = user?.live_status === status ? null : status
    setBusy(true)
    try {
      await presenceApi.setStatus(next)
      await refreshUser()
      load()
      onStatusChanged?.()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (!summary || !summary.is_live) return null

  const fmtTime = (iso: string) =>
    new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })

  const availableCount = summary.crew_statuses.filter((c) => c.live_status === 'available').length
  const gamingCount = summary.crew_statuses.filter((c) => c.live_status === 'gaming').length

  return (
    <section
      aria-label={t('liveLan.bannerTitle')}
      className="mb-8 border border-accent bg-card shadow-[0_0_24px_rgba(255,61,0,0.12)]"
    >
      {/* Top tactical header */}
      <div className="px-4 py-3 border-b border-border bg-accent/10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-accent text-accent-foreground font-mono-label text-[10px]">
            <Radio size={11} className="animate-pulse motion-reduce:animate-none" />
            {t('liveLan.liveBadge')}
          </span>
          <h2 className="text-sm sm:text-base font-black tracking-tight text-foreground truncate">
            {summary.event_title}
          </h2>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {summary.my_seat_number != null && (
            <Link
              to={`/events/${eventId}#event-floorplan`}
              className="min-h-[32px] px-2.5 py-1 border border-emerald-500/60 bg-emerald-500/10 text-emerald-300 font-mono-label text-[10px] inline-flex items-center gap-1 hover:bg-emerald-500/20"
            >
              <MapPin size={11} /> {t('liveLan.mySeat', { num: summary.my_seat_number })}
            </Link>
          )}
          {(summary.checked_in_count ?? 0) > 0 && (
            <span className="min-h-[32px] px-2.5 py-1 border border-emerald-500/40 bg-background text-emerald-400 font-mono-label text-[10px] inline-flex items-center gap-1">
              ✓ {t('liveLan.checkedIn', { count: summary.checked_in_count })}
            </span>
          )}
          {onFlashClick && (
            <button
              type="button"
              onClick={onFlashClick}
              className="min-h-[32px] px-2.5 py-1 border border-accent bg-accent text-accent-foreground font-mono-label text-[10px] inline-flex items-center gap-1 hover:opacity-90"
            >
              📸 {t('flashLan.cta')}
            </button>
          )}
          <Link
            to={`/events/${eventId}`}
            className="min-h-[32px] px-2.5 py-1 border border-border bg-background text-muted-foreground hover:text-accent font-mono-label text-[10px] inline-flex items-center gap-1"
          >
            {t('liveLan.openEvent')} <ArrowRight size={11} />
          </Link>
        </div>
      </div>

      {/* NOW & NEXT grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border">
        <div className="p-4 space-y-2">
          <p className="font-mono-label text-[10px] text-accent">{t('liveLan.nowHeading')}</p>
          {summary.now_slots.length === 0 && summary.active_tournaments.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('liveLan.nothingNow')}</p>
          ) : (
            <div className="space-y-1.5">
              {summary.now_slots.map((s) => (
                <Link
                  key={`now-${s.id}`}
                  to="/planning"
                  className="flex items-center justify-between gap-2 text-xs hover:text-accent transition-colors"
                >
                  <span className="font-semibold text-foreground truncate">{s.game}</span>
                  <span className="font-mono-label text-[10px] text-muted-foreground flex-shrink-0">
                    {fmtTime(s.start)}–{fmtTime(s.end)}
                  </span>
                </Link>
              ))}
              {summary.active_tournaments.map((tr) => (
                <Link
                  key={`tr-${tr.id}`}
                  to={`/tournaments/${tr.id}/bracket`}
                  className="flex items-center justify-between gap-2 text-xs hover:text-accent transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground truncate">
                    <Swords size={12} className="text-accent flex-shrink-0" />
                    {tr.game_name}
                  </span>
                  <span className="font-mono-label text-[10px] text-accent flex-shrink-0">
                    {t('liveLan.pendingMatches', { count: tr.pending_matches })}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 space-y-2">
          <p className="font-mono-label text-[10px] text-muted-foreground">{t('liveLan.nextHeading')}</p>
          {summary.next_slots.length === 0 && summary.upcoming_meals.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('liveLan.nothingNext')}</p>
          ) : (
            <div className="space-y-1.5">
              {summary.next_slots.slice(0, 2).map((s) => (
                <Link
                  key={`nxt-${s.id}`}
                  to="/planning"
                  className="flex items-center justify-between gap-2 text-xs hover:text-accent transition-colors"
                >
                  <span className="font-semibold text-foreground truncate">{s.game}</span>
                  <span className="font-mono-label text-[10px] text-muted-foreground flex-shrink-0">
                    {fmtTime(s.start)}
                  </span>
                </Link>
              ))}
              {summary.upcoming_meals.slice(0, 2).map((m) => (
                <Link
                  key={`meal-${m.id}`}
                  to={`/events/${eventId}?tab=logistics`}
                  className="flex items-center justify-between gap-2 text-xs hover:text-accent transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5 text-foreground truncate">
                    <Utensils size={12} className="text-accent flex-shrink-0" />
                    {m.title}
                  </span>
                  {m.chef_username && (
                    <span className="font-mono-label text-[10px] text-muted-foreground flex-shrink-0">
                      {m.chef_username}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 1-tap player status bar */}
      <div className="px-4 py-3 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center flex-wrap gap-1.5">
          <span className="font-mono-label text-[10px] text-muted-foreground mr-1">
            {t('liveLan.myStatusLabel')}
          </span>
          {LIVE_STATUS_OPTIONS.map((opt) => {
            const active = user?.live_status === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                onClick={() => { void handleSetStatus(opt.id) }}
                aria-pressed={active}
                className={`min-h-[32px] px-2.5 py-1 border font-mono-label text-[10px] inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                  active ? opt.pillClass : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{opt.emoji}</span>
                <span>{t(opt.labelKey)}</span>
              </button>
            )
          })}
          {user?.live_status && (
            <button
              type="button"
              disabled={busy}
              onClick={() => { void handleSetStatus(null) }}
              aria-label={t('liveLan.clearStatus')}
              className="min-h-[32px] px-2 border border-border text-muted-foreground hover:text-foreground"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {(availableCount > 0 || gamingCount > 0) && (
          <p className="font-mono-label text-[10px] text-muted-foreground">
            {t('liveLan.crewSummary', { available: availableCount, gaming: gamingCount })}
          </p>
        )}
      </div>
    </section>
  )
}
