import { useEffect } from 'react'
import { Server, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLoad } from '../../hooks/useLoad'
import { serversApi } from '../../lib/api'
import type { GameServer } from '../../types'
import LoadError from '../ui/LoadError'
import { ServerRow } from './ServersCard'

interface ServersModalProps {
  eventId: number
  onClose: () => void
}

/** Quick-access modal summarizing all available game servers for a LAN (1.9.0-rc1). */
export default function ServersModal({ eventId, onClose }: ServersModalProps) {
  const { t } = useTranslation()
  const { data, loading, error, retry } = useLoad<GameServer[]>(
    () => serversApi.forEvent(eventId),
    [eventId],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 bg-background/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('servers.title')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full sm:max-w-xl bg-card border border-border p-5 space-y-4 max-h-[88dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <Server size={15} className="text-accent shrink-0" />
            <h2 className="font-mono-label text-xs text-foreground truncate">
              {t('servers.title')}
              {data && data.length > 0 && (
                <span className="text-accent ml-2">({data.length})</span>
              )}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center border border-border text-muted-foreground hover:text-foreground hover:border-accent shrink-0 transition-colors"
          >
            <X size={14} />
          </button>
        </div>

        {loading && !data && (
          <p className="font-mono-label text-xs text-muted-foreground py-6 text-center animate-pulse">
            {t('common.loading')}
          </p>
        )}

        {error && <LoadError message={error} onRetry={retry} />}

        {data && data.length === 0 && (
          <p className="font-mono-label text-xs text-muted-foreground py-6 text-center">
            {t('servers.emptyModal')}
          </p>
        )}

        {data && data.length > 0 && (
          <>
            <ul className="space-y-3">
              {data.map((s) => (
                <ServerRow key={s.id} server={s} />
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t('servers.hint')}</p>
          </>
        )}
      </div>
    </div>
  )
}
