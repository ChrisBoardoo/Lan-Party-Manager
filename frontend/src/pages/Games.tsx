import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Gamepad2, Swords, Timer } from 'lucide-react'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useAuth } from '../contexts/AuthContext'
import { useLoad } from '../hooks/useLoad'
import { trackingApi } from '../lib/api'
import { visibleGames } from '../lib/trackedGames'
import GameFinderTab from '../components/GameFinderTab'
import LolTrackerTab from '../components/LolTrackerTab'
import GameTimeTab from '../components/GameTimeTab'
import TrackedGamesTab from '../components/TrackedGamesTab'
import LoadError from '../components/ui/LoadError'

type GamesTab = 'lol' | 'gametime' | 'finder' | 'tracking'

// Games: what the crew plays, as tabs like Arena. The LoL tracker is a game
// followed over the LAN, not a tournament — so it lives here, first and open
// by default when lol_stats is on. Game time (what the desktop apps saw the
// crew play) comes next; the finder needs the games library flag. Game
// tracking (the tracked games beyond LoL, backend tracked_games.py) is last,
// right of the finder, as soon as one game is visible: switched on, or any
// registered one for an admin, who may look before switching it on. The
// registry is empty until a game ships — no game, no tab.
// The route is reachable when any flag is on (App.tsx), a tracked game's
// included: then its tab is the only one, and the page waits for the list.
export default function Games() {
  const { t } = useTranslation()
  const { lolStatsEnabled, gametimeEnabled, gamesEnabled, trackingEnabled } = useAppConfig()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [picked, setPicked] = useState<GamesTab | null>(null)
  const tracked = useLoad(() => trackingApi.games(), [])
  const trackedGames = visibleGames(tracked.data ?? [], isAdmin)
  // A failed load still shows the tab when a game is known to be on, so the
  // error and its retry have somewhere to show.
  const showTracking = trackedGames.length > 0 || (!!tracked.error && trackingEnabled)

  const tabs = [
    ...(lolStatsEnabled ? [['lol', t('games.tabLol'), Swords] as const] : []),
    ...(gametimeEnabled ? [['gametime', t('games.tabGametime'), Timer] as const] : []),
    ...(gamesEnabled ? [['finder', t('games.finderTitle'), Gamepad2] as const] : []),
    ...(showTracking ? [['tracking', t('games.tabTracking'), Activity] as const] : []),
  ]
  // The first tab until one is picked — and again if the picked one's flag goes off.
  const tab = tabs.find(([key]) => key === picked)?.[0] ?? tabs[0]?.[0]

  return (
    <main className="max-w-4xl mx-auto px-6 py-12">
      <div className="mb-12">
        <div className="font-mono-label text-accent mb-3">{t('games.tagline')}</div>
        <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
          {t('games.heroLine1')}
          <br />
          <span className="text-accent">{t('games.heroLine2')}</span>
        </h1>
      </div>

      <div className="flex gap-px border-b border-border mb-8 overflow-x-auto">
        {tabs.map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setPicked(key)}
            className={`flex items-center gap-2 px-4 py-3 font-mono-label border-b-2 -mb-px transition-colors duration-150 whitespace-nowrap ${
              tab === key
                ? 'border-accent text-accent'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon size={14} strokeWidth={1.5} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'lol' && <LolTrackerTab />}
      {tab === 'gametime' && <GameTimeTab />}
      {tab === 'finder' && <GameFinderTab />}
      {tab === 'tracking' && (
        tracked.error
          ? <LoadError message={tracked.error} onRetry={tracked.retry} />
          : <TrackedGamesTab games={trackedGames} isAdmin={isAdmin} />
      )}
      {/* Only a tracked game opened the page and its list is still on its way. */}
      {tab === undefined && tracked.loading && <div className="h-40 bg-muted animate-pulse" />}
    </main>
  )
}
