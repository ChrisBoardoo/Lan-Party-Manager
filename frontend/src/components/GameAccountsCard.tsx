import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Link2, Pencil, Trash2, X } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { useLoad } from '../hooks/useLoad'
import { trackingApi } from '../lib/api'
import { apiErrorMessage, isApiStatus } from '../lib/apiError'
import { visibleGames } from '../lib/trackedGames'
import type { GameAccountInfo, TrackedGameInfo } from '../types'
import Button from './ui/Button'
import Input from './ui/Input'
import LoadError from './ui/LoadError'

// The profile "Game accounts" card (1.6.0, roadmap 2.1): the in-game name, and
// region when the game has servers, of each tracked game whose players are
// recognised by an account typed here (identity "account", backend
// router_tracking.py). A Steam game needs nothing: the Steam link above does it.
// Nothing at all while no such game is visible — the registry is empty until a
// game ships. Same shape as RiotIdCard.
export default function GameAccountsCard() {
  const { t } = useTranslation()
  const { isAdmin } = useAuth()
  const { trackingEnabled } = useAppConfig()
  const games = useLoad(() => trackingApi.games(), [])
  const accountGames = visibleGames(games.data ?? [], isAdmin).filter((g) => g.identity === 'account')

  // A failure only matters when a game is known to be on; otherwise there's
  // likely no card to show and an error box would be noise.
  if (games.error) return trackingEnabled ? <LoadError message={games.error} onRetry={games.retry} /> : null
  if (accountGames.length === 0) return null

  return (
    <div className="border border-border bg-card p-6 space-y-3">
      <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
        <Link2 size={12} strokeWidth={1.5} /> {t('tracking.accounts.title')}
      </p>
      <p className="text-xs text-muted-foreground">{t('tracking.accounts.hint')}</p>
      <AccountRows games={accountGames} />
    </div>
  )
}

function AccountRows({ games }: { games: TrackedGameInfo[] }) {
  const accounts = useLoad(() => trackingApi.accounts(), [])
  if (accounts.error) return <LoadError message={accounts.error} onRetry={accounts.retry} />
  if (accounts.loading || !accounts.data) return <div className="h-16 bg-muted animate-pulse" />
  const mine = accounts.data

  const replace = (game: string, next: GameAccountInfo | null) =>
    accounts.setData((prev) => [
      ...(prev ?? []).filter((a) => a.game_key !== game),
      ...(next ? [next] : []),
    ])

  return (
    <ul className="divide-y divide-border border-t border-border">
      {games.map((g) => (
        <AccountRow
          key={g.key}
          game={g}
          account={mine.find((a) => a.game_key === g.key) ?? null}
          onChange={(next) => replace(g.key, next)}
        />
      ))}
    </ul>
  )
}

function AccountRow({
  game, account, onChange,
}: {
  game: TrackedGameInfo
  account: GameAccountInfo | null
  onChange: (next: GameAccountInfo | null) => void
}) {
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [region, setRegion] = useState('')
  const [saving, setSaving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  // What the game calls the name to type, when it needs saying (World of
  // Warships: the nickname shown in battle, no server asked).
  const hintKey = `tracking.games.${game.key}.accountHint`
  const hint = i18n.exists(hintKey) ? t(hintKey) : null

  // Into the field the member just asked to edit (the pencil's click), as
  // RiotIdCard does with autoFocus.
  useEffect(() => {
    if (editing) nameRef.current?.focus()
  }, [editing])

  const regionLabel = (r: string) => t(`tracking.games.${game.key}.regions.${r}`, { defaultValue: r.toUpperCase() })

  const startEdit = () => {
    setName(account?.account_name ?? '')
    setRegion(account?.region ?? game.regions[0] ?? '')
    setEditing(true)
  }

  const save = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      push(t('tracking.accounts.nameRequired'), 'error')
      return
    }
    setSaving(true)
    try {
      const saved = await trackingApi.setAccount(game.key, trimmed, game.regions.length ? region : null)
      onChange(saved)
      setEditing(false)
      push(t('tracking.accounts.saved', { game: game.name }))
    } catch (e) {
      // The two refusals a member can cause, in their language (the server's
      // sentences are English); anything else as apiErrorMessage words it.
      const message = isApiStatus(e, 409)
        ? t('tracking.accounts.taken')
        : isApiStatus(e, 400)
          ? t('tracking.accounts.invalid', { game: game.name })
          : apiErrorMessage(e, t)
      push(message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await trackingApi.removeAccount(game.key)
      onChange(null)
      push(t('tracking.accounts.removed', { game: game.name }))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="py-3 space-y-2">
      <p className="font-mono-label text-foreground text-xs">{game.name}</p>
      {editing ? (
        // Labelled buttons, as in RiotIdCard: an unsaved edit must look unsaved.
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[10rem] sm:max-w-xs">
            <Input
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('tracking.accounts.name')}
              aria-label={`${t('tracking.accounts.name')} · ${game.name}`}
              maxLength={32}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); save() }
                if (e.key === 'Escape') setEditing(false)
              }}
              className="h-9"
            />
          </div>
          {game.regions.length > 0 && (
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              aria-label={`${t('tracking.accounts.region')} · ${game.name}`}
              className="h-9 px-2 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
            >
              {game.regions.map((r) => (
                <option key={r} value={r}>{regionLabel(r)}</option>
              ))}
            </select>
          )}
          <Button type="button" size="sm" onClick={save} disabled={saving}>
            <Check size={14} strokeWidth={2} />
            {saving ? t('common.saving') : t('common.save')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
            <X size={14} strokeWidth={2} />
            {t('common.cancel')}
          </Button>
          {hint && <p className="w-full text-xs text-muted-foreground">{hint}</p>}
        </div>
      ) : (
        <div className="flex items-center gap-2 min-w-0">
          {account ? (
            <p className="font-semibold text-foreground truncate">
              {account.account_name}
              {account.region && <span className="text-muted-foreground font-normal"> · {regionLabel(account.region)}</span>}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground min-w-0">
              {t('tracking.accounts.notSet')}
              {hint && <span className="block text-xs">{hint}</span>}
            </p>
          )}
          <button
            type="button"
            onClick={startEdit}
            className="p-1 text-muted-foreground hover:text-accent transition-colors flex-shrink-0"
            title={t('tracking.accounts.edit')}
            aria-label={`${t('tracking.accounts.edit')} · ${game.name}`}
          >
            <Pencil size={12} strokeWidth={1.5} />
          </button>
          {account && (
            <button
              type="button"
              onClick={remove}
              disabled={saving}
              className="p-1 text-muted-foreground hover:text-red-400 transition-colors disabled:opacity-50 flex-shrink-0"
              title={t('tracking.accounts.remove')}
              aria-label={`${t('tracking.accounts.remove')} · ${game.name}`}
            >
              <Trash2 size={12} strokeWidth={1.5} />
            </button>
          )}
        </div>
      )}
    </li>
  )
}
