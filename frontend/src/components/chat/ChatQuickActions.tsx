import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Server, Swords, Vote, Zap } from 'lucide-react'
import { serversApi } from '../../lib/api'
import { connectString } from '../../lib/servers'
import type { GameServer } from '../../types'

interface Props {
  eventId?: number | null
  duelsEnabled: boolean
  serversEnabled: boolean
  warmupsEnabled?: boolean
  onExpressPoll: () => void
  onStartWarmup?: () => void
  onChessChallenge: () => void
  onShareServer: (server: GameServer) => void
  onClose: () => void
}

/**
 * Compact brutalist LAN quick-actions popover anchored above the chat composer:
 * 1-tap express poll, chess duel invite, and active LAN game server links.
 */
export default function ChatQuickActions({
  eventId,
  duelsEnabled,
  serversEnabled,
  warmupsEnabled = false,
  onExpressPoll,
  onStartWarmup,
  onChessChallenge,
  onShareServer,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [servers, setServers] = useState<GameServer[] | null>(null)
  const [loadingServers, setLoadingServers] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  useEffect(() => {
    if (!serversEnabled || !eventId) {
      setServers([])
      return
    }
    let stale = false
    setLoadingServers(true)
    serversApi.forEvent(eventId)
      .then((list) => { if (!stale) setServers(list) })
      .catch(() => { if (!stale) setServers([]) })
      .finally(() => { if (!stale) setLoadingServers(false) })
    return () => { stale = true }
  }, [serversEnabled, eventId])

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t('cravingChat.quickActions')}
      data-chat-popover
      className="absolute bottom-full left-0 mb-2 w-[min(18rem,calc(100vw-1.5rem))] bg-card border border-border shadow-md z-30 text-xs text-foreground"
    >
      <div className="px-3 py-2 border-b border-border bg-muted/40">
        <p className="font-mono-label text-[10px] text-accent">{t('cravingChat.quickActions')}</p>
      </div>

      <div className="divide-y divide-border">
        <button
          type="button"
          onClick={() => { onExpressPoll(); onClose() }}
          className="w-full px-3 py-2.5 flex items-start gap-2.5 text-left hover:bg-muted active:bg-muted transition-colors"
        >
          <Vote size={15} strokeWidth={1.75} className="text-accent flex-shrink-0 mt-0.5" />
          <span className="min-w-0">
            <span className="block font-bold text-foreground">{t('cravingChat.quickPollLabel')}</span>
            <span className="block text-[11px] text-muted-foreground truncate">{t('cravingChat.quickPollQuestion')}</span>
          </span>
        </button>

        {warmupsEnabled && onStartWarmup && (
          <button
            type="button"
            onClick={() => { onStartWarmup(); onClose() }}
            className="w-full px-3 py-2.5 flex items-start gap-2.5 text-left hover:bg-muted active:bg-muted transition-colors"
          >
            <Zap size={15} strokeWidth={1.75} className="text-accent flex-shrink-0 mt-0.5" />
            <span className="min-w-0">
              <span className="block font-bold text-foreground">{t('warmups.quickActionLabel')}</span>
              <span className="block text-[11px] text-muted-foreground truncate">{t('warmups.quickActionHint')}</span>
            </span>
          </button>
        )}

        {duelsEnabled && (
          <button
            type="button"
            onClick={() => { onChessChallenge(); onClose() }}
            className="w-full px-3 py-2.5 flex items-start gap-2.5 text-left hover:bg-muted active:bg-muted transition-colors"
          >
            <Swords size={15} strokeWidth={1.75} className="text-accent flex-shrink-0 mt-0.5" />
            <span className="min-w-0">
              <span className="block font-bold text-foreground">{t('cravingChat.quickChessLabel')}</span>
              <span className="block text-[11px] text-muted-foreground truncate">/minigames</span>
            </span>
          </button>
        )}

        {serversEnabled && eventId != null && (
          <div className="px-3 py-2">
            <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1.5 mb-1.5">
              <Server size={11} strokeWidth={1.75} /> {t('cravingChat.quickServersSection')}
            </p>
            {loadingServers ? (
              <p className="font-mono-label text-[10px] text-muted-foreground animate-pulse py-1">
                {t('common.loading')}
              </p>
            ) : servers && servers.length > 0 ? (
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {servers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { onShareServer(s); onClose() }}
                    className="w-full px-2 py-1.5 border border-border bg-background hover:border-accent text-left transition-colors"
                  >
                    <span className="block font-bold text-foreground truncate">
                      {s.game_name}
                      {s.name && <span className="font-normal text-muted-foreground"> · {s.name}</span>}
                    </span>
                    <span className="block font-mono text-[10px] text-accent truncate">{connectString(s)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground py-0.5">{t('cravingChat.quickServersEmpty')}</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
