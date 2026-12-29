import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useChatUnread } from '../hooks/useChatUnread'
import { settingsApi } from '../lib/api'
import { desktopPrimaryTabs, isDesktopMenuActive, isNavActive, menuSections, type NavItemId } from '../lib/nav'
import ExternalLink from './ui/ExternalLink'
import CommandPalette from './CommandPalette'
import {
  LogOut, DollarSign, Trophy, LayoutDashboard, LayoutGrid, ChevronDown,
  CalendarDays, CalendarClock, Radio, ImageIcon, Settings, ShieldAlert, Gift,
  Gamepad2, MessageCircle, Shirt, Layers, Sparkles, Search, type LucideIcon,
} from 'lucide-react'

export const NAV_ICONS: Record<NavItemId, LucideIcon> = {
  hub: LayoutDashboard,
  chat: MessageCircle,
  events: CalendarDays,
  planning: CalendarClock,
  finances: DollarSign,
  prizes: Gift,
  arena: Trophy,
  games: Gamepad2,
  minigames: Sparkles,
  media: ImageIcon,
  collection: Layers,
  streams: Radio,
  merch: Shirt,
  settings: Settings,
  audit: ShieldAlert,
}

const DiscordIcon = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.073.073 0 0 1 .078.01c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.076.076 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.955 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.947 2.418-2.157 2.418z" />
  </svg>
)

export default function Navbar() {
  const { user, logout } = useAuth()
  const config = useAppConfig()
  const chatUnread = useChatUnread(config.cravingChatEnabled)
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [discordInvite, setDiscordInvite] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const menuContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setMenuOpen(false) }, [pathname])

  useEffect(() => {
    if (!user) return
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [user])

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!user) return
    settingsApi.getDiscordInvite().then((d) => setDiscordInvite(d.discord_invite_url)).catch(() => {})
  }, [user])

  const isAdmin = user?.role === 'admin'
  const primaryTabs = desktopPrimaryTabs(config)
  const allSections = menuSections(config, isAdmin)
  const mainSections = allSections.filter((s) => s.id !== 'admin')
  const adminSection = allSections.find((s) => s.id === 'admin')
  const menuActive = menuOpen || isDesktopMenuActive(pathname, config, isAdmin)
  const settingsActive = isNavActive(pathname, '/settings')
  const profileActive = isNavActive(pathname, '/profile')

  const unreadBadge = (id: NavItemId) =>
    id === 'chat' && chatUnread > 0 ? (
      <span className="font-mono text-[9px] leading-none px-1 py-0.5 bg-accent text-accent-foreground">
        {chatUnread > 99 ? '99+' : chatUnread}
      </span>
    ) : null

  const roleLabel = (role: string) => t(`nav.role.${role}`, role)

  return (
    <div ref={menuContainerRef} className="sticky top-0 z-50">
      <nav className="bg-background/95 backdrop-blur border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="w-full px-4 sm:px-6 h-14 flex items-center gap-4">
          <Link
            to="/"
            className="flex items-center gap-3 flex-shrink-0"
            title={config.crewTagline || config.crewName || undefined}
          >
            <span className="text-accent font-sans font-black text-lg tracking-tighter leading-none">
              {t('nav.brandTop')}
            </span>
            <span className="w-px h-4 bg-border" />
            <span className="font-mono-label text-[#b3b3b3] whitespace-nowrap max-w-[150px] sm:max-w-[210px] truncate">
              {config.crewName || t('nav.brandBottom')}
            </span>
          </Link>

          {/* Desktop/tablet navigation: 5 direct named shortcuts + one "Menu"
              button opening the complete categorized feature map. With 6 items
              total instead of 13, labels stay readable from lg (1024px) up —
              including the 1456px desktop app window. */}
          <div className="hidden sm:flex items-center gap-1 min-w-0 flex-1 ml-2 lg:ml-6">
            {primaryTabs.map((tab) => {
              const Icon = NAV_ICONS[tab.id]
              const active = !menuOpen && isNavActive(pathname, tab.to)
              const label = t(tab.shortLabelKey ?? tab.labelKey)
              const fullLabel = t(tab.labelKey)
              return (
                <Link
                  key={tab.to}
                  to={tab.to}
                  className={`relative flex items-center gap-1.5 px-2.5 py-2 font-mono-label-nav transition-colors duration-150 whitespace-nowrap ${
                    active ? 'text-accent' : 'text-[#b3b3b3] hover:text-foreground'
                  }`}
                  title={fullLabel}
                  aria-label={fullLabel}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={16} strokeWidth={2} />
                  <span className="hidden lg:inline">{label}</span>
                  {unreadBadge(tab.id)}
                </Link>
              )
            })}

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              aria-label={t('nav.allFeatures')}
              title={t('nav.allFeatures')}
              className={`ml-1 flex items-center gap-1.5 px-2.5 py-1.5 border font-mono-label-nav transition-colors duration-150 whitespace-nowrap ${
                menuActive
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-[#b3b3b3] hover:border-border-hover hover:text-foreground'
              }`}
            >
              <LayoutGrid size={15} strokeWidth={2} />
              <span className="hidden md:inline">{t('nav.menu')}</span>
              <ChevronDown
                size={13}
                strokeWidth={2}
                className={`transition-transform duration-150 ${menuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <div className="flex-1" />

            <div className="w-px h-4 bg-border mx-2 flex-shrink-0" />

            {user && (
              <div className="flex items-center gap-2.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  className="hidden md:inline-flex items-center gap-1.5 px-2 py-1 border border-border bg-card/60 hover:border-accent text-[#b3b3b3] hover:text-foreground transition-colors flex-shrink-0"
                  title={t('palette.shortcutHint')}
                  aria-label={t('palette.label')}
                >
                  <Search size={12} strokeWidth={2} />
                  <kbd className="font-mono text-[10px] leading-none">Ctrl+K</kbd>
                </button>
                {isAdmin && (
                  <Link
                    to="/settings"
                    className={`flex items-center justify-center p-2 transition-colors duration-150 flex-shrink-0 ${
                      settingsActive ? 'text-accent' : 'text-[#b3b3b3] hover:text-foreground'
                    }`}
                    title={t('nav.settings')}
                    aria-label={t('nav.settings')}
                    aria-current={settingsActive ? 'page' : undefined}
                  >
                    <Settings size={15} strokeWidth={2} />
                  </Link>
                )}

                <Link
                  to="/profile"
                  className="flex items-center gap-2 whitespace-nowrap group"
                  title={t('nav.player')}
                  aria-current={profileActive ? 'page' : undefined}
                >
                  {user.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={user.username}
                      className={`w-6 h-6 object-cover border transition-colors flex-shrink-0 ${
                        profileActive ? 'border-accent' : 'border-border group-hover:border-accent'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-6 h-6 bg-muted border flex items-center justify-center transition-colors flex-shrink-0 ${
                        profileActive ? 'border-accent text-accent' : 'border-border text-muted-foreground group-hover:border-accent'
                      }`}
                    >
                      <span className="text-xs font-bold">
                        {user.username[0].toUpperCase()}
                      </span>
                    </div>
                  )}
                  <span
                    className={`hidden xl:inline font-mono-label-nav transition-colors ${
                      profileActive ? 'text-accent' : 'text-[#b3b3b3] group-hover:text-foreground'
                    }`}
                  >
                    {user.username}
                  </span>
                  {user.role !== 'user' && (
                    <span className="hidden xl:inline font-mono-label text-accent text-[10px] flex-shrink-0">
                      [{roleLabel(user.role)}]
                    </span>
                  )}
                </Link>

                {discordInvite && (
                  <ExternalLink
                    href={discordInvite}
                    className="hidden lg:flex items-center p-1.5 text-[#b3b3b3] hover:text-accent transition-colors duration-150 flex-shrink-0"
                    title={t('nav.discordInvite')}
                    aria-label={t('nav.discordInvite')}
                  >
                    <DiscordIcon />
                  </ExternalLink>
                )}

                <button
                  type="button"
                  onClick={logout}
                  className="flex items-center gap-1.5 p-2 text-[#b3b3b3] hover:text-foreground transition-colors duration-150 flex-shrink-0"
                  title={t('nav.logout')}
                  aria-label={t('nav.logout')}
                >
                  <LogOut size={14} strokeWidth={2} />
                </button>
              </div>
            )}
          </div>

          {/* Mobile search + profile avatar: primary navigation lives in MobileBottomNav
              for thumb-zone reach, leaving the top bar clean and lightweight. */}
          {user && (
            <div className="sm:hidden ml-auto -mr-1.5 flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label={t('palette.label')}
                className="min-w-[40px] min-h-[44px] flex items-center justify-center text-[#b3b3b3] hover:text-accent transition-colors"
              >
                <Search size={16} strokeWidth={2} />
              </button>
              <Link
                to="/profile"
                aria-label={t('nav.player')}
                aria-current={profileActive ? 'page' : undefined}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.username}
                  className={`w-8 h-8 object-cover border transition-colors ${
                    profileActive ? 'border-accent' : 'border-border'
                  }`}
                />
              ) : (
                <div
                  className={`w-8 h-8 bg-muted border flex items-center justify-center transition-colors ${
                    profileActive ? 'border-accent text-accent' : 'border-border text-muted-foreground'
                  }`}
                >
                  <span className="text-xs font-bold">
                    {user.username[0].toUpperCase()}
                  </span>
                </div>
              )}
              </Link>
            </div>
          )}
        </div>
      </nav>
      {user && <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />}

      {/* Desktop/tablet "All features" panoramic menu panel — mirrors mobile's
          categorized "More" drawer using the exact same lib/nav.ts sections. */}
      {menuOpen && (
        <div
          role="dialog"
          aria-label={t('nav.allFeatures')}
          className="hidden sm:block absolute left-0 right-0 top-full bg-background/95 backdrop-blur border-b border-border"
        >
          <div className="max-w-5xl mx-auto px-6 py-6">
            <div className={`grid grid-cols-1 ${mainSections.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-6`}>
              {mainSections.map((section) => (
                <section key={section.id}>
                  <p className="font-mono-label text-muted-foreground text-[10px] mb-2.5">
                    // {t(section.labelKey)}
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {section.items.map((item) => {
                      const Icon = NAV_ICONS[item.id]
                      const active = isNavActive(pathname, item.to)
                      return (
                        <Link
                          key={item.to}
                          to={item.to}
                          aria-current={active ? 'page' : undefined}
                          className={`px-3 py-2.5 border flex items-center gap-2.5 transition-colors duration-150 ${
                            active
                              ? 'border-accent bg-accent/10 text-accent'
                              : 'border-border bg-card text-foreground hover:border-border-hover hover:text-accent'
                          }`}
                        >
                          <Icon size={15} strokeWidth={1.75} />
                          <span className="font-mono-label text-[11px] flex-1 truncate">{t(item.labelKey)}</span>
                          {unreadBadge(item.id)}
                        </Link>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>

            {adminSection && (
              <div className="mt-6 pt-5 border-t border-border flex flex-wrap items-center gap-3">
                <p className="font-mono-label text-accent text-[10px] mr-2">
                  // {t(adminSection.labelKey)}
                </p>
                {adminSection.items.map((item) => {
                  const Icon = NAV_ICONS[item.id]
                  const active = isNavActive(pathname, item.to)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={active ? 'page' : undefined}
                      className={`px-3 py-2 border flex items-center gap-2 transition-colors duration-150 ${
                        active
                          ? 'border-accent bg-accent/10 text-accent'
                          : 'border-border bg-card text-foreground hover:border-border-hover hover:text-accent'
                      }`}
                    >
                      <Icon size={14} strokeWidth={1.75} />
                      <span className="font-mono-label text-[11px]">{t(item.labelKey)}</span>
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
