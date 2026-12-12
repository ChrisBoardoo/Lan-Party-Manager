import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, X } from 'lucide-react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const DISMISS_KEY = 'lpm_pwa_install_dismissed'

function isStandaloneOrEmbedded(): boolean {
  if (typeof window === 'undefined') return true
  if (window.self !== window.top) return true
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  return (window.navigator as unknown as { standalone?: boolean }).standalone === true
}

/** Discreet bottom-above-nav prompt shown only when the browser fires
 *  `beforeinstallprompt` (Chrome/Edge Android/Desktop), never in standalone
 *  PWA mode or inside the Windows desktop app's iframe. */
export default function PwaInstallBanner() {
  const { t } = useTranslation()
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    if (isStandaloneOrEmbedded()) return
    try {
      if (localStorage.getItem(DISMISS_KEY) === '1') return
    } catch {
      // Ignore storage errors
    }

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    const onInstalled = () => setDeferred(null)

    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!deferred) return null

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // Ignore
    }
    setDeferred(null)
  }

  const install = async () => {
    const ev = deferred
    setDeferred(null)
    try {
      await ev.prompt()
      await ev.userChoice
    } catch {
      // Ignore user cancellation errors
    }
  }

  return (
    <div className="border-b border-border bg-card">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          <Download size={14} strokeWidth={2} className="text-accent shrink-0" />
          <p className="text-xs sm:text-sm text-muted-foreground truncate">
            <span className="text-foreground font-bold mr-1.5">{t('pwaInstall.title')}</span>
            <span className="hidden sm:inline">{t('pwaInstall.desc')}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={install}
            className="px-3 py-1.5 bg-accent text-accent-foreground font-mono-label text-[10px] font-bold hover:opacity-85 transition-opacity"
          >
            {t('pwaInstall.action')}
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('common.close')}
            className="p-1 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X size={14} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  )
}
