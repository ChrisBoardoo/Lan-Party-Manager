/** Pure navigation helpers shared by Navbar (desktop/web) and MobileBottomNav (mobile PWA). */

export interface NavFlags {
  treasuryEnabled: boolean
  prizesEnabled: boolean
  planningEnabled: boolean
  streamsEnabled: boolean
  gamesEnabled: boolean
  lolStatsEnabled: boolean
  gametimeEnabled: boolean
  trackingEnabled: boolean
  minigamesEnabled: boolean
  cardsEnabled: boolean
  merchEnabled: boolean
  merchHasItems: boolean
  cravingChatEnabled: boolean
}

export type NavItemId =
  | 'hub'
  | 'chat'
  | 'events'
  | 'planning'
  | 'finances'
  | 'prizes'
  | 'arena'
  | 'games'
  | 'minigames'
  | 'media'
  | 'collection'
  | 'streams'
  | 'merch'
  | 'settings'
  | 'audit'

export interface NavEntry {
  id: NavItemId
  to: string
  labelKey: string
  /** Optional compact label for tight slots (bottom tab bar / desktop top bar). */
  shortLabelKey?: string
}

export interface MenuSection {
  id: 'lan' | 'games' | 'crew' | 'admin'
  labelKey: string
  items: NavEntry[]
}

export function hasGamesNav(flags: NavFlags): boolean {
  return flags.gamesEnabled || flags.lolStatsEnabled || flags.gametimeEnabled || flags.trackingEnabled
}

/** True when `pathname` belongs to the destination `to` (handles nested routes
 *  like /events/42, /tournaments/7/bracket, /collection/3 and /duels/5). */
export function isNavActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  if (to === '/games') {
    return pathname === '/games' || pathname.startsWith('/games/') || pathname === '/games-finder'
  }
  if (to === '/minigames') {
    return pathname === '/minigames' || pathname === '/duels' || pathname.startsWith('/duels/')
  }
  return pathname === to || pathname.startsWith(`${to}/`)
}

/** Primary direct shortcuts in the desktop/web top bar (up to 6 crisp items so
 *  every label stays readable from lg / 1024px up, including the 1456px desktop app). */
export function desktopPrimaryTabs(flags: NavFlags): NavEntry[] {
  return [
    { id: 'hub', to: '/', labelKey: 'nav.hub' },
    ...(flags.cravingChatEnabled ? [{ id: 'chat' as const, to: '/craving-chat', labelKey: 'nav.cravingChat' }] : []),
    { id: 'events', to: '/events', labelKey: 'nav.lanParty', shortLabelKey: 'nav.lanShort' },
    { id: 'arena', to: '/tournaments', labelKey: 'nav.arena' },
    ...(hasGamesNav(flags) ? [{ id: 'games' as const, to: '/games', labelKey: 'nav.games' }] : []),
    { id: 'media', to: '/media', labelKey: 'nav.media' },
  ]
}

/** The 4 pinned routes on the mobile bottom tab bar (slot 5 is always "More").
 *  Chat takes slot 2 whenever enabled; otherwise Media moves up so the 4 tabs
 *  stay useful even on instances without Craving Chat. */
export function mobileBottomTabs(flags: NavFlags): NavEntry[] {
  return [
    { id: 'hub', to: '/', labelKey: 'nav.hub' },
    flags.cravingChatEnabled
      ? { id: 'chat', to: '/craving-chat', labelKey: 'nav.cravingChat' }
      : { id: 'media', to: '/media', labelKey: 'nav.media' },
    { id: 'events', to: '/events', labelKey: 'nav.lanParty', shortLabelKey: 'nav.lanShort' },
    { id: 'arena', to: '/tournaments', labelKey: 'nav.arena' },
  ]
}

/** Categorized complete feature map shared by the desktop "Menu" panel and the
 *  mobile "More" sheet. Only non-empty sections and enabled features appear. */
export function menuSections(flags: NavFlags, isAdmin: boolean): MenuSection[] {
  const hasGames = hasGamesNav(flags)

  const lan: NavEntry[] = [
    { id: 'events', to: '/events', labelKey: 'nav.lanParty' },
    ...(flags.planningEnabled ? [{ id: 'planning' as const, to: '/planning', labelKey: 'nav.planning' }] : []),
    ...(flags.treasuryEnabled ? [{ id: 'finances' as const, to: '/finances', labelKey: 'nav.treasury' }] : []),
    ...(flags.prizesEnabled ? [{ id: 'prizes' as const, to: '/prizes', labelKey: 'nav.prizes' }] : []),
  ]

  const games: NavEntry[] = [
    { id: 'arena', to: '/tournaments', labelKey: 'nav.arena' },
    ...(hasGames ? [{ id: 'games' as const, to: '/games', labelKey: 'nav.games' }] : []),
    ...(flags.minigamesEnabled ? [{ id: 'minigames' as const, to: '/minigames', labelKey: 'nav.minigames' }] : []),
    ...(flags.streamsEnabled ? [{ id: 'streams' as const, to: '/streams', labelKey: 'nav.live' }] : []),
  ]

  const crew: NavEntry[] = [
    ...(flags.cravingChatEnabled ? [{ id: 'chat' as const, to: '/craving-chat', labelKey: 'nav.cravingChat' }] : []),
    { id: 'media', to: '/media', labelKey: 'nav.media' },
    ...(flags.cardsEnabled ? [{ id: 'collection' as const, to: '/collection', labelKey: 'nav.collection' }] : []),
    ...(flags.merchEnabled && flags.merchHasItems ? [{ id: 'merch' as const, to: '/merch', labelKey: 'nav.merch' }] : []),
  ]

  const admin: NavEntry[] = isAdmin
    ? [
        { id: 'settings', to: '/settings', labelKey: 'nav.settings' },
        { id: 'audit', to: '/audit', labelKey: 'nav.audit' },
      ]
    : []

  const sections: MenuSection[] = []
  if (lan.length > 0) sections.push({ id: 'lan', labelKey: 'nav.sections.lan', items: lan })
  if (games.length > 0) sections.push({ id: 'games', labelKey: 'nav.sections.games', items: games })
  if (crew.length > 0) sections.push({ id: 'crew', labelKey: 'nav.sections.crew', items: crew })
  if (admin.length > 0) sections.push({ id: 'admin', labelKey: 'nav.sections.admin', items: admin })
  return sections
}

/** True when the desktop "Menu" button should highlight because the current
 *  route is not one of the 5 primary top-bar links (nor /profile or /settings,
 *  which each have their own direct right-side link). */
export function isDesktopMenuActive(pathname: string, flags: NavFlags, isAdmin: boolean): boolean {
  if (desktopPrimaryTabs(flags).some((tab) => isNavActive(pathname, tab.to))) return false
  if (isNavActive(pathname, '/profile')) return false
  if (isAdmin && isNavActive(pathname, '/settings')) return false
  return menuSections(flags, isAdmin).some((s) => s.items.some((item) => isNavActive(pathname, item.to)))
}

/** True when the mobile "More" tab should highlight because the current route
 *  is not one of the 4 pinned bottom tabs (nor /profile). */
export function isMoreTabActive(pathname: string, flags: NavFlags, isAdmin: boolean): boolean {
  if (mobileBottomTabs(flags).some((tab) => isNavActive(pathname, tab.to))) return false
  if (isNavActive(pathname, '/profile')) return false
  return menuSections(flags, isAdmin).some((s) => s.items.some((item) => isNavActive(pathname, item.to)))
}
