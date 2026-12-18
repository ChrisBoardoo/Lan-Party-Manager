import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Info, Gamepad2, Shirt } from 'lucide-react'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { achievementsApi } from '../lib/api'
import AboutModal from './ui/AboutModal'
import WhatsNewModal from './WhatsNewModal'
import { markWhatsNewSeen, whatsNewItems } from '../lib/whatsNew'
import LanguageToggle from './ui/LanguageToggle'
import ExternalLink from './ui/ExternalLink'
import LanGamesModal from './ui/LanGamesModal'

export default function Footer() {
  const { t } = useTranslation()
  const config = useAppConfig()
  const { merchEnabled, merchHasItems, achievementsEnabled } = config
  const { user } = useAuth()
  const toast = useToast()
  const [showAbout, setShowAbout] = useState(false)
  const [showWhatsNew, setShowWhatsNew] = useState(false)
  const [showGames, setShowGames] = useState(false)
  const easterClicksRef = useRef<number[]>([])

  const handleVersionTap = () => {
    if (!user || !achievementsEnabled) return
    const now = Date.now()
    const recent = easterClicksRef.current.filter((ts) => now - ts < 3000)
    recent.push(now)
    easterClicksRef.current = recent
    if (recent.length >= 5) {
      easterClicksRef.current = []
      achievementsApi
        .recordClientEvent('secret_easter_egg')
        .then((res) => {
          if (res.unlocked) {
            toast.push(t('achievements.easterEggFound'), 'success')
          }
        })
        .catch(() => {})
    }
  }

  return (
    <footer className="border-t border-border mt-16 py-6 px-6">
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <button
          onClick={() => setShowAbout(true)}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-accent transition-colors duration-150"
          title={t('footer.aboutTitle')}
        >
          <Info size={12} strokeWidth={1.5} />
          <span className="font-mono-label text-[11px]">{t('footer.aboutTitle')}</span>
        </button>

        {/* The crew's merch (pages/MerchPage.tsx): a permanent entry, so the
            footer rather than the navbar, and only once there's something to
            see. The icon alone takes the accent, to be noticed without
            breaking the line. */}
        {merchEnabled && merchHasItems && (
          <>
            <span className="w-px h-3 bg-border hidden sm:block" />
            <Link
              to="/merch"
              className="flex items-center gap-1.5 text-muted-foreground hover:text-accent transition-colors duration-150"
              title={t('footer.merchTitle')}
            >
              <Shirt size={12} strokeWidth={1.5} className="text-accent" />
              <span className="font-mono-label text-[11px]">{t('footer.merchLabel')}</span>
            </Link>
          </>
        )}

        <span className="w-px h-3 bg-border hidden sm:block" />

        <button
          type="button"
          onClick={handleVersionTap}
          className="font-mono-label text-muted-foreground text-[11px] hover:text-accent transition-colors cursor-default"
        >
          1.9.0
        </button>

        <span className="w-px h-3 bg-border hidden sm:block" />

        <ExternalLink
          href="https://www.lanpartymanager.com"
          className="flex items-center gap-1.5 text-muted-foreground hover:text-accent transition-colors duration-150"
          title="LAN Party Manager"
        >
          <span className="font-mono-label text-[11px]">2026 - LANPARTYMANAGER</span>
        </ExternalLink>

        <span className="w-px h-3 bg-border hidden sm:block" />

        <button
          type="button"
          onClick={() => setShowGames(true)}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-accent transition-colors duration-150"
          title={t('footer.lanGamesTitle')}
        >
          <Gamepad2 size={12} strokeWidth={1.5} />
          <span className="font-mono-label text-[11px]">{t('footer.lanGamesLabel')}</span>
        </button>

        <span className="w-px h-3 bg-border hidden sm:block" />

        <LanguageToggle />
      </div>

      {showAbout && (
        <AboutModal
          onClose={() => setShowAbout(false)}
          onWhatsNew={() => {
            setShowAbout(false)
            setShowWhatsNew(true)
          }}
        />
      )}
      {showWhatsNew && (
        <WhatsNewModal
          items={whatsNewItems(config)}
          onClose={() => {
            markWhatsNewSeen(whatsNewItems(config))
            setShowWhatsNew(false)
          }}
        />
      )}
      {showGames && <LanGamesModal onClose={() => setShowGames(false)} />}
    </footer>
  )
}
