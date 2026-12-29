import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react'
import { settingsApi } from '../lib/api'
import { useAuth } from './AuthContext'

// Currency symbols the admin can pick from — keep in sync with the backend
// ALLOWED_CURRENCIES set in router_settings.py.
export const CURRENCIES = ['€', '$', '£'] as const
export const DEFAULT_CURRENCY = '€'

interface AppConfigContextType {
  currency: string
  treasuryEnabled: boolean
  sponsorsEnabled: boolean
  prizesEnabled: boolean
  planningEnabled: boolean
  gearEnabled: boolean
  groceriesEnabled: boolean
  recapEnabled: boolean
  setupEnabled: boolean
  streamsEnabled: boolean
  checklistEnabled: boolean
  merchSizeEnabled: boolean
  minigamesEnabled: boolean
  gamesEnabled: boolean
  cravingChatEnabled: boolean
  trophiesEnabled: boolean
  lolStatsEnabled: boolean
  /** Game time detected by the desktop app (Games > Game time). */
  gametimeEnabled: boolean
  xpEnabled: boolean
  /** The monthly contract: on only with XP on (the server checks both). */
  questsEnabled: boolean
  cardsEnabled: boolean
  /** Card trades (needs cards on) — backend card_trades.py. */
  cardsTradingEnabled: boolean
  /** Avatar frames bought with spendable XP (needs XP on) — backend cosmetics.py. */
  avatarFramesEnabled: boolean
  /** Web Push to members' devices (backend router_push.py, lib/push.ts). */
  pushEnabled: boolean
  /** The crew's game servers on a LAN's page and the kiosk (backend router_servers.py). */
  serversEnabled: boolean
  /** The crew's merch showcase (backend router_merch.py). */
  merchEnabled: boolean
  /** The showcase has at least one item: the footer's link waits for it. */
  merchHasItems: boolean
  /** Duels: chess between two members, in the mini-games page (backend duels.py). */
  duelsEnabled: boolean
  /** At least one tracked game (backend tracked_games.py) is switched on —
   *  Games > Game tracking. False while the server's registry is empty. */
  trackingEnabled: boolean
  /** Tournament XP predictions (requires xp_enabled). */
  predictionsEnabled: boolean
  /** Event Meals, Chefs & Culinary Memory on the LAN page. */
  mealsEnabled: boolean
  /** Interactive 3D Floorplan & Seat Booking on the LAN page. */
  floorplanEnabled: boolean
  /** Kiosk Soundboard (requires kiosk_enabled). */
  soundboardEnabled: boolean
  /** Ambient Kiosk display enabled by admin. */
  kioskEnabled: boolean
  /** WAN Warmup express gaming sessions between LANs. */
  warmupsEnabled: boolean
  /** 100 Achievements (« Succès »), daily streaks & unified notifications. */
  achievementsEnabled: boolean
  /** Collaborative LAN Bingo per event. */
  bingoEnabled: boolean
  /** Event Carpool & PC Trunk sharing per event. */
  carpoolEnabled: boolean
  /** Rotating weekly community crew challenge. */
  weeklyChallengeEnabled: boolean
  /** Opt-in Sunday evening weekly crew digest email. */
  weeklyDigestEnabled: boolean
  /** Discrete "LAN Party Manager" sign-off on Kiosk, public recap & Wrapped PNG (default ON). */
  publicSignatureEnabled: boolean
  /** Optional custom crew name & tagline shown on Navbar, Kiosk, Recap & Wrapped poster. */
  crewName: string | null
  crewTagline: string | null
  /** False until the first /public-config response lands. Route guards for opt-in
   *  features must wait for this: their flags start false, so deciding before the
   *  config arrives bounces a legitimate deep link straight back to the hub. */
  configLoaded: boolean
  refreshConfig: () => Promise<void>
}

const AppConfigContext = createContext<AppConfigContextType | null>(null)

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY)
  // Treasury/Live default on (admin opts out); Sponsors/Prizes/Planning default off (opt-in).
  const [treasuryEnabled, setTreasuryEnabled] = useState(true)
  const [sponsorsEnabled, setSponsorsEnabled] = useState(false)
  const [prizesEnabled, setPrizesEnabled] = useState(false)
  const [planningEnabled, setPlanningEnabled] = useState(false)
  const [gearEnabled, setGearEnabled] = useState(false)
  const [groceriesEnabled, setGroceriesEnabled] = useState(false)
  const [recapEnabled, setRecapEnabled] = useState(false)
  const [setupEnabled, setSetupEnabled] = useState(false)
  const [streamsEnabled, setStreamsEnabled] = useState(true)
  const [checklistEnabled, setChecklistEnabled] = useState(false)
  const [merchSizeEnabled, setMerchSizeEnabled] = useState(true)
  const [minigamesEnabled, setMinigamesEnabled] = useState(false)
  const [gamesEnabled, setGamesEnabled] = useState(false)
  const [cravingChatEnabled, setCravingChatEnabled] = useState(true)
  const [trophiesEnabled, setTrophiesEnabled] = useState(false)
  const [lolStatsEnabled, setLolStatsEnabled] = useState(false)
  const [gametimeEnabled, setGametimeEnabled] = useState(false)
  const [xpEnabled, setXpEnabled] = useState(false)
  const [questsEnabled, setQuestsEnabled] = useState(false)
  const [cardsEnabled, setCardsEnabled] = useState(false)
  const [cardsTradingEnabled, setCardsTradingEnabled] = useState(false)
  const [avatarFramesEnabled, setAvatarFramesEnabled] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [serversEnabled, setServersEnabled] = useState(false)
  const [merchEnabled, setMerchEnabled] = useState(false)
  const [merchHasItems, setMerchHasItems] = useState(false)
  const [duelsEnabled, setDuelsEnabled] = useState(false)
  const [trackingEnabled, setTrackingEnabled] = useState(false)
  const [predictionsEnabled, setPredictionsEnabled] = useState(false)
  const [mealsEnabled, setMealsEnabled] = useState(false)
  const [floorplanEnabled, setFloorplanEnabled] = useState(false)
  const [soundboardEnabled, setSoundboardEnabled] = useState(false)
  const [kioskEnabled, setKioskEnabled] = useState(false)
  const [warmupsEnabled, setWarmupsEnabled] = useState(false)
  const [achievementsEnabled, setAchievementsEnabled] = useState(false)
  const [bingoEnabled, setBingoEnabled] = useState(false)
  const [carpoolEnabled, setCarpoolEnabled] = useState(false)
  const [weeklyChallengeEnabled, setWeeklyChallengeEnabled] = useState(false)
  const [weeklyDigestEnabled, setWeeklyDigestEnabled] = useState(false)
  const [publicSignatureEnabled, setPublicSignatureEnabled] = useState(true)
  const [crewName, setCrewName] = useState<string | null>(null)
  const [crewTagline, setCrewTagline] = useState<string | null>(null)
  const [configLoaded, setConfigLoaded] = useState(false)

  const refreshConfig = useCallback(async () => {
    try {
      const data = await settingsApi.getPublicConfig()
      setCurrency(data.currency || DEFAULT_CURRENCY)
      setTreasuryEnabled(data.treasury_enabled)
      setSponsorsEnabled(data.sponsors_enabled)
      setPrizesEnabled(data.prizes_enabled)
      setPlanningEnabled(data.planning_enabled)
      setGearEnabled(data.gear_enabled)
      setGroceriesEnabled(data.groceries_enabled)
      setRecapEnabled(data.recap_enabled)
      setSetupEnabled(data.setup_enabled)
      setStreamsEnabled(data.streams_enabled)
      setChecklistEnabled(data.checklist_enabled)
      setMerchSizeEnabled(data.merch_size_enabled)
      setMinigamesEnabled(data.minigames_enabled)
      setGamesEnabled(data.games_enabled)
      setCravingChatEnabled(data.craving_chat_enabled)
      setTrophiesEnabled(data.trophies_enabled)
      setLolStatsEnabled(data.lol_stats_enabled)
      setGametimeEnabled(!!data.gametime_enabled)
      setXpEnabled(data.xp_enabled)
      setQuestsEnabled(!!data.quests_enabled)
      setCardsEnabled(data.cards_enabled)
      setCardsTradingEnabled(!!data.cards_trading_enabled)
      setAvatarFramesEnabled(!!data.avatar_frames_enabled)
      setPushEnabled(!!data.push_enabled)
      setServersEnabled(!!data.servers_enabled)
      setMerchEnabled(!!data.merch_enabled)
      setMerchHasItems(!!data.merch_has_items)
      setDuelsEnabled(!!data.duels_enabled)
      setTrackingEnabled(!!data.tracking_enabled)
      setPredictionsEnabled(!!data.predictions_enabled)
      setMealsEnabled(!!data.meals_enabled)
      setFloorplanEnabled(!!data.floorplan_enabled)
      setSoundboardEnabled(!!data.soundboard_enabled)
      setKioskEnabled(!!data.kiosk_enabled)
      setWarmupsEnabled(!!data.warmups_enabled)
      setAchievementsEnabled(!!data.achievements_enabled)
      setBingoEnabled(!!data.bingo_enabled)
      setCarpoolEnabled(!!data.carpool_enabled)
      setWeeklyChallengeEnabled(!!data.weekly_challenge_enabled)
      setWeeklyDigestEnabled(!!data.weekly_digest_enabled)
      setPublicSignatureEnabled(data.public_signature_enabled !== false)
      setCrewName(data.crew_name ?? null)
      setCrewTagline(data.crew_tagline ?? null)
    } catch {
      setCurrency(DEFAULT_CURRENCY)
      setTreasuryEnabled(true)
      setSponsorsEnabled(false)
      setPrizesEnabled(false)
      setPlanningEnabled(false)
      setGearEnabled(false)
      setGroceriesEnabled(false)
      setRecapEnabled(false)
      setSetupEnabled(false)
      setStreamsEnabled(true)
      setChecklistEnabled(false)
      setMerchSizeEnabled(true)
      setMinigamesEnabled(false)
      setGamesEnabled(false)
      setCravingChatEnabled(true)
      setTrophiesEnabled(false)
      setLolStatsEnabled(false)
      setGametimeEnabled(false)
      setXpEnabled(false)
      setQuestsEnabled(false)
      setCardsEnabled(false)
      setCardsTradingEnabled(false)
      setPushEnabled(false)
      setServersEnabled(false)
      setMerchEnabled(false)
      setMerchHasItems(false)
      setDuelsEnabled(false)
      setTrackingEnabled(false)
      setPredictionsEnabled(false)
      setMealsEnabled(false)
      setFloorplanEnabled(false)
      setSoundboardEnabled(false)
      setKioskEnabled(false)
      setWarmupsEnabled(false)
      setAchievementsEnabled(false)
      setBingoEnabled(false)
      setCarpoolEnabled(false)
      setWeeklyChallengeEnabled(false)
      setWeeklyDigestEnabled(false)
      setPublicSignatureEnabled(true)
      setCrewName(null)
      setCrewTagline(null)
    } finally {
      // Set even on failure: a guard that waits forever is worse than one that
      // falls back to defaults and lets the user move.
      setConfigLoaded(true)
    }
  }, [])

  // The endpoint requires an authenticated user, so (re)load whenever the
  // logged-in user changes. Falls back to defaults on the login screen.
  useEffect(() => {
    if (user) refreshConfig()
  }, [user, refreshConfig])

  return (
    <AppConfigContext.Provider value={{ currency, treasuryEnabled, sponsorsEnabled, prizesEnabled, planningEnabled, gearEnabled, groceriesEnabled, recapEnabled, setupEnabled, streamsEnabled, checklistEnabled, merchSizeEnabled, minigamesEnabled, gamesEnabled, cravingChatEnabled, trophiesEnabled, lolStatsEnabled, gametimeEnabled, xpEnabled, questsEnabled, cardsEnabled, cardsTradingEnabled, avatarFramesEnabled, pushEnabled, serversEnabled, merchEnabled, merchHasItems, duelsEnabled, trackingEnabled, predictionsEnabled, mealsEnabled, floorplanEnabled, soundboardEnabled, kioskEnabled, warmupsEnabled, achievementsEnabled, bingoEnabled, carpoolEnabled, weeklyChallengeEnabled, weeklyDigestEnabled, publicSignatureEnabled, crewName, crewTagline, configLoaded, refreshConfig }}>
      {children}
    </AppConfigContext.Provider>
  )
}

export const useAppConfig = () => {
  const ctx = useContext(AppConfigContext)
  if (!ctx) throw new Error('useAppConfig must be inside AppConfigProvider')
  return ctx
}

export const useOptionalAppConfig = () => useContext(AppConfigContext)
