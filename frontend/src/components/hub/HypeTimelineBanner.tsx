import { Link } from 'react-router-dom'
import { CalendarCheck, Car, Check, Monitor, Wifi } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useOptionalAppConfig } from '../../contexts/AppConfigContext'
import type { LanEvent } from '../../types'

interface HypeTimelineBannerProps {
  event: LanEvent
}

interface Milestone {
  id: 'votes' | 'floorplan' | 'logistics' | 'servers'
  dayLabel: string
  minDays: number
  maxDays: number
  to: string
  icon: typeof CalendarCheck
}

/**
 * Auto-rendered pre-LAN hype timeline strip on the Hub when the next LAN is
 * between J-30 and J-1, giving the crew 1-tap deep links to the right prep tab
 * for each phase (1.9.0-rc3 Jalon 3.2).
 */
export default function HypeTimelineBanner({ event }: HypeTimelineBannerProps) {
  const { t } = useTranslation()
  const config = useOptionalAppConfig()

  const todayStr = new Date().toLocaleDateString('sv-SE')
  const startMs = new Date(`${event.start_date}T00:00:00`).getTime()
  const todayMs = new Date(`${todayStr}T00:00:00`).getTime()
  const daysUntil = Math.round((startMs - todayMs) / 86_400_000)

  if (daysUntil < 1 || daysUntil > 30) return null

  const hasLogistics =
    !config ||
    config.gearEnabled ||
    config.groceriesEnabled ||
    config.mealsEnabled ||
    config.checklistEnabled ||
    config.carpoolEnabled

  const milestones: Milestone[] = [
    {
      id: 'votes',
      dayLabel: t('hypeTimeline.d30'),
      minDays: 15,
      maxDays: 30,
      to: !config || config.planningEnabled ? '/planning' : `/events/${event.id}`,
      icon: CalendarCheck,
    },
    {
      id: 'floorplan',
      dayLabel: t('hypeTimeline.d14'),
      minDays: 8,
      maxDays: 14,
      to: !config || config.floorplanEnabled ? `/events/${event.id}#event-floorplan` : `/events/${event.id}`,
      icon: Monitor,
    },
    {
      id: 'logistics',
      dayLabel: t('hypeTimeline.d7'),
      minDays: 2,
      maxDays: 7,
      to: hasLogistics ? `/events/${event.id}#event-logistics` : `/events/${event.id}`,
      icon: Car,
    },
    {
      id: 'servers',
      dayLabel: t('hypeTimeline.d1'),
      minDays: 1,
      maxDays: 1,
      to: `/events/${event.id}`,
      icon: Wifi,
    },
  ]

  return (
    <section
      aria-label={t('hypeTimeline.title')}
      className="mb-8 border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="font-mono-label text-[10px] text-accent">
          {t('hypeTimeline.title')} · {event.title}
        </p>
        <span className="font-mono-label text-[10px] text-muted-foreground tabular-nums">
          {t('hypeTimeline.countdownTag', { count: daysUntil })}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {milestones.map((m) => {
          const isPast = daysUntil < m.minDays
          const isCurrent = daysUntil >= m.minDays && daysUntil <= m.maxDays
          const Icon = m.icon
          return (
            <Link
              key={m.id}
              to={m.to}
              className={`border p-3 transition-colors flex flex-col justify-between gap-2 ${
                isCurrent
                  ? 'border-accent bg-accent/10 shadow-[0_0_14px_rgba(255,61,0,0.16)]'
                  : isPast
                    ? 'border-emerald-500/40 bg-emerald-500/[0.04] hover:border-emerald-500/70'
                    : 'border-border bg-background/50 hover:border-foreground/40 opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span
                  className={`font-mono text-[10px] font-bold tabular-nums ${
                    isCurrent ? 'text-accent' : isPast ? 'text-emerald-400' : 'text-muted-foreground'
                  }`}
                >
                  {m.dayLabel}
                </span>
                {isPast ? (
                  <Check size={12} strokeWidth={2.5} className="text-emerald-400" aria-hidden="true" />
                ) : (
                  <Icon
                    size={13}
                    strokeWidth={1.75}
                    className={isCurrent ? 'text-accent' : 'text-muted-foreground'}
                    aria-hidden="true"
                  />
                )}
              </div>
              <p className={`text-xs font-bold leading-snug ${isCurrent ? 'text-foreground' : 'text-muted-foreground'}`}>
                {t(`hypeTimeline.step.${m.id}`)}
              </p>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
