import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Trophy, X } from 'lucide-react'
import { useActivityFeed } from '../../hooks/useActivityFeed'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useAuth } from '../../contexts/AuthContext'
import type { ActivityLogEntry } from '../../types'

export interface ParsedAchievementEvent {
  code: string
  timesEarned: number
  tier: number
  xpDelta: number
}

export function parseAchievementEvent(
  entryOrDescription: Pick<ActivityLogEntry, 'description' | 'achievement'> | string,
): ParsedAchievementEvent | null {
  if (typeof entryOrDescription !== 'string') {
    if (entryOrDescription.achievement) {
      return {
        code: entryOrDescription.achievement.code,
        timesEarned: entryOrDescription.achievement.times_earned || 1,
        tier: entryOrDescription.achievement.tier || 1,
        xpDelta: entryOrDescription.achievement.xp_delta || 0,
      }
    }
    return parseAchievementEvent(entryOrDescription.description)
  }
  const parts = entryOrDescription.split('|')
  if (parts.length < 4 || !parts[0]) return null
  return {
    code: parts[0],
    timesEarned: Number(parts[1]) || 1,
    tier: Number(parts[2]) || 1,
    xpDelta: Number(parts[3]) || 0,
  }
}

const DISPLAY_MS = 5200

export default function AchievementToast() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { achievementsEnabled, xpEnabled } = useAppConfig()
  const [queue, setQueue] = useState<(ParsedAchievementEvent & { id: number })[]>([])
  const seenIds = useRef<Set<number>>(new Set())

  const handleItems = useCallback(
    (items: ActivityLogEntry[]) => {
      if (!user || !achievementsEnabled) return
      const next: (ParsedAchievementEvent & { id: number })[] = []
      for (const item of items) {
        if (item.action !== 'achievement_unlocked') continue
        if (item.user_id !== user.id) continue
        if (seenIds.current.has(item.id)) continue
        const parsed = parseAchievementEvent(item)
        if (!parsed) continue
        seenIds.current.add(item.id)
        next.push({ ...parsed, id: item.id })
      }
      if (next.length > 0) {
        setQueue((prev) => [...prev, ...next])
      }
    },
    [user, achievementsEnabled],
  )

  useActivityFeed(!!user && achievementsEnabled, handleItems)

  const current = queue[0] ?? null

  useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => {
      setQueue((prev) => prev.slice(1))
    }, DISPLAY_MS)
    return () => window.clearTimeout(timer)
  }, [current])

  if (!current || !achievementsEnabled) return null

  const title = t(`achievements.catalog.${current.code}.title`, { defaultValue: current.code })
  const desc = t(`achievements.catalog.${current.code}.desc`, { defaultValue: '' })

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:bottom-6 right-4 sm:right-6 z-50 max-w-sm w-[calc(100vw-2rem)] sm:w-96 border border-accent bg-card/95 backdrop-blur p-4 shadow-[0_0_24px_rgba(255,61,0,0.32)] transition-transform duration-200 motion-reduce:transition-none"
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => {
            setQueue((prev) => prev.slice(1))
            navigate('/profile#achievements')
          }}
          className="flex-1 text-left flex items-start gap-3 min-w-0 group"
        >
          <div className="w-10 h-10 border border-accent bg-accent/15 flex items-center justify-center flex-shrink-0">
            <Trophy size={18} className="text-accent" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono-label text-[10px] text-accent">
                // {t('achievements.toastKicker')}
              </span>
              {current.timesEarned > 1 && (
                <span className="font-mono-label text-[10px] px-1.5 py-0.5 bg-accent text-accent-foreground">
                  ×{current.timesEarned}
                </span>
              )}
              {current.tier > 1 && (
                <span className="font-mono-label text-[10px] px-1.5 py-0.5 border border-accent text-accent">
                  T{current.tier}
                </span>
              )}
              {xpEnabled && current.xpDelta > 0 && (
                <span className="font-mono-label text-[10px] text-foreground ml-auto">
                  +{current.xpDelta} XP
                </span>
              )}
            </div>
            <p className="font-black text-sm text-foreground group-hover:text-accent transition-colors truncate mt-0.5">
              {title}
            </p>
            {desc && (
              <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{desc}</p>
            )}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQueue((prev) => prev.slice(1))}
          aria-label={t('common.close')}
          className="p-1 text-muted-foreground hover:text-foreground flex-shrink-0"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
