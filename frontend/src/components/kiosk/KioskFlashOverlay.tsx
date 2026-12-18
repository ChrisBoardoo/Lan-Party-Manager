import { Camera } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { KioskFlashEvent } from '../../types'

export default function KioskFlashOverlay({ event }: { event: KioskFlashEvent }) {
  const { t } = useTranslation()

  return (
    <div
      className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm flex flex-col items-center justify-center px-[5vw] py-[4vh] animate-in fade-in duration-300"
      role="status"
      aria-live="polite"
    >
      <div className="mb-[2vh] flex items-center gap-[1vw] px-[1.6vw] py-[0.8vh] border border-accent bg-accent/15">
        <Camera size={24} className="text-accent" />
        <span className="font-mono-kiosk text-[1.4vw] text-accent tracking-widest uppercase">
          {t('flashLan.kioskBadge')}
        </span>
      </div>

      <div className="relative max-w-[78vw] max-h-[68vh] border-2 border-accent bg-black p-[1vw] shadow-[0_0_64px_rgba(255,61,0,0.45)]">
        <img
          src={event.image_url}
          alt={event.caption || t('flashLan.kioskBadge')}
          className="max-w-full max-h-[62vh] object-contain mx-auto"
        />
      </div>

      <div className="mt-[2.2vh] text-center max-w-[72vw]">
        {event.caption && (
          <p className="text-[2.2vw] font-black tracking-tight text-foreground leading-tight mb-2">
            “{event.caption}”
          </p>
        )}
        <p className="font-mono-kiosk text-[1.2vw] text-muted-foreground">
          {t('flashLan.kioskCredit', { name: event.triggered_by })}
        </p>
      </div>
    </div>
  )
}
