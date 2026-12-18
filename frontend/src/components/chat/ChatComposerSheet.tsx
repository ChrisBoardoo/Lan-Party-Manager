import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Server, Swords, Vote, X, Zap } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { serversApi } from '../../lib/api'
import { connectString } from '../../lib/servers'
import type { GameServer } from '../../types'

interface Props {
  eventId?: number | null
  duelsEnabled: boolean
  serversEnabled: boolean
  warmupsEnabled?: boolean
  onPickImage: () => void
  onStartPoll: () => void
  onExpressPoll: () => void
  onStartWarmup?: () => void
  onChessChallenge: () => void
  onShareServer: (server: GameServer) => void
  onClose: () => void
}

const DISMISS_DRAG_PX = 80

/**
 * WhatsApp/Discord-style unified `+` bottom sheet for mobile Craving Chat:
 * packs Photo, Poll, Express Poll, Chess challenge and LAN game servers into
 * one thumb-friendly sheet so the mobile composer keeps full typing width.
 */
export default function ChatComposerSheet({
  eventId,
  duelsEnabled,
  serversEnabled,
  warmupsEnabled = false,
  onPickImage,
  onStartPoll,
  onExpressPoll,
  onStartWarmup,
  onChessChallenge,
  onShareServer,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const [servers, setServers] = useState<GameServer[] | null>(null)
  const [loadingServers, setLoadingServers] = useState(false)
  const [dragY, setDragY] = useState(0)
  const dragStartY = useRef<number | null>(null)
  useBodyScrollLock(true)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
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

  const onDragStart = (e: ReactTouchEvent) => {
    dragStartY.current = e.touches[0].clientY
  }
  const onDragMove = (e: ReactTouchEvent) => {
    if (dragStartY.current === null) return
    const dy = Math.max(0, e.touches[0].clientY - dragStartY.current)
    setDragY(dy)
  }
  const onDragEnd = () => {
    if (dragY >= DISMISS_DRAG_PX) {
      onClose()
    } else {
      setDragY(0)
    }
    dragStartY.current = null
  }

  return (
    <div data-chat-popover className="fixed inset-0 z-[60] flex flex-col justify-end">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-background/75 backdrop-blur-[2px] cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('cravingChat.composerActions')}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`relative bg-card border-t border-border max-h-[82dvh] overflow-y-auto pb-[calc(0.9rem+env(safe-area-inset-bottom))] overscroll-contain lpm-sheet-up ${
          dragY === 0 ? 'transition-transform duration-150' : ''
        }`}
      >
        <div
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          onTouchCancel={onDragEnd}
          className="flex flex-col"
        >
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="w-10 h-1 bg-border rounded-full" />
          </div>
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/40">
            <p className="font-mono-label text-[10px] text-accent">{t('cravingChat.composerActions')}</p>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="min-w-[36px] min-h-[36px] -m-1.5 flex items-center justify-center text-muted-foreground active:text-foreground"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 p-3">
          <button
            type="button"
            onClick={() => { onClose(); onPickImage() }}
            className="flex items-center gap-3 p-3 border border-border bg-background active:border-accent active:bg-accent/10 text-left transition-colors"
          >
            <span className="w-9 h-9 flex items-center justify-center bg-accent/15 border border-accent/40 text-accent flex-shrink-0">
              <ImagePlus size={18} strokeWidth={1.75} />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-foreground truncate">{t('cravingChat.photo')}</span>
              <span className="block text-[10px] text-muted-foreground truncate">{t('cravingChat.sheetPhotoHint')}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => { onClose(); onStartPoll() }}
            className="flex items-center gap-3 p-3 border border-border bg-background active:border-accent active:bg-accent/10 text-left transition-colors"
          >
            <span className="w-9 h-9 flex items-center justify-center bg-accent/15 border border-accent/40 text-accent flex-shrink-0">
              <Vote size={18} strokeWidth={1.75} />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-foreground truncate">{t('cravingChat.addPoll')}</span>
              <span className="block text-[10px] text-muted-foreground truncate">{t('cravingChat.sheetPollHint')}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => { onClose(); onExpressPoll() }}
            className="flex items-center gap-3 p-3 border border-border bg-background active:border-accent active:bg-accent/10 text-left transition-colors"
          >
            <span className="w-9 h-9 flex items-center justify-center bg-accent/15 border border-accent/40 text-accent flex-shrink-0">
              <Zap size={18} strokeWidth={1.75} />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-foreground truncate">{t('cravingChat.quickPollLabel')}</span>
              <span className="block text-[10px] text-muted-foreground truncate">{t('cravingChat.quickPollQuestion')}</span>
            </span>
          </button>

          {warmupsEnabled && onStartWarmup && (
            <button
              type="button"
              onClick={() => { onClose(); onStartWarmup() }}
              className="flex items-center gap-3 p-3 border border-border bg-background active:border-accent active:bg-accent/10 text-left transition-colors"
            >
              <span className="w-9 h-9 flex items-center justify-center bg-accent/15 border border-accent/40 text-accent flex-shrink-0">
                <Zap size={18} strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-foreground truncate">{t('warmups.quickActionLabel')}</span>
                <span className="block text-[10px] text-muted-foreground truncate">{t('warmups.quickActionHint')}</span>
              </span>
            </button>
          )}

          {duelsEnabled && (
            <button
              type="button"
              onClick={() => { onClose(); onChessChallenge() }}
              className="flex items-center gap-3 p-3 border border-border bg-background active:border-accent active:bg-accent/10 text-left transition-colors"
            >
              <span className="w-9 h-9 flex items-center justify-center bg-accent/15 border border-accent/40 text-accent flex-shrink-0">
                <Swords size={18} strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-foreground truncate">{t('cravingChat.quickChessLabel')}</span>
                <span className="block text-[10px] text-muted-foreground truncate">/minigames</span>
              </span>
            </button>
          )}
        </div>

        {serversEnabled && eventId != null && (
          <div className="px-3 pb-2 pt-1 border-t border-border">
            <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1.5 py-2">
              <Server size={12} strokeWidth={1.75} /> {t('cravingChat.quickServersSection')}
            </p>
            {loadingServers ? (
              <p className="font-mono-label text-[10px] text-muted-foreground animate-pulse py-1">
                {t('common.loading')}
              </p>
            ) : servers && servers.length > 0 ? (
              <div className="space-y-1.5">
                {servers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { onShareServer(s); onClose() }}
                    className="w-full px-3 py-2.5 border border-border bg-background active:border-accent text-left transition-colors"
                  >
                    <span className="block text-xs font-bold text-foreground truncate">
                      {s.game_name}
                      {s.name && <span className="font-normal text-muted-foreground"> · {s.name}</span>}
                    </span>
                    <span className="block font-mono text-[11px] text-accent truncate mt-0.5">{connectString(s)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground py-1">{t('cravingChat.quickServersEmpty')}</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
