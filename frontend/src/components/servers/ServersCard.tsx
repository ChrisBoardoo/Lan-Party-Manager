import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Server, Copy, Check, Eye, EyeOff, Play } from 'lucide-react'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { useLoad } from '../../hooks/useLoad'
import { serversApi } from '../../lib/api'
import { connectString, steamConnectUrl } from '../../lib/servers'
import type { GameServer } from '../../types'
import LoadError from '../ui/LoadError'
import CollapsibleCard from '../ui/CollapsibleCard'

// The crew's game servers on a LAN's page: the permanent ones and this LAN's
// (backend router_servers.py, servers_enabled). What to type in the game, a
// copy button, the server's password for signed-in members, and a "Join" link
// for the games an admin marked as joinable through Steam — hidden on a phone,
// where steam:// leads nowhere. Nothing at all while there's no server.
export default function ServersCard({
  eventId,
  defaultOpen = true,
  onCountChange,
}: {
  eventId: number
  defaultOpen?: boolean
  onCountChange?: (count: number) => void
}) {
  const { t } = useTranslation()
  const { serversEnabled } = useAppConfig()
  const { data, error, retry } = useLoad<GameServer[]>(
    () =>
      serversEnabled
        ? serversApi.forEvent(eventId).then((list) => {
            onCountChange?.(list.length)
            return list
          })
        : Promise.resolve([]),
    [eventId, serversEnabled],
  )

  if (!serversEnabled) return null
  if (error) {
    return (
      <div className="mb-6">
        <LoadError message={error} onRetry={retry} />
      </div>
    )
  }
  if (!data || data.length === 0) return null

  return (
    <CollapsibleCard
      storageKey={`event_${eventId}_servers`}
      defaultOpen={defaultOpen}
      icon={<Server size={12} strokeWidth={1.5} />}
      title={t('servers.title')}
      summary={`${data.length}`}
      className="mb-6"
    >
      <ul className="space-y-3 mt-3">
        {data.map((s) => (
          <ServerRow key={s.id} server={s} />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground mt-4">{t('servers.hint')}</p>
    </CollapsibleCard>
  )
}

export function ServerRow({ server }: { server: GameServer }) {
  const { t } = useTranslation()
  const [reveal, setReveal] = useState(false)
  const where = connectString(server)

  return (
    <li className="border border-border p-4 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-black text-foreground leading-tight break-words">
          {server.game_name}
          {server.name && <span className="font-normal text-muted-foreground"> · {server.name}</span>}
        </p>
        <div className="flex items-center gap-2 mt-1.5 min-w-0">
          <code className="font-mono text-sm text-accent break-all">{where}</code>
          <CopyButton value={where} label={t('servers.copyAddress')} />
        </div>
        {server.password && (
          <div className="flex items-center gap-2 mt-1.5 min-w-0">
            <span className="font-mono-label text-muted-foreground text-[10px] shrink-0">{t('servers.password')}</span>
            <code className="font-mono text-sm text-foreground break-all">{reveal ? server.password : '••••••••'}</code>
            <button
              type="button"
              onClick={() => setReveal((r) => !r)}
              className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
              aria-label={reveal ? t('servers.hidePassword') : t('servers.showPassword')}
            >
              {reveal ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
            <CopyButton value={server.password} label={t('servers.copyPassword')} />
          </div>
        )}
      </div>
      {server.steam_join && (
        <a
          href={steamConnectUrl(server)}
          className="hidden sm:inline-flex items-center justify-center gap-2 border border-foreground text-foreground px-4 py-2 text-xs font-semibold uppercase tracking-wider whitespace-nowrap hover:bg-foreground hover:text-background transition-colors shrink-0"
        >
          <Play size={12} /> {t('servers.join')}
        </a>
      )}
    </li>
  )
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // No clipboard (plain http, an old browser): say so, the text is on screen.
      push(t('servers.copyFailed'), 'error')
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
      aria-label={label}
      title={label}
    >
      {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
    </button>
  )
}
