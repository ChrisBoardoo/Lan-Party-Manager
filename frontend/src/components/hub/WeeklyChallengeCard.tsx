import { useEffect, useState } from 'react'
import { CheckCircle2, Flame } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { questsApi } from '../../lib/api'
import type { WeeklyChallenge } from '../../types'

const LED_COUNT = 20

/**
 * Rotating weekly crew community challenge widget for the Hub (1.9.0-rc3 Jalon 3.2).
 * Only rendered when `weekly_challenge_enabled` is ON.
 */
export default function WeeklyChallengeCard() {
  const { t } = useTranslation()
  const [challenge, setChallenge] = useState<WeeklyChallenge | null>(null)

  useEffect(() => {
    let cancelled = false
    questsApi
      .weeklyChallenge()
      .then((res) => {
        if (!cancelled) setChallenge(res)
      })
      .catch(() => {
        if (!cancelled) setChallenge(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!challenge) return null

  const pct = challenge.target > 0 ? Math.min(100, Math.round((challenge.current / challenge.target) * 100)) : 0
  const litLeds = Math.round((pct / 100) * LED_COUNT)

  return (
    <section
      aria-label={t('weeklyChallenge.title')}
      className={`mb-8 border p-4 sm:p-5 ${
        challenge.completed
          ? 'border-emerald-500/60 bg-emerald-500/[0.05]'
          : 'border-border bg-card'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          {challenge.completed ? (
            <CheckCircle2 size={15} strokeWidth={2} className="text-emerald-400 flex-shrink-0" aria-hidden="true" />
          ) : (
            <Flame size={15} strokeWidth={2} className="text-accent flex-shrink-0" aria-hidden="true" />
          )}
          <span className={`font-mono-label text-[10px] ${challenge.completed ? 'text-emerald-400' : 'text-accent'}`}>
            {t('weeklyChallenge.tag', { week: challenge.week_key })}
          </span>
        </div>

        <span className="font-mono-label text-[10px] text-muted-foreground tabular-nums">
          {challenge.completed
            ? t('weeklyChallenge.completedBadge')
            : t('weeklyChallenge.daysLeft', { count: challenge.days_remaining })}
        </span>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <p className="font-black text-base tracking-tight text-foreground">
          {t(`weeklyChallenge.goals.${challenge.challenge_key}`, { target: challenge.target })}
        </p>
        <p className="font-mono text-sm font-black tabular-nums text-foreground">
          <span className={challenge.completed ? 'text-emerald-400' : 'text-accent'}>{challenge.current}</span>
          <span className="text-muted-foreground"> / {challenge.target}</span>
        </p>
      </div>

      {/* Console-save segmented LED progress bar */}
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${LED_COUNT}, minmax(0, 1fr))` }}
        role="progressbar"
        aria-valuenow={challenge.current}
        aria-valuemin={0}
        aria-valuemax={challenge.target}
      >
        {Array.from({ length: LED_COUNT }).map((_, i) => (
          <div
            key={i}
            className={`h-2.5 transition-colors ${
              i < litLeds
                ? challenge.completed
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                  : 'bg-accent shadow-[0_0_8px_rgba(255,61,0,0.45)]'
                : 'bg-muted/70'
            }`}
          />
        ))}
      </div>
    </section>
  )
}
