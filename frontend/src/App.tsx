import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { AppConfigProvider, useAppConfig } from './contexts/AppConfigContext'
import { UpcomingEventProvider } from './contexts/UpcomingEventContext'
import { ActivityFeedProvider } from './contexts/ActivityFeedContext'
import { CosmeticsProvider } from './contexts/CosmeticsContext'
import { ToastProvider } from './contexts/ToastContext'
import { ConfirmProvider } from './contexts/ConfirmContext'
import { usePresenceHeartbeat } from './hooks/usePresenceHeartbeat'
import { usePushBackground } from './hooks/usePushBackground'
import { ReactNode, Suspense, useState } from 'react'
import LoadError from './components/ui/LoadError'
import { apiErrorMessage } from './lib/apiError'
import { lazyWithRetry } from './lib/lazyWithRetry'

import Login from './pages/Login'
import Navbar from './components/Navbar'
import MobileBottomNav from './components/MobileBottomNav'
import Footer from './components/Footer'
import AnnouncementBanner from './components/AnnouncementBanner'
import PwaInstallBanner from './components/PwaInstallBanner'
import TrophyVoteModal from './components/trophies/TrophyVoteModal'
import AchievementToast from './components/achievements/AchievementToast'
import WhatsNewModal from './components/WhatsNewModal'
import { markWhatsNewSeen, unseenWhatsNewItems } from './lib/whatsNew'

// Code-split every page behind lazyWithRetry so /login, /kiosk, and mobile
// launches download only the route they actually open (cutting initial JS by
// more than half) while recovering automatically if a chunk hash rotates after
// a deploy.
const Register = lazyWithRetry(() => import('./pages/Register'))
const ForgotPassword = lazyWithRetry(() => import('./pages/ForgotPassword'))
const ResetPassword = lazyWithRetry(() => import('./pages/ResetPassword'))
const DiscordComplete = lazyWithRetry(() => import('./pages/DiscordComplete'))
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'))
const CravingChatPage = lazyWithRetry(() => import('./pages/CravingChatPage'))
const Profile = lazyWithRetry(() => import('./pages/Profile'))
const PlayerProfile = lazyWithRetry(() => import('./pages/PlayerProfile'))
const Finances = lazyWithRetry(() => import('./pages/Finances'))
const Prizes = lazyWithRetry(() => import('./pages/Prizes'))
const Planning = lazyWithRetry(() => import('./pages/Planning'))
const Tournaments = lazyWithRetry(() => import('./pages/Tournaments'))
const TournamentBracketPage = lazyWithRetry(() => import('./pages/TournamentBracketPage'))
const Events = lazyWithRetry(() => import('./pages/Events'))
const EventDetailPage = lazyWithRetry(() => import('./pages/EventDetailPage'))
const Streams = lazyWithRetry(() => import('./pages/Streams'))
const Media = lazyWithRetry(() => import('./pages/Media'))
const Settings = lazyWithRetry(() => import('./pages/Settings'))
const AuditLog = lazyWithRetry(() => import('./pages/AuditLog'))
const Kiosk = lazyWithRetry(() => import('./pages/Kiosk'))
const RecapPage = lazyWithRetry(() => import('./pages/RecapPage'))
const SharedRecapPage = lazyWithRetry(() =>
  import('./pages/RecapPage').then((m) => ({ default: m.SharedRecapPage })),
)
const SharedSetupPage = lazyWithRetry(() => import('./pages/SharedSetupPage'))
const MiniGamesPage = lazyWithRetry(() => import('./pages/MiniGamesPage'))
const BotGamePage = lazyWithRetry(() => import('./pages/BotGamePage'))
const DuelPage = lazyWithRetry(() => import('./pages/DuelPage'))
const CollectionPage = lazyWithRetry(() => import('./pages/CollectionPage'))
const Games = lazyWithRetry(() => import('./pages/Games'))
const MerchPage = lazyWithRetry(() => import('./pages/MerchPage'))

function Protected({ children }: { children: ReactNode }) {
  const { user, isLoading, sessionError, retrySession } = useAuth()
  const { t } = useTranslation()

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center">
        <span className="font-mono-label text-muted-foreground animate-pulse">
          {t('common.loading')}
        </span>
      </div>
    )
  }

  // The server didn't answer the start-up check (Pi restarting, Wi-Fi gone):
  // the member is still signed in, so no login page, a retry instead.
  if (!user && sessionError) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center px-4">
        <div className="w-full max-w-lg">
          <LoadError message={apiErrorMessage(sessionError, t)} onRetry={retrySession} />
        </div>
      </div>
    )
  }

  if (!user) return <Navigate to="/login" replace />
  return <>{children}</>
}

// Guards the Treasury page: if an admin has hidden the feature, deep-linking
// to /finances bounces back to the hub instead of rendering it.
function TreasuryOnly({ children }: { children: ReactNode }) {
  const { treasuryEnabled } = useAppConfig()
  if (!treasuryEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// Same idea for the Prizes page, which is only present when the feature is on.
// Waits for /public-config first — same fix as MiniGamesOnly/GamesOnly below: the
// flag starts false, so judging on a cold load (a pasted link, a hard refresh)
// would bounce a perfectly valid URL back to the hub before the real value arrives.
function PrizesOnly({ children }: { children: ReactNode }) {
  const { prizesEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!prizesEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// Planning ("Calendar View") is opt-in; deep-linking to /planning while it's off
// bounces back to the hub. Same configLoaded fix as PrizesOnly above.
function PlanningOnly({ children }: { children: ReactNode }) {
  const { planningEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!planningEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// The post-event recap is opt-in; deep-linking to a recap while it's off bounces
// back to the hub. Same configLoaded fix as PrizesOnly above.
function RecapOnly({ children }: { children: ReactNode }) {
  const { recapEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!recapEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// Live (Twitch) is on by default; an admin without a streamer in their ranks can
// opt out, which bounces deep-links to /streams back to the hub same as Treasury.
function StreamsOnly({ children }: { children: ReactNode }) {
  const { streamsEnabled } = useAppConfig()
  if (!streamsEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// Mini-games are opt-in. The feature's main entry point is a tab under Arena, but
// /minigames stays a real route (shareable link, Hub card target) and so needs the
// same deep-link guard as every other optional feature.
function MiniGamesOnly({ children }: { children: ReactNode }) {
  const { minigamesEnabled, configLoaded } = useAppConfig()
  // Wait for /public-config before deciding. The flag starts false, so judging on a
  // cold load — a pasted link, a hard refresh — would bounce a perfectly valid URL
  // back to the hub before the real value ever arrived.
  if (!configLoaded) return <ConfigGate />
  if (!minigamesEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// A duel's page (chess between two members): opt-in, and only with mini-games
// on. Same deep-link guard: a notification opens /duels/<id> on a cold load.
function DuelsOnly({ children }: { children: ReactNode }) {
  const { duelsEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!duelsEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// Cards are opt-in: same deep-link guard as MiniGamesOnly.
function CardsOnly({ children }: { children: ReactNode }) {
  const { cardsEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!cardsEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// The Games page is opt-in, same guard shape as MiniGamesOnly (waits for
// /public-config since the flags start false, so a fresh deep-link isn't
// bounced before the real value arrives). Any of its features opens it: the
// finder (games library), the League of Legends tracker, the game time or a
// tracked game (Game tracking).
function GamesOnly({ children }: { children: ReactNode }) {
  const { gamesEnabled, lolStatsEnabled, gametimeEnabled, trackingEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!gamesEnabled && !lolStatsEnabled && !gametimeEnabled && !trackingEnabled) return <Navigate to="/" replace />
  return <>{children}</>
}

// The merch showcase: members only while it's on, admins always — they fill the
// catalogue before switching it on (the server lets them through too).
function MerchOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { merchEnabled, configLoaded } = useAppConfig()
  if (!configLoaded) return <ConfigGate />
  if (!merchEnabled && user?.role !== 'admin') return <Navigate to="/" replace />
  return <>{children}</>
}

function ConfigGate() {
  const { t } = useTranslation()
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <span className="font-mono-label text-muted-foreground animate-pulse">
        {t('common.loading')}
      </span>
    </div>
  )
}

// "What's new" (lib/whatsNew.ts), after /public-config: the features switched
// on here that this device hasn't been shown yet, each one once.
function WhatsNewGate() {
  const { configLoaded } = useAppConfig()
  return configLoaded ? <WhatsNewOnce /> : null
}

function WhatsNewOnce() {
  const config = useAppConfig()
  // Read once: the list doesn't change while the screen is open.
  const [items, setItems] = useState(() => unseenWhatsNewItems(config))
  if (items.length === 0) return null
  return (
    <WhatsNewModal
      items={items}
      onClose={() => {
        markWhatsNewSeen(items)
        setItems([])
      }}
    />
  )
}

function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] sm:pb-0">
      <Navbar />
      <AnnouncementBanner />
      <PwaInstallBanner />
      <div className="flex-1">{children}</div>
      <Footer />
      <MobileBottomNav />
      <TrophyVoteModal />
      <AchievementToast />
      <WhatsNewGate />
    </div>
  )
}

function AppRoutes() {
  const { user, isLoading } = useAuth()
  const { pushEnabled } = useAppConfig()
  const { t } = useTranslation()
  usePresenceHeartbeat(!!user)
  usePushBackground(user?.id ?? null, pushEnabled)

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-background flex items-center justify-center">
        <span className="font-mono-label text-muted-foreground animate-pulse">
          {t('common.loading')}
        </span>
      </div>
    )
  }

  return (
    <Suspense fallback={<ConfigGate />}>
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register />} />
      <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <ForgotPassword />} />
      <Route path="/reset-password" element={user ? <Navigate to="/" replace /> : <ResetPassword />} />
      <Route path="/auth/discord/complete" element={<DiscordComplete />} />

      {/* Big-screen kiosk: fullscreen, no Navbar/Layout, token-authorized (no
          user session). Renders unattended on the projector all weekend. */}
      <Route path="/kiosk" element={<Kiosk />} />

      {/* Public recap: like the kiosk, no Navbar/Layout and no user session —
          authorized by its share token alone. Never carries money. */}
      <Route path="/recap/shared" element={<SharedRecapPage />} />

      {/* Public setup share: same shape — no Navbar/Layout, no user session,
          authorized by its share token alone. Username, avatar, components and
          photos only: never an email, never a phone. No SetupOnly guard, because
          the token dependency already 404s when the feature is off and a guard
          would need AppConfigContext, which requires a logged-in user. */}
      <Route path="/setup/shared" element={<SharedSetupPage />} />

      <Route path="/" element={<Protected><Layout><Dashboard /></Layout></Protected>} />
      <Route path="/craving-chat" element={<Protected><Layout><CravingChatPage /></Layout></Protected>} />
      <Route path="/profile" element={<Protected><Layout><Profile /></Layout></Protected>} />
      <Route path="/players/:userId" element={<Protected><Layout><PlayerProfile /></Layout></Protected>} />
      <Route path="/events" element={<Protected><Layout><Events /></Layout></Protected>} />
      <Route path="/events/:id" element={<Protected><Layout><EventDetailPage /></Layout></Protected>} />
      <Route path="/events/:eventId/recap" element={<Protected><Layout><RecapOnly><RecapPage /></RecapOnly></Layout></Protected>} />
      <Route path="/finances" element={<Protected><Layout><TreasuryOnly><Finances /></TreasuryOnly></Layout></Protected>} />
      <Route path="/prizes" element={<Protected><Layout><PrizesOnly><Prizes /></PrizesOnly></Layout></Protected>} />
      <Route path="/planning" element={<Protected><Layout><PlanningOnly><Planning /></PlanningOnly></Layout></Protected>} />
      <Route path="/tournaments" element={<Protected><Layout><Tournaments /></Layout></Protected>} />
      <Route path="/tournaments/:id/bracket" element={<Protected><Layout><TournamentBracketPage /></Layout></Protected>} />
      <Route path="/streams" element={<Protected><Layout><StreamsOnly><Streams /></StreamsOnly></Layout></Protected>} />
      <Route path="/media" element={<Protected><Layout><Media /></Layout></Protected>} />
      <Route path="/minigames" element={<Protected><Layout><MiniGamesOnly><MiniGamesPage /></MiniGamesOnly></Layout></Protected>} />
      {/* Before /duels/:id: "bot" is not a duel's id. */}
      <Route path="/duels/bot" element={<Protected><Layout><DuelsOnly><BotGamePage /></DuelsOnly></Layout></Protected>} />
      <Route path="/duels/:id" element={<Protected><Layout><DuelsOnly><DuelPage /></DuelsOnly></Layout></Protected>} />
      <Route path="/collection" element={<Protected><Layout><CardsOnly><CollectionPage /></CardsOnly></Layout></Protected>} />
      <Route path="/collection/:userId" element={<Protected><Layout><CardsOnly><CollectionPage /></CardsOnly></Layout></Protected>} />
      <Route path="/games" element={<Protected><Layout><GamesOnly><Games /></GamesOnly></Layout></Protected>} />
      <Route path="/games-finder" element={<Navigate to="/games" replace />} />
      <Route path="/merch" element={<Protected><Layout><MerchOnly><MerchPage /></MerchOnly></Layout></Protected>} />
      <Route path="/settings" element={<Protected><Layout><Settings /></Layout></Protected>} />
      <Route path="/audit" element={<Protected><Layout><AuditLog /></Layout></Protected>} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
        <AuthProvider>
          <AppConfigProvider>
            <UpcomingEventProvider>
              {/* The tab's one activity socket, shared by the Hub and the trophy
                  vote modal; above the routes so it outlives Layout's remounts. */}
              <ActivityFeedProvider>
                {/* Avatar frames and name colours of the crew, by member id. */}
                <CosmeticsProvider>
                  <AppRoutes />
                </CosmeticsProvider>
              </ActivityFeedProvider>
            </UpcomingEventProvider>
          </AppConfigProvider>
        </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
