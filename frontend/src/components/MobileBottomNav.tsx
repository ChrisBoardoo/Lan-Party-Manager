import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LogOut, Menu, X } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useChatUnread } from '../hooks/useChatUnread'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { settingsApi } from '../lib/api'
import { isMoreTabActive, isNavActive, menuSections, mobileBottomTabs } from '../lib/nav'
import { NAV_ICONS } from './Navbar'
import ExternalLink from './ui/ExternalLink'
import LanguageToggle from './ui/LanguageToggle'

const DiscordIcon = ({ className = 'w-5 h-5' }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.073.073 0 0 1 .078.01c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.076.076 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.955 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.947 2.418-2.157 2.418z" />
  </svg>
)

/**
 * Thumb-zone bottom navigation bar + categorized "More" drawer for phones (< sm).
 * Keeps the 4 high-frequency LAN destinations (Hub, Chat with always-visible
 * unread badge, LAN, Arena) one tap away while grouping secondary, crew and
 * admin links cleanly into a 2-column brutalist sheet.
 */
export default function MobileBottomNav() {
  const { user, logout } = useAuth()
  const config = useAppConfig()
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const chatUnread = useChatUnread(config.cravingChatEnabled)
  const [menuOpen, setMenuOpen] = useState(false)
  const [discordInvite, setDiscordInvite] = useState<string | null>(null)

  useBodyScrollLock(menuOpen)

  // Close drawer on route navigation
  useEffect(() => { setMenuOpen(false) }, [pathname])

  // Close drawer on Escape
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  useEffect(() => {
    if (!user) return
    settingsApi.getDiscordInvite().then((d) => setDiscordInvite(d.discord_invite_url)).catch(() => {})
  }, [user])

  if (!user) return null

  const isAdmin = user.role === 'admin'
  const tabs = mobileBottomTabs(config)
  const sections = menuSections(config, isAdmin)
  const moreActive = menuOpen || isMoreTabActive(pathname, config, isAdmin)
  const roleLabel = (role: string) => t(`nav.role.${role}`, role)

  return (
    <>
      {/* Categorized "More" drawer sitting cleanly between the sticky top bar
          and the fixed bottom tab bar so the member never loses their anchor. */}
      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('nav.more')}
          className="sm:hidden fixed inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top))] bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 bg-background flex flex-col overflow-y-auto overscroll-contain border-t border-border"
        >
          <div className="px-4 py-5 space-y-6">
            {sections.map((section) => (
              <section key={section.id}>
                <p className="font-mono-label text-muted-foreground text-[10px] mb-2.5 px-1">
                  // {t(section.labelKey)}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {section.items.map((item) => {
                    const Icon = NAV_ICONS[item.id]
                    const active = isNavActive(pathname, item.to)
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        aria-current={active ? 'page' : undefined}
                        className={`min-h-[48px] px-3 py-3 border flex items-center gap-2.5 transition-colors duration-150 ${
                          active
                            ? 'border-accent bg-accent/10 text-accent'
                            : 'border-border bg-card text-foreground active:bg-muted'
                        }`}
                      >
                        <Icon size={16} strokeWidth={1.75} />
                        <span className="font-mono-label text-[11px] flex-1 truncate">{t(item.labelKey)}</span>
                        {item.id === 'chat' && chatUnread > 0 && (
                          <span className="font-mono text-[9px] font-bold leading-none px-1 py-0.5 bg-accent text-accent-foreground">
                            {chatUnread > 99 ? '99+' : chatUnread}
                          </span>
                        )}
                      </Link>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>

          <div className="mt-auto border-t border-border bg-card px-4 py-4 space-y-4">
            <Link
              to="/profile"
              className="flex items-center gap-3 min-h-[44px] active:opacity-80"
            >
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.username}
                  className="w-9 h-9 object-cover border border-border flex-shrink-0"
                />
              ) : (
                <div className="w-9 h-9 bg-muted border border-border flex items-center justify-center flex-shrink-0">
                  <span className="text-sm font-bold text-muted-foreground">
                    {user.username[0].toUpperCase()}
                  </span>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="font-mono-label text-foreground truncate">{user.username}</div>
                <div className="font-mono-label text-muted-foreground text-[10px]">
                  {user.role !== 'user' ? (
                    <span className="text-accent">[{roleLabel(user.role)}] · </span>
                  ) : null}
                  {t('nav.player')}
                </div>
              </div>
            </Link>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-border">
              <LanguageToggle />
              <div className="flex items-center gap-2">
                {discordInvite && (
                  <ExternalLink
                    href={discordInvite}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center border border-border text-muted-foreground active:text-accent"
                    title={t('nav.discordInvite')}
                    aria-label={t('nav.discordInvite')}
                  >
                    <DiscordIcon />
                  </ExternalLink>
                )}
                <button
                  type="button"
                  onClick={() => { logout(); setMenuOpen(false) }}
                  className="min-h-[44px] px-3 border border-border flex items-center gap-2 font-mono-label text-muted-foreground active:text-foreground"
                >
                  <LogOut size={14} strokeWidth={2} />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fixed 5-slot thumb-zone tab bar */}
      <nav
        aria-label={t('nav.bottomNavLabel')}
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-background/95 backdrop-blur border-t border-border pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-14">
          {tabs.map((tab) => {
            const Icon = NAV_ICONS[tab.id]
            const active = !menuOpen && isNavActive(pathname, tab.to)
            const showUnread = tab.id === 'chat' && chatUnread > 0
            return (
              <Link
                key={tab.to}
                to={tab.to}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 px-1 transition-colors duration-150 ${
                  active ? 'text-accent' : 'text-muted-foreground active:text-foreground'
                }`}
              >
                {active && <span className="absolute top-0 inset-x-0 h-0.5 bg-accent" aria-hidden="true" />}
                <span className="relative flex items-center justify-center">
                  <Icon size={18} strokeWidth={active ? 2.2 : 1.75} />
                  {showUnread && (
                    <span
                      className="absolute -top-1.5 -right-3 font-mono text-[9px] font-bold leading-none px-1 py-0.5 bg-accent text-accent-foreground min-w-[16px] text-center"
                      aria-label={`${chatUnread}`}
                    >
                      {chatUnread > 99 ? '99+' : chatUnread}
                    </span>
                  )}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider leading-none truncate max-w-full">
                  {t(tab.shortLabelKey ?? tab.labelKey)}
                </span>
              </Link>
            )
          })}

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? t('nav.closeMenu') : t('nav.openMenu')}
            className={`relative flex flex-col items-center justify-center gap-1 px-1 transition-colors duration-150 ${
              moreActive ? 'text-accent' : 'text-muted-foreground active:text-foreground'
            }`}
          >
            {moreActive && <span className="absolute top-0 inset-x-0 h-0.5 bg-accent" aria-hidden="true" />}
            {menuOpen ? <X size={18} strokeWidth={2.2} /> : <Menu size={18} strokeWidth={moreActive ? 2.2 : 1.75} />}
            <span className="font-mono text-[10px] uppercase tracking-wider leading-none truncate max-w-full">
              {t('nav.more')}
            </span>
          </button>
        </div>
      </nav>
    </>
  )
}
