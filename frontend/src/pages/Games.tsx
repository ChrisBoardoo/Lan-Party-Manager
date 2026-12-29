import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Activity, Compass, ExternalLink as ExternalLinkIcon, Gamepad2, Maximize2, Radio, Timer } from 'lucide-react'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useAuth } from '../contexts/AuthContext'
import { useLoad } from '../hooks/useLoad'
import { eventsApi, gametimeApi, trackingApi } from '../lib/api'
import { eventInProgress } from '../lib/eventDates'
import { visibleGames } from '../lib/trackedGames'
import type { GametimeNowPlaying } from '../types'
import GameFinderTab from '../components/GameFinderTab'
import LolTrackerTab from '../components/LolTrackerTab'
import GameTimeTab from '../components/GameTimeTab'
import TrackedGamesTab from '../components/TrackedGamesTab'
import LoadError from '../components/ui/LoadError'
import ExternalLink from '../components/ui/ExternalLink'
import LanGamesModal, { LanGamesFrame, lanGamesUrl } from '../components/ui/LanGamesModal'

type GamesTab = 'finder' | 'tracking' | 'gametime' | 'catalog'

const TAB_STORAGE_KEY = 'lpm:games-tab'
const GAME_STORAGE_KEY = 'lpm:games-tracked'

function readStored<T extends string>(key: string): T | null {
  try {
    return (localStorage.getItem(key) as T | null) ?? null
  } catch {
    return null
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // ignore storage quota errors
  }
}

// Games Hub (1.8.0-rc3 UX overhaul):
// 3 clear pillars instead of 4 fragmented tabs:
//   1. Finder ("What to play?") — library overlap & random draw
//   2. Match tracking — unified hub combining League of Legends + CS2 + WoWS
//      under a single game-selector pill bar
//   3. Game time — live playing-now pulse, session totals & LAN heatmap
export default function Games() {
  const { t, i18n } = useTranslation()
  const { lolStatsEnabled, gametimeEnabled, gamesEnabled, trackingEnabled } = useAppConfig()
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const isAdmin = user?.role === 'admin'

  const tracked = useLoad(() => trackingApi.games(), [])
  const trackedGames = visibleGames(tracked.data ?? [], isAdmin)
  const hasTrackedRegistry = trackedGames.length > 0 || (!!tracked.error && trackingEnabled)
  const showTracking = lolStatsEnabled || hasTrackedRegistry
  const hasFeatureTabs = gamesEnabled || showTracking || gametimeEnabled

  const tabs = [
    ...(gamesEnabled ? [['finder', t('games.finderTitle'), t('games.tabFinderShort'), Gamepad2] as const] : []),
    ...(showTracking ? [['tracking', t('games.tabTracking'), t('games.tabTrackingShort'), Activity] as const] : []),
    ...(gametimeEnabled ? [['gametime', t('games.tabGametime'), t('games.tabGametimeShort'), Timer] as const] : []),
    ...((hasFeatureTabs || !tracked.loading) ? [['catalog', t('games.tabCatalog'), t('games.tabCatalogShort'), Compass] as const] : []),
  ]

  const urlTab = searchParams.get('tab') as GamesTab | null
  const urlGame = searchParams.get('game')

  const [picked, setPicked] = useState<GamesTab | null>(() => urlTab ?? readStored<GamesTab>(TAB_STORAGE_KEY))
  const [pickedGame, setPickedGame] = useState<string | null>(() => urlGame ?? readStored<string>(GAME_STORAGE_KEY))
  const [nowPlaying, setNowPlaying] = useState<GametimeNowPlaying[]>([])
  const [catalogModalOpen, setCatalogModalOpen] = useState(false)

  // Silently surface who is actively playing during a live LAN right at the top.
  useEffect(() => {
    if (!gametimeEnabled) {
      setNowPlaying([])
      return
    }
    let cancelled = false
    eventsApi
      .getAll()
      .then((evts) => {
        const live = eventInProgress(evts)
        if (!live || cancelled) return null
        return gametimeApi.event(live.id)
      })
      .then((data) => {
        if (!cancelled && data?.now_playing) {
          setNowPlaying(data.now_playing)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [gametimeEnabled])

  const tab = tabs.find(([key]) => key === picked)?.[0] ?? tabs[0]?.[0]

  const selectTab = (next: GamesTab) => {
    setPicked(next)
    writeStored(TAB_STORAGE_KEY, next)
    if (searchParams.has('tab')) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.set('tab', next)
      setSearchParams(nextParams, { replace: true })
    }
  }

  // Unified game list for the Match Tracking hub: League of Legends + registered games (CS2, WoWS, …)
  const trackingEntries: { key: string; name: string }[] = [
    ...(lolStatsEnabled ? [{ key: 'lol', name: 'League of Legends' }] : []),
    ...trackedGames.map((g) => ({ key: g.key, name: g.name })),
  ]
  const activeGameKey = trackingEntries.find((e) => e.key === pickedGame)?.key ?? trackingEntries[0]?.key ?? null

  const selectGame = (key: string) => {
    setPickedGame(key)
    writeStored(GAME_STORAGE_KEY, key)
    if (searchParams.has('game')) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.set('game', key)
      setSearchParams(nextParams, { replace: true })
    }
  }

  return (
    <main className="max-w-5xl mx-auto px-6 py-12">
      <div className="mb-8">
        <div className="font-mono-label text-accent mb-3">{t('games.tagline')}</div>
        <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
          {t('games.heroLine1')}
          <br />
          <span className="lpm-shimmer">{t('games.heroLine2')}</span>
        </h1>
      </div>

      {/* Live "Playing now" pulse bar during an active LAN */}
      {nowPlaying.length > 0 && (
        <div className="mb-6 border border-accent/40 bg-accent/[0.05] px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="font-mono-label text-[10px] text-accent flex items-center gap-1.5 flex-shrink-0">
            <Radio size={12} className="animate-pulse" />
            {t('games.liveNowCount', { count: nowPlaying.length })}
          </span>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {nowPlaying.slice(0, 6).map((p) => (
              <span
                key={`${p.user_id}-${p.game_name}`}
                className="font-mono text-[11px] text-foreground bg-card/80 border border-border px-2 py-0.5 truncate max-w-[220px]"
              >
                <span className="font-semibold">{p.username}</span>
                <span className="text-muted-foreground"> · {p.game_name}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Responsive tab switcher: all-visible compact grid on mobile (matches LAN Mission Control), inline bar on sm+ */}
      <nav
        aria-label={t('games.tagline')}
        className={`mb-8 grid ${
          tabs.length >= 4
            ? 'grid-cols-4'
            : tabs.length === 3
              ? 'grid-cols-3'
              : tabs.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-1'
        } gap-1.5 sm:flex sm:items-center sm:gap-px sm:border-b sm:border-border`}
      >
        {tabs.map(([key, label, shortLabel, Icon]) => {
          const active = tab === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => selectTab(key)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[48px] sm:min-h-0 px-1.5 sm:px-4 py-2 sm:py-3 font-mono-label transition-colors duration-150 min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 border sm:border-0 sm:border-b-2 sm:-mb-px sm:whitespace-nowrap ${
                active
                  ? 'border-accent bg-accent text-accent-foreground sm:bg-transparent sm:text-accent sm:border-accent'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent/60 sm:bg-transparent sm:border-transparent'
              }`}
            >
              <Icon size={14} strokeWidth={1.6} className="shrink-0" aria-hidden="true" />
              <span className="sm:hidden text-[9px] leading-tight tracking-wide truncate max-w-full">
                {shortLabel}
              </span>
              <span className="hidden sm:inline">{label}</span>
            </button>
          )
        })}
      </nav>

      {tab === 'finder' && <GameFinderTab />}

      {tab === 'tracking' && (
        <div className="space-y-6">
          {trackingEntries.length > 1 && (
            <div role="group" aria-label={t('tracking.gamePicker')} className="flex flex-wrap gap-2">
              {trackingEntries.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => selectGame(entry.key)}
                  aria-pressed={activeGameKey === entry.key}
                  className={`px-3.5 py-2 border font-mono-label text-xs transition-all max-w-full truncate ${
                    activeGameKey === entry.key
                      ? 'border-accent text-accent bg-accent/10 shadow-[0_0_12px_rgba(255,61,0,0.16)]'
                      : 'border-border text-muted-foreground hover:text-foreground hover:border-border-hover bg-card/50'
                  }`}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          )}

          {activeGameKey === 'lol' ? (
            <LolTrackerTab />
          ) : tracked.error ? (
            <LoadError message={tracked.error} onRetry={tracked.retry} />
          ) : trackedGames.length > 0 ? (
            <TrackedGamesTab
              games={trackedGames}
              isAdmin={isAdmin}
              selectedGameKey={activeGameKey}
              hidePicker={trackingEntries.length > 1}
            />
          ) : tracked.loading ? (
            <div className="h-40 bg-muted animate-pulse" />
          ) : null}
        </div>
      )}

      {tab === 'gametime' && <GameTimeTab />}

      {tab === 'catalog' && (
        <div className="border border-border bg-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-border">
            <div className="min-w-0">
              <p className="font-mono-label text-accent flex items-center gap-1.5">
                <Compass size={12} strokeWidth={1.6} /> {t('footer.lanGamesLabel')}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">{t('games.catalogSubtitle')}</p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setCatalogModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-border bg-background hover:border-accent hover:text-accent text-muted-foreground font-mono-label text-[10px] transition-colors"
              >
                <Maximize2 size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>{t('minigames.fullscreen')}</span>
              </button>
              <ExternalLink
                href={lanGamesUrl(i18n.language)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-border bg-background hover:border-accent hover:text-accent text-muted-foreground font-mono-label text-[10px] transition-colors"
                title={t('footer.lanGamesOpenSite')}
              >
                <ExternalLinkIcon size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>{t('footer.lanGamesOpenSite')}</span>
              </ExternalLink>
            </div>
          </div>
          <LanGamesFrame className="relative w-full h-[72vh] min-h-[540px] bg-background" />
        </div>
      )}

      {catalogModalOpen && <LanGamesModal onClose={() => setCatalogModalOpen(false)} />}

      {/* Only a tracked game opened the page and its list is still on its way. */}
      {tab === undefined && tracked.loading && <div className="h-40 bg-muted animate-pulse" />}
    </main>
  )
}
