import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Heart, Sparkles, Copy, Check } from 'lucide-react'
import QRCode from 'react-qr-code'
import { milestoneTitle } from '../../lib/milestone'
import { hasWhatsNew } from '../../lib/whatsNew'
import ExternalLink from './ExternalLink'

const SPECIAL_THANKS = [
  'HugeP', 'Powet', 'Violent Magicien', 'Chakiboule', 'Byndou',
  'Dastingo', 'SquallMax', 'Alfred', 'Michistratavu',
]

const LPM_WEBSITE_URL = 'https://lanpartymanager.com'

export default function AboutModal({ onClose, onWhatsNew }: { onClose: () => void; onWhatsNew?: () => void }) {
  const { t } = useTranslation()
  const title = milestoneTitle()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(LPM_WEBSITE_URL)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable in insecure/sandboxed context — link stays clickable above.
    }
  }

  return (
    <div
      className="fixed inset-0 bg-background/90 z-50 flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-card border border-border w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <p className="font-mono-label text-accent">{t('footer.aboutTitle')}</p>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto">
          <p className="font-mono-label text-muted-foreground text-[11px]">
            <ExternalLink
              href={LPM_WEBSITE_URL}
              className="text-foreground hover:text-accent transition-colors duration-150"
            >
              LAN Party Manager
            </ExternalLink>{' '}
            {t('footer.freeToUse')}
          </p>

          <p className="font-mono-label text-muted-foreground text-[11px] flex items-center flex-wrap gap-1.5">
            <span>{t('footer.madeByPrefix')}</span>
            <ExternalLink
              href="https://www.crosswax.net"
              className="text-foreground hover:text-accent transition-colors duration-150"
            >
              CrossWax
            </ExternalLink>
            <span>{t('footer.madeBySuffix')}</span>
            <Heart size={11} className="text-accent fill-accent flex-shrink-0" aria-hidden="true" />
          </p>

          {/* Ready-made 10-second answer when someone asks "what app is that?" */}
          <div className="border border-border bg-background/60 p-3.5 space-y-3">
            <p className="font-mono-label text-muted-foreground text-[10px]">
              {t('footer.shareTitle')}
            </p>
            <p className="text-xs text-foreground/90 leading-relaxed">
              {t('footer.sharePitch')}
            </p>
            <div className="flex items-center gap-3 pt-1">
              <div className="bg-white p-1.5 shrink-0 border border-border">
                <QRCode value={LPM_WEBSITE_URL} size={58} level="M" />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <ExternalLink
                  href={LPM_WEBSITE_URL}
                  className="block font-mono text-[11px] text-accent hover:underline truncate"
                >
                  lanpartymanager.com
                </ExternalLink>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-border hover:border-accent font-mono-label text-[10px] text-foreground transition-colors"
                >
                  {copied ? (
                    <>
                      <Check size={11} className="text-emerald-400" aria-hidden="true" />
                      {t('footer.linkCopied')}
                    </>
                  ) : (
                    <>
                      <Copy size={11} aria-hidden="true" />
                      {t('footer.copyLink')}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div>
            <p className="font-mono-label text-muted-foreground text-[10px] mb-2">
              {t('footer.specialThanks')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SPECIAL_THANKS.map((name) => (
                <span
                  key={name}
                  className="font-mono-label text-foreground text-[10px] border border-border px-2 py-1"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-border">
            <p className="font-mono-label text-muted-foreground text-[10px]">1.9.1</p>
            {title && <p className="font-mono-label text-accent text-[11px] mt-1">{title}</p>}
            {onWhatsNew && hasWhatsNew() && (
              <button
                type="button"
                onClick={onWhatsNew}
                className="mt-3 flex items-center gap-1.5 font-mono-label text-[10px] text-muted-foreground hover:text-accent transition-colors duration-150"
              >
                <Sparkles size={11} aria-hidden="true" /> {t('whatsNew.title')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
