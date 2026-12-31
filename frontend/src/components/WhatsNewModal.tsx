import { useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bell, Box, CalendarClock, Car, Coins, Cpu, Crosshair, Dices, Flame, Gamepad2, Grid3X3, Layers, Mail, Medal, MessageCircle, Radio, Server, Shirt, Sparkles, Swords, TrendingUp, Trophy, UserCheck, Utensils, Volume2, X, Zap,
  type LucideIcon,
} from 'lucide-react'
import { APP_VERSION, milestoneTitle } from '../lib/milestone'
import type { WhatsNewItem } from '../lib/whatsNew'
import Button from './ui/Button'

const ICONS: Record<string, LucideIcon> = {
  tracking: Gamepad2,
  tournaments: Trophy,
  planning: CalendarClock,
  souvenirs: Layers,
  duels: Swords,
  trophies: Medal,
  push: Bell,
  servers: Server,
  merch: Shirt,
  chat: MessageCircle,
  draw: Dices,
  chessBot: Cpu,
  floorplan: Box,
  predictions: Coins,
  meals: Utensils,
  soundboard: Volume2,
  wrapped: Sparkles,
  warmups: Zap,
  achievements: Trophy,
  profileTabs: UserCheck,
  liveLan: Radio,
  flashMatchPush: Bell,
  bingoLan: Grid3X3,
  tournamentFormats: Trophy,
  arenaGamesOverhaul: TrendingUp,
  cs2Gsi: Crosshair,
  damascusFrame: Sparkles,
  floorplanV2: Box,
  hubPulse: Sparkles,
  rivalries: Swords,
  carpool: Car,
  weeklyChallenge: Flame,
  chromaTron: Sparkles,
  sundayDigest: Mail,
  cravingChatInstant: MessageCircle,
  floorplanArchive: Box,
  teamRosterModal: Trophy,
  kioskMultiDay: Radio,
  annualWrapped: Sparkles,
  nova2027Frame: Sparkles,
}

// "What's new" in this milestone version (lib/whatsNew.ts): what a device
// hasn't been shown yet, opened by App.tsx; everything, from the About window.
export default function WhatsNewModal({ items, onClose }: { items: WhatsNewItem[]; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const lang = i18n.language?.startsWith('fr') ? 'fr' : 'en'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (items.length === 0) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 w-full h-full bg-background/90 cursor-default" onClick={onClose} />
      <div className="relative bg-card border border-border w-full max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col">
        <div className="flex items-start justify-between gap-4 p-6 border-b border-border flex-shrink-0">
          <div className="min-w-0">
            <p className="font-mono-label text-accent flex items-center gap-1.5">
              <Sparkles size={12} aria-hidden="true" /> {t('whatsNew.title')}
            </p>
            <h2 id={titleId} className="text-2xl font-black tracking-tight text-foreground mt-2 break-words">
              {milestoneTitle() ?? `v${APP_VERSION}`}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground p-1" aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        <ul className="p-6 space-y-5 overflow-y-auto">
          {items.map((item) => {
            const Icon = ICONS[item.key] ?? Sparkles
            const text = item[lang]
            return (
              <li key={item.key} className="flex gap-3">
                <span className="w-8 h-8 shrink-0 border border-border flex items-center justify-center text-accent">
                  <Icon size={15} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{text.title}</p>
                  <p className="text-sm text-muted-foreground mt-0.5">{text.text}</p>
                </div>
              </li>
            )
          })}
        </ul>

        <div className="p-6 pt-0 flex-shrink-0">
          <Button type="button" size="sm" className="w-full" onClick={onClose}>
            {t('whatsNew.go')}
          </Button>
        </div>
      </div>
    </div>
  )
}
