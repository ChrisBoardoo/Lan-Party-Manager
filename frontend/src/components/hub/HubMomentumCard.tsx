import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Award, ChevronDown, ChevronUp, Flame, Sparkles, Target, Trophy } from 'lucide-react'
import { achievementsApi, xpApi } from '../../lib/api'
import type { AchievementItem, AchievementSummary, HallOfFameEntry, XpCrewEntry, XpSummary } from '../../types'
import { FramedAvatar, StyledName } from '../ui/Framed'

const COLLAPSE_KEY = 'lpm:hub-momentum-collapsed'
const LEVEL_SEGMENTS = 24

interface HubMomentumCardProps {
  userId: number
  username: string
  avatarUrl?: string | null
  xpEnabled: boolean
  achievementsEnabled: boolean
  loginStreak?: number
  crewXp: XpCrewEntry[]
  hallOfFame: HallOfFameEntry[]
}

/** Picks the top N closest visible achievements to unlock so the member sees
 *  tangible, actionable goals right on login. Prioritizes started progress
 *  closest to 100%, then quick single-step milestones. */
export function pickNextUpAchievements(items: AchievementItem[], max = 2): AchievementItem[] {
  const candidates = items.filter((item) => !item.unlocked && !item.secret && item.target > 0)
  return [...candidates]
    .sort((a, b) => {
      const aStarted = a.progress > 0 ? 1 : 0
      const bStarted = b.progress > 0 ? 1 : 0
      if (aStarted !== bStarted) return bStarted - aStarted

      const ratioA = Math.min(0.999, a.progress / a.target)
      const ratioB = Math.min(0.999, b.progress / b.target)
      if (ratioA !== ratioB) return ratioB - ratioA

      const remA = Math.max(1, a.target - a.progress)
      const remB = Math.max(1, b.target - b.progress)
      if (remA !== remB) return remA - remB

      if (a.xp !== b.xp) return b.xp - a.xp
      return a.code.localeCompare(b.code)
    })
    .slice(0, max)
}

/** Maps an achievement to the most natural page where the member can progress it. */
export function achievementActionRoute(item: AchievementItem): string {
  const code = item.code
  if (code.startsWith('photo_') || code.startsWith('media_')) return '/media'
  if (code.startsWith('chat_') || code.startsWith('poll_') || code.startsWith('reaction_')) return '/craving-chat'
  if (code.startsWith('booster_') || code.startsWith('card_') || code.startsWith('deck_')) return '/collection'
  if (code.startsWith('tournament_') || code.startsWith('prediction_')) return '/tournaments'
  if (code.startsWith('chess_') || code.startsWith('duel_') || code.startsWith('minigame_')) return '/minigames'
  if (code.startsWith('lan_') || code.startsWith('bingo_') || code.startsWith('floorplan_') || code.startsWith('meal_')) return '/events'
  if (code.startsWith('steam_') || code.startsWith('riot_') || code.startsWith('wows_') || code.startsWith('discord_') || code.startsWith('profile_') || code.startsWith('avatar_') || code.startsWith('cosmetic')) {
    return '/profile'
  }
  return '/profile#achievements'
}

/** Smoothly animates an integer from 0 to `target` on mount (instant under reduced motion). */
function useAnimatedNumber(target: number | null, durationMs = 680): number | null {
  const [value, setValue] = useState<number | null>(() => target)

  useEffect(() => {
    if (target == null) {
      setValue(null)
      return
    }
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced || target === 0 || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setValue(target)
      return
    }

    let frame = 0
    const start = performance.now()
    setValue(0)
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      const eased = 1 - (1 - t) ** 3
      setValue(Math.round(target * eased))
      if (t < 1) frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [target, durationMs])

  return value
}

/** Hub Player HUD & "Next Up" Achievements strip with Tron Legacy reactive
 *  border spotlight (desktop mouse) and slow OLED top-edge light sweep. */
export default function HubMomentumCard({
  userId,
  username,
  avatarUrl = null,
  xpEnabled,
  achievementsEnabled,
  loginStreak = 0,
  crewXp,
  hallOfFame,
}: HubMomentumCardProps) {
  const { t } = useTranslation()
  const cardRef = useRef<HTMLElement | null>(null)
  const [xp, setXp] = useState<XpSummary | null>(null)
  const [ach, setAch] = useState<AchievementSummary | null>(null)
  const [mountedBars, setMountedBars] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1'
    } catch {
      return false
    }
  })

  useEffect(() => {
    let cancelled = false
    if (xpEnabled) {
      xpApi.user(userId).then((d) => { if (!cancelled) setXp(d) }).catch(() => {})
    }
    if (achievementsEnabled) {
      achievementsApi.me().then((d) => { if (!cancelled) setAch(d) }).catch(() => {})
    }
    return () => { cancelled = true }
  }, [userId, xpEnabled, achievementsEnabled])

  // Trigger smooth CSS bar fill right after first paint.
  useEffect(() => {
    if (collapsed) {
      setMountedBars(false)
      return
    }
    const id = window.requestAnimationFrame?.(() => setMountedBars(true)) ?? 0
    if (!id) setMountedBars(true)
    return () => {
      if (id) window.cancelAnimationFrame?.(id)
    }
  }, [collapsed, xp?.total, ach?.unlocked_count])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || !cardRef.current) return
    const rect = cardRef.current.getBoundingClientRect()
    cardRef.current.style.setProperty('--mx', `${e.clientX - rect.left}px`)
    cardRef.current.style.setProperty('--my', `${e.clientY - rect.top}px`)
  }

  const myRank = useMemo(() => {
    if (!xpEnabled || crewXp.length === 0) return null
    const idx = crewXp.findIndex((e) => e.user_id === userId)
    return idx >= 0 ? idx + 1 : null
  }, [xpEnabled, crewXp, userId])

  const myHof = useMemo(
    () => hallOfFame.find((e) => e.user_id === userId) ?? null,
    [hallOfFame, userId],
  )

  const nextUp = useMemo(
    () => (ach ? pickNextUpAchievements(ach.items, 2) : []),
    [ach],
  )

  const animatedXp = useAnimatedNumber(xp?.total ?? null)

  if (!xpEnabled && !achievementsEnabled && !myHof) return null

  const levelPct = xp
    ? Math.min(100, Math.max(0, Math.round(((xp.total - xp.level_floor) / Math.max(1, xp.next_level_at - xp.level_floor)) * 100)))
    : 0
  const filledSegments = mountedBars ? Math.round((levelPct / 100) * LEVEL_SEGMENTS) : 0
  const streak = ach?.login_streak ?? loginStreak

  return (
    <section
      ref={cardRef}
      onPointerMove={handlePointerMove}
      aria-label={t('dashboard.momentum.title')}
      className="mb-8 lpm-tron-card lpm-tron-sweep border border-border bg-card overflow-hidden"
    >
      {/* Reactive cursor sheen (desktop hover only) */}
      <div aria-hidden="true" className="lpm-tron-surface absolute inset-0 z-10" />

      {/* Slim tactical top strip */}
      <div className="relative z-10 px-4 sm:px-5 py-2.5 border-b border-border/80 flex items-center justify-between gap-3 bg-background/50">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={13} strokeWidth={1.8} className="text-accent flex-shrink-0" />
          <span className="font-mono-label text-[10px] text-accent tracking-wider">
            {t('dashboard.momentum.title')}
          </span>
          {xp && (
            <>
              <span className="text-border hidden sm:inline">·</span>
              <span className="font-mono-label text-[10px] text-muted-foreground truncate hidden sm:inline">
                {t('dashboard.momentum.levelSummary', { level: xp.level, title: xp.title, xp: xp.total })}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors flex-shrink-0 min-h-[28px] px-1"
        >
          {collapsed ? t('dashboard.momentum.expand') : t('dashboard.momentum.collapse')}
          {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
        </button>
      </div>

      {!collapsed && (
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-px bg-border/80">
          {/* Left Wing: Player HUD Plaque */}
          <div className={`${achievementsEnabled ? 'lg:col-span-5' : 'lg:col-span-12'} bg-card lpm-hud-grid p-4 sm:p-5 flex flex-col justify-between gap-4`}>
            <div className="flex items-center gap-3.5 min-w-0">
              <Link to="/profile" className="flex-shrink-0 group" aria-label={username}>
                <FramedAvatar userId={userId} large>
                  <div className="w-12 h-12 sm:w-14 sm:h-14 bg-muted border border-border overflow-hidden flex items-center justify-center">
                    {avatarUrl ? (
                      <img src={avatarUrl} alt={username} className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-lg font-black text-muted-foreground">
                        {username[0]?.toUpperCase()}
                      </span>
                    )}
                  </div>
                </FramedAvatar>
              </Link>

              <div className="flex-1 min-w-0">
                <div className="flex items-center flex-wrap gap-2">
                  <Link to="/profile" className="text-base sm:text-lg font-black tracking-tight text-foreground hover:text-accent transition-colors truncate">
                    <StyledName userId={userId}>{username}</StyledName>
                  </Link>
                  {xp && (
                    <span className="font-mono-label text-[10px] px-1.5 py-0.5 border border-accent/60 bg-accent/10 text-accent">
                      LVL {xp.level}
                    </span>
                  )}
                  {streak >= 2 && (
                    <span className="font-mono-label text-[10px] px-1.5 py-0.5 border border-border bg-background/80 text-accent inline-flex items-center gap-0.5">
                      <Flame size={10} /> {streak}{t('achievements.daysLetter')}
                    </span>
                  )}
                </div>

                <p className="font-mono-label text-[10px] text-muted-foreground mt-1 truncate">
                  {xp ? (
                    <>
                      {xp.title}
                      {myRank ? ` · #${myRank} ${t('dashboard.momentum.crewRank')}` : ''}
                    </>
                  ) : (
                    t('dashboard.momentum.arenaRecordShort', {
                      wins: myHof?.wins ?? 0,
                      count: myHof?.participations ?? 0,
                    })
                  )}
                </p>
              </div>

              {xpEnabled && (
                <div className="lpm-save__ring lpm-save__ring--sm shrink-0 hidden sm:flex" aria-hidden="true">
                  {Array.from({ length: 12 }, (_, i) => (
                    <span
                      key={i}
                      style={{ transform: `rotate(${i * 30}deg)`, animationDelay: `${(i - 12) * 0.2}s` }}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Console-style 24-segment LED XP bar (mirrors BackupModal's signature motion) */}
            {xpEnabled && (
              <Link to="/profile#xp" className="block group space-y-2.5">
                <div className="lpm-save__bar !h-3.5" role="progressbar" aria-valuenow={levelPct} aria-valuemin={0} aria-valuemax={100} aria-label={t('dashboard.momentum.levelLabel')}>
                  {Array.from({ length: LEVEL_SEGMENTS }).map((_, i) => {
                    const lit = i < filledSegments
                    const isNext = mountedBars && i === filledSegments && filledSegments < LEVEL_SEGMENTS
                    return (
                      <span
                        key={i}
                        className={lit ? 'is-on' : isNext ? 'is-next' : ''}
                        style={{ transitionDelay: lit ? `${i * 22}ms` : '0ms' }}
                      />
                    )
                  })}
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-2xl sm:text-3xl font-black tracking-tighter text-foreground tabular-nums leading-none">
                      {levelPct}%
                    </span>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {animatedXp != null ? `${animatedXp.toLocaleString()} XP` : '—'}
                    </span>
                  </div>
                  {xp && (
                    <span className="font-mono-label text-[10px] text-muted-foreground group-hover:text-accent transition-colors tabular-nums text-right">
                      {t('dashboard.momentum.nextLevel', {
                        xp: Math.max(0, xp.next_level_at - xp.total),
                        level: xp.level + 1,
                      })}
                    </span>
                  )}
                </div>
              </Link>
            )}

            {/* Compact footer stats */}
            <div className="flex items-center flex-wrap gap-x-4 gap-y-1.5 pt-1 border-t border-border/60">
              {achievementsEnabled && ach && (
                <Link
                  to="/profile#achievements"
                  className="font-mono-label text-[10px] text-muted-foreground hover:text-accent transition-colors inline-flex items-center gap-1.5"
                >
                  <Award size={12} className="text-accent" />
                  <span>{ach.unlocked_count}/{ach.total_count} {t('dashboard.momentum.achievementsLabel')}</span>
                </Link>
              )}
              <Link
                to="/tournaments"
                className="font-mono-label text-[10px] text-muted-foreground hover:text-accent transition-colors inline-flex items-center gap-1.5"
              >
                <Trophy size={12} className="text-accent" />
                <span>{myHof?.wins ?? 0} {t('dashboard.momentum.arenaLabel')}</span>
              </Link>
            </div>
          </div>

          {/* Right Wing: "Next Up" — 2 closest actionable achievements */}
          {achievementsEnabled && (
            <div className="lg:col-span-7 bg-card/95 p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1.5">
                  <Target size={12} className="text-accent" />
                  {t('dashboard.momentum.nextUpTitle')}
                </p>
                <Link
                  to="/profile#achievements"
                  className="font-mono-label text-[10px] text-muted-foreground hover:text-accent transition-colors inline-flex items-center gap-0.5"
                >
                  {t('dashboard.momentum.viewAllAchievements')}
                  <ArrowUpRight size={11} />
                </Link>
              </div>

              {!ach ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="h-24 bg-muted/60 animate-pulse border border-border" />
                  <div className="h-24 bg-muted/60 animate-pulse border border-border" />
                </div>
              ) : nextUp.length === 0 ? (
                <Link
                  to="/profile#achievements"
                  className="border border-accent/40 bg-accent/[0.05] p-4 flex items-center justify-between gap-3 hover:border-accent transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-foreground">{t('dashboard.momentum.allUnlockedTitle')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{t('dashboard.momentum.allUnlockedHint')}</p>
                  </div>
                  <Trophy size={18} className="text-accent flex-shrink-0" />
                </Link>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {nextUp.map((item) => {
                    const pct = Math.min(100, Math.round((item.progress / Math.max(1, item.target)) * 100))
                    const remaining = Math.max(1, item.target - item.progress)
                    const title = t(`achievements.catalog.${item.code}.title`, { defaultValue: item.code })
                    const desc = t(`achievements.catalog.${item.code}.desc`, { defaultValue: '' })
                    return (
                      <Link
                        key={item.code}
                        to={achievementActionRoute(item)}
                        className="group border border-border hover:border-accent/60 bg-background/60 hover:bg-muted/30 p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-200 min-h-[104px]"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-bold text-foreground group-hover:text-accent transition-colors truncate">
                              {title}
                            </p>
                            {xpEnabled && item.xp > 0 && (
                              <span className="font-mono-label text-[10px] text-accent flex-shrink-0 tabular-nums">
                                +{item.xp} XP
                              </span>
                            )}
                          </div>
                          {desc && (
                            <p className="text-xs text-muted-foreground line-clamp-2 leading-snug">{desc}</p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 font-mono-label text-[10px] tabular-nums">
                            <span className="text-muted-foreground">
                              {item.target > 1
                                ? t('dashboard.momentum.remainingHint', { count: remaining })
                                : t('dashboard.momentum.quickWinHint')}
                            </span>
                            <span className="text-foreground font-semibold">
                              {item.progress}/{item.target}
                            </span>
                          </div>
                          <div className="h-1.5 bg-muted overflow-hidden">
                            <div
                              className="h-full bg-accent transition-all duration-700 ease-out"
                              style={{ width: mountedBars ? `${Math.max(item.progress > 0 ? 6 : 0, pct)}%` : '0%' }}
                            />
                          </div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
