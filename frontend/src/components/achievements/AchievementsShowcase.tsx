import { useMemo, useState } from 'react'
import { ArrowDownWideNarrow, Flame, Lock, Search, Sparkles, Trophy, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { achievementsApi } from '../../lib/api'
import { useLoad } from '../../hooks/useLoad'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { parseUtc } from '../../lib/formatDate'
import LoadError from '../ui/LoadError'
import type { AchievementItem, AchievementSummary } from '../../types'

interface AchievementsShowcaseProps {
  userId?: number
}

const CATEGORIES = ['all', 'onboarding', 'lan', 'gaming', 'social', 'cards', 'night'] as const
type CategoryFilter = (typeof CATEGORIES)[number]
type StatusFilter = 'all' | 'recent' | 'unlocked' | 'locked'
type SortMode = 'recent' | 'default'

/** Window (days) during which a newly unlocked / incremented achievement shows a "NEW" badge. */
export const ACHIEVEMENT_NEW_DAYS = 10
const NEW_WINDOW_MS = ACHIEVEMENT_NEW_DAYS * 24 * 60 * 60 * 1000

export function achievementTimestampMs(item: AchievementItem): number {
  const iso = item.last_unlocked_at || item.unlocked_at
  if (!iso) return 0
  const ms = parseUtc(iso).getTime()
  return Number.isNaN(ms) ? 0 : ms
}

export function isRecentAchievement(item: AchievementItem, nowMs = Date.now()): boolean {
  if (!item.unlocked) return false
  const ts = achievementTimestampMs(item)
  if (!ts) return false
  return nowMs - ts <= NEW_WINDOW_MS
}

export default function AchievementsShowcase({ userId }: AchievementsShowcaseProps) {
  const { t } = useTranslation()
  const { xpEnabled } = useAppConfig()
  const [catFilter, setCatFilter] = useState<CategoryFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sortMode, setSortMode] = useState<SortMode>('recent')
  const [query, setQuery] = useState('')

  const { data, loading, error, retry } = useLoad<AchievementSummary>(
    () => (userId ? achievementsApi.forUser(userId) : achievementsApi.me()),
    [userId],
  )

  const pct = useMemo(() => {
    if (!data || data.total_count === 0) return 0
    return Math.round((data.unlocked_count / data.total_count) * 100)
  }, [data])

  const nowMs = Date.now()

  const recentItems = useMemo(() => {
    if (!data) return []
    return data.items
      .filter((item) => isRecentAchievement(item, nowMs))
      .sort((a, b) => achievementTimestampMs(b) - achievementTimestampMs(a))
  }, [data, nowMs])

  const catCounts = useMemo(() => {
    const map: Record<string, { unlocked: number; total: number }> = {}
    if (!data) return map
    for (const item of data.items) {
      const entry = map[item.category] ?? { unlocked: 0, total: 0 }
      entry.total += 1
      if (item.unlocked) entry.unlocked += 1
      map[item.category] = entry
    }
    return map
  }, [data])

  const filtered = useMemo(() => {
    if (!data) return []
    const needle = query.trim().toLowerCase()
    return data.items
      .filter((item) => {
        if (catFilter !== 'all' && item.category !== catFilter) return false
        if (statusFilter === 'recent' && !isRecentAchievement(item, nowMs)) return false
        if (statusFilter === 'unlocked' && !item.unlocked) return false
        if (statusFilter === 'locked' && item.unlocked) return false
        if (needle) {
          const isMaskedSecret = item.secret && !item.unlocked
          if (isMaskedSecret) return false
          const title = t(`achievements.catalog.${item.code}.title`, { defaultValue: item.code }).toLowerCase()
          const desc = t(`achievements.catalog.${item.code}.desc`, { defaultValue: '' }).toLowerCase()
          if (!title.includes(needle) && !desc.includes(needle)) return false
        }
        return true
      })
      .sort((a, b) => {
        if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1
        if (sortMode === 'recent' && a.unlocked && b.unlocked) {
          const diff = achievementTimestampMs(b) - achievementTimestampMs(a)
          if (diff !== 0) return diff
        }
        return 0
      })
  }, [data, catFilter, statusFilter, sortMode, query, nowMs, t])

  if (loading && !data) {
    return (
      <div className="border border-border bg-card p-8 text-center">
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      </div>
    )
  }

  if (error) {
    return <LoadError message={error} onRetry={retry} />
  }

  if (!data) return null

  return (
    <div className="space-y-6">
      {/* Header & Streak summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 border border-border bg-card p-6">
          <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Trophy size={16} className="text-accent" strokeWidth={1.75} />
              <p className="font-mono-label text-xs text-accent">{t('achievements.title')}</p>
              {recentItems.length > 0 && (
                <span className="px-1.5 py-0.5 bg-accent text-accent-foreground font-mono-label text-[9px]">
                  {recentItems.length} {t('achievements.newBadge')}
                </span>
              )}
            </div>
            <span className="font-mono-label text-xs text-foreground">
              {data.unlocked_count} / {data.total_count} ({pct}%)
            </span>
          </div>
          <div className="h-2 bg-muted overflow-hidden border border-border">
            <div
              className="h-full bg-accent transition-all duration-300 motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground mt-3">{t('achievements.subtitle')}</p>
        </div>

        <div className="border border-border bg-card p-6 flex flex-col justify-between">
          <div className="flex items-center gap-2 mb-2">
            <Flame size={16} className="text-accent" strokeWidth={1.75} />
            <p className="font-mono-label text-xs text-accent">{t('achievements.streakTitle')}</p>
          </div>
          <div className="flex items-baseline gap-4">
            <div>
              <span className="text-3xl font-black text-foreground">{data.login_streak}</span>
              <span className="font-mono-label text-[10px] text-muted-foreground ml-1">
                {t('achievements.daysShort')}
              </span>
            </div>
            <div className="border-l border-border pl-4">
              <p className="font-mono-label text-[10px] text-muted-foreground">{t('achievements.bestStreak')}</p>
              <p className="font-bold text-sm text-foreground">
                {data.best_login_streak} {t('achievements.daysShort')}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Recently unlocked spotlight strip (last 10 days) */}
      {recentItems.length > 0 && !query.trim() && statusFilter === 'all' && catFilter === 'all' && (
        <div className="border border-accent/50 bg-accent/5 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="font-mono-label text-[11px] text-accent flex items-center gap-1.5">
              <Sparkles size={12} strokeWidth={1.75} />
              {t('achievements.recentTitle', { days: ACHIEVEMENT_NEW_DAYS })}
            </p>
            <button
              type="button"
              onClick={() => setStatusFilter('recent')}
              className="font-mono-label text-[10px] text-muted-foreground hover:text-accent transition-colors"
            >
              {t('achievements.viewAllRecent', { count: recentItems.length })}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {recentItems.slice(0, 5).map((item) => (
              <button
                key={`recent-chip-${item.code}`}
                type="button"
                onClick={() => setStatusFilter('recent')}
                className="px-2.5 py-1.5 border border-accent/60 bg-card hover:border-accent inline-flex items-center gap-1.5 text-xs font-bold text-foreground transition-colors"
              >
                <span className="font-mono-label text-[9px] px-1 py-0.5 bg-accent text-accent-foreground">
                  {t('achievements.newBadge')}
                </span>
                <span>{t(`achievements.catalog.${item.code}.title`, { defaultValue: item.code })}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search + Sort bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search
            size={13}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('achievements.searchPlaceholder')}
            aria-label={t('achievements.searchPlaceholder')}
            className="w-full min-h-[38px] bg-card border border-border pl-8 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('common.close')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSortMode((m) => (m === 'recent' ? 'default' : 'recent'))}
          className={`min-h-[38px] px-3 py-1.5 border font-mono-label text-[10px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
            sortMode === 'recent'
              ? 'border-accent bg-accent/15 text-accent'
              : 'border-border bg-card text-muted-foreground hover:text-foreground'
          }`}
        >
          <ArrowDownWideNarrow size={12} />
          {sortMode === 'recent' ? t('achievements.sortRecent') : t('achievements.sortCatalog')}
        </button>
      </div>

      {/* Category & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin max-w-full">
          {CATEGORIES.map((cat) => {
            const count = cat === 'all'
              ? `${data.unlocked_count}/${data.total_count}`
              : catCounts[cat]
                ? `${catCounts[cat].unlocked}/${catCounts[cat].total}`
                : null
            return (
              <button
                key={cat}
                type="button"
                aria-label={t(`achievements.categories.${cat}`)}
                onClick={() => setCatFilter(cat)}
                className={`min-h-[34px] px-3 py-1 border font-mono-label text-[10px] whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                  catFilter === cat
                    ? 'border-accent bg-accent text-accent-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent/60'
                }`}
              >
                <span>{t(`achievements.categories.${cat}`)}</span>
                {count && (
                  <span aria-hidden="true" className={catFilter === cat ? 'opacity-80' : 'text-muted-foreground/70'}>
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {(['all', ...(recentItems.length > 0 ? (['recent'] as const) : []), 'unlocked', 'locked'] as StatusFilter[]).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`min-h-[34px] px-3 py-1 border font-mono-label text-[10px] transition-colors ${
                statusFilter === status
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {status === 'recent'
                ? `${t('achievements.status.recent')} (${recentItems.length})`
                : t(`achievements.status.${status}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Achievement Grid */}
      {filtered.length === 0 ? (
        <div className="border border-border bg-card p-8 text-center">
          <p className="font-mono-label text-xs text-muted-foreground">{t('achievements.emptyFilter')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((item) => (
            <AchievementCard
              key={item.code}
              item={item}
              xpEnabled={xpEnabled}
              isNew={isRecentAchievement(item, nowMs)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function AchievementCard({
  item,
  xpEnabled,
  isNew = false,
}: {
  item: AchievementItem
  xpEnabled: boolean
  isNew?: boolean
}) {
  const { t } = useTranslation()
  const isMaskedSecret = item.secret && !item.unlocked

  const title = isMaskedSecret
    ? '???'
    : t(`achievements.catalog.${item.code}.title`, { defaultValue: item.code })
  const desc = isMaskedSecret
    ? t('achievements.secretHint')
    : t(`achievements.catalog.${item.code}.desc`, { defaultValue: '' })

  const showProgress = !isMaskedSecret && !item.unlocked && item.target > 1
  const pct = showProgress ? Math.min(100, Math.round((item.progress / item.target) * 100)) : 0

  return (
    <div
      className={`border p-4 transition-colors flex flex-col justify-between gap-3 ${
        item.unlocked
          ? 'border-accent/70 bg-card shadow-[inset_0_0_16px_rgba(255,61,0,0.06)]'
          : 'border-border bg-card/50 opacity-75'
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-7 h-7 border flex items-center justify-center flex-shrink-0 ${
                item.unlocked
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border bg-muted/40 text-muted-foreground'
              }`}
            >
              {isMaskedSecret ? (
                <Lock size={13} strokeWidth={1.75} />
              ) : item.secret ? (
                <Sparkles size={13} strokeWidth={1.75} />
              ) : (
                <Trophy size={13} strokeWidth={1.75} />
              )}
            </span>
            <span className="font-mono-label text-[10px] text-muted-foreground truncate">
              {t(`achievements.categories.${item.category}`)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {isNew && (
              <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-accent text-accent-foreground tracking-wider">
                {t('achievements.newBadge')}
              </span>
            )}
            {item.unlocked && item.repeatable && item.times_earned > 1 && (
              <span className="font-mono-label text-[10px] px-1.5 py-0.5 bg-accent text-accent-foreground">
                ×{item.times_earned}
              </span>
            )}
            {item.unlocked && item.max_tier > 1 && item.tier > 0 && (
              <span className="font-mono-label text-[10px] px-1.5 py-0.5 border border-accent text-accent">
                {item.tier}/{item.max_tier}
              </span>
            )}
            {xpEnabled && !isMaskedSecret && (
              <span className="font-mono-label text-[10px] text-accent">
                +{item.unlocked && item.xp_awarded > 0 ? item.xp_awarded : item.xp} XP
              </span>
            )}
          </div>
        </div>

        <h3 className={`text-sm font-black tracking-tight ${item.unlocked ? 'text-foreground' : 'text-muted-foreground'}`}>
          {title}
        </h3>
        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{desc}</p>
      </div>

      {showProgress && (
        <div>
          <div className="flex items-center justify-between font-mono-label text-[10px] text-muted-foreground mb-1">
            <span>{t('achievements.progress')}</span>
            <span>
              {item.progress} / {item.target}
            </span>
          </div>
          <div className="h-1.5 bg-muted border border-border overflow-hidden">
            <div className="h-full bg-accent/80" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
    </div>
  )
}
