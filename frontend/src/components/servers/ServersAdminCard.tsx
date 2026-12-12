import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { useLoad } from '../../hooks/useLoad'
import { eventsApi, gamesApi, serversApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { isUpcoming } from '../../lib/eventDates'
import { connectString } from '../../lib/servers'
import type { GameServer, GameServerInput } from '../../types'
import Button from '../ui/Button'
import LoadError from '../ui/LoadError'
import SearchSelect, { type SearchSelectOption } from '../ui/SearchSelect'

const INPUT =
  'w-full bg-muted border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none'

interface Draft {
  game: string
  name: string
  address: string
  port: string
  password: string
  steamJoin: boolean
  eventId: string // '' = every LAN
}

const EMPTY: Draft = { game: '', name: '', address: '', port: '27015', password: '', steamJoin: false, eventId: '' }

function toDraft(s: GameServer): Draft {
  return {
    game: s.game_name,
    name: s.name ?? '',
    address: s.address,
    port: String(s.port),
    password: s.password ?? '',
    steamJoin: s.steam_join,
    eventId: s.event_id ? String(s.event_id) : '',
  }
}

function toInput(d: Draft): GameServerInput {
  return {
    game_name: d.game.trim(),
    name: d.name.trim() || null,
    address: d.address.trim(),
    port: Number(d.port),
    password: d.password.trim() || null,
    steam_join: d.steamJoin,
    event_id: d.eventId ? Number(d.eventId) : null,
  }
}

// Settings › Game servers (backend router_servers.py): the crew's servers —
// the game from the shared catalog (or a new title, which joins it), where to
// connect, the server's password and, optionally, the one LAN it's for. The
// server checks every field; its message comes back in a toast.
export default function ServersAdminCard() {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const servers = useLoad(() => serversApi.all(), [])
  const catalog = useLoad(() => gamesApi.catalog(), [])
  const events = useLoad(() => eventsApi.getAll(), [])
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const gameOptions: SearchSelectOption[] = useMemo(
    () => (catalog.data ?? []).map((g) => ({ id: g.id, label: g.name, sublabel: g.genre ?? undefined })),
    [catalog.data],
  )
  // A server for one LAN only makes sense for a LAN still to come (or under
  // way) — plus the one it's already set to, when editing.
  const lanOptions = useMemo(
    () => (events.data ?? []).filter((e) => isUpcoming(e.end_date) || String(e.id) === draft.eventId),
    [events.data, draft.eventId],
  )

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const reset = () => {
    setDraft(EMPTY)
    setEditingId(null)
  }

  const save = async () => {
    setBusy(true)
    try {
      if (editingId === null) await serversApi.create(toInput(draft))
      else await serversApi.update(editingId, toInput(draft))
      reset()
      servers.reload()
      catalog.reload() // a new title joined the catalog
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (s: GameServer) => {
    if (!(await confirm({ message: t('servers.deleteConfirm', { server: `${s.game_name} — ${connectString(s)}` }), destructive: true }))) return
    try {
      await serversApi.remove(s.id)
      if (editingId === s.id) reset()
      servers.reload()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  const canSave = draft.game.trim() && draft.address.trim() && draft.port.trim() && !busy

  return (
    <div className="border border-border bg-card">
      {servers.error ? (
        <div className="p-4">
          <LoadError message={servers.error} onRetry={servers.retry} />
        </div>
      ) : (servers.data ?? []).length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground border-b border-border">{t('servers.emptyAdmin')}</p>
      ) : (
        <ul>
          {(servers.data ?? []).map((s) => (
            <li key={s.id} className="px-4 py-3 border-b border-border flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground break-words">
                  {s.game_name}
                  {s.name && <span className="font-normal text-muted-foreground"> · {s.name}</span>}
                </p>
                <p className="font-mono text-xs text-muted-foreground break-words">
                  <span className="break-all">{connectString(s)}</span>
                  {' · '}
                  {s.event_title ?? t('servers.everyLan')}
                  {s.password && ` · ${t('servers.withPassword')}`}
                  {s.steam_join && ' · Steam'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraft(toDraft(s))
                  setEditingId(s.id)
                }}
                className="text-muted-foreground hover:text-foreground transition-colors shrink-0 p-1"
                aria-label={t('servers.edit')}
                title={t('servers.edit')}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => remove(s)}
                className="text-muted-foreground hover:text-red-400 transition-colors shrink-0 p-1"
                aria-label={t('servers.delete')}
                title={t('servers.delete')}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="p-4 grid grid-cols-1 sm:grid-cols-6 gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSave) save()
        }}
      >
        <p className="sm:col-span-6 font-mono-label text-foreground">
          {editingId === null ? t('servers.addTitle') : t('servers.editTitle')}
        </p>
        <div className="sm:col-span-3 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.game')}</span>
          <SearchSelect
            options={gameOptions}
            value={draft.game}
            onChange={(v) => set('game', v)}
            onSelect={(o) => set('game', o.label)}
            onAddCustom={(text) => set('game', text)}
            addLabel={(text) => t('games.addCustom', { name: text })}
            placeholder={t('servers.gamePlaceholder')}
          />
        </div>
        <label htmlFor="server-name" className="sm:col-span-3 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.name')}</span>
          <input
            id="server-name"
            aria-label={t('servers.name')}
            className={INPUT}
            value={draft.name}
            maxLength={60}
            onChange={(e) => set('name', e.target.value)}
            placeholder={t('servers.namePlaceholder')}
          />
        </label>
        <label htmlFor="server-address" className="sm:col-span-4 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.address')}</span>
          <input
            id="server-address"
            aria-label={t('servers.address')}
            className={`${INPUT} font-mono`}
            value={draft.address}
            maxLength={255}
            onChange={(e) => set('address', e.target.value)}
            placeholder="192.168.1.20"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <label htmlFor="server-port" className="sm:col-span-2 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.port')}</span>
          <input
            id="server-port"
            aria-label={t('servers.port')}
            className={`${INPUT} font-mono`}
            type="number"
            min={1}
            max={65535}
            value={draft.port}
            onChange={(e) => set('port', e.target.value)}
          />
        </label>
        <label htmlFor="server-password" className="sm:col-span-3 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.passwordOptional')}</span>
          <input
            id="server-password"
            aria-label={t('servers.passwordOptional')}
            className={`${INPUT} font-mono`}
            value={draft.password}
            maxLength={64}
            onChange={(e) => set('password', e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </label>
        <label htmlFor="server-lan" className="sm:col-span-3 min-w-0">
          <span className="block font-mono-label text-muted-foreground text-[10px] mb-1">{t('servers.lan')}</span>
          <select id="server-lan" aria-label={t('servers.lan')} className={INPUT} value={draft.eventId} onChange={(e) => set('eventId', e.target.value)}>
            <option value="">{t('servers.everyLan')}</option>
            {lanOptions.map((e) => (
              <option key={e.id} value={String(e.id)}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="server-steam-join" className="sm:col-span-6 flex items-start gap-2 text-sm text-foreground cursor-pointer">
          <input
            id="server-steam-join"
            aria-label={t('servers.steamJoin')}
            type="checkbox"
            className="mt-1 w-4 h-4 border border-border bg-input accent-accent"
            checked={draft.steamJoin}
            onChange={(e) => set('steamJoin', e.target.checked)}
          />
          <span>
            {t('servers.steamJoin')}
            <span className="block text-xs text-muted-foreground">{t('servers.steamJoinHint')}</span>
          </span>
        </label>
        <p className="sm:col-span-6 text-xs text-muted-foreground">{t('servers.passwordHint')}</p>
        <div className="sm:col-span-6 flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={!canSave}>
            <Plus size={13} /> {editingId === null ? t('servers.add') : t('servers.save')}
          </Button>
          {editingId !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={reset}>
              <X size={13} /> {t('common.cancel')}
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}
