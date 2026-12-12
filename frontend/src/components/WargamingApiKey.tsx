import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, KeyRound, Save, Trash2 } from 'lucide-react'
import { trackingApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { parseUtc } from '../lib/formatDate'
import { useLoad } from '../hooks/useLoad'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import Button from './ui/Button'
import ExternalLink from './ui/ExternalLink'
import LoadError from './ui/LoadError'
import type { WargamingUpdate } from '../types'

/** How often the block looks again while ship names are being fetched: only
 *  then, only while the page is open. */
const POLL_MS = 3000
const DEVELOPERS_URL = 'https://developers.wargaming.net/applications/'

/**
 * Settings → Features, under the World of Warships switch: the Wargaming API
 * key that names the ships (backend/wargaming.py). The key is write-only —
 * the server only says whether one is set — and only serves to fetch ship
 * names, kept in the server's memory.
 */
export default function WargamingApiKey() {
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const { data, loading, error, retry, reload, setData } = useLoad(() => trackingApi.wargaming(), [])
  const [key, setKey] = useState('')
  const [realm, setRealm] = useState<string | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'clear'>(null)

  const refreshing = data?.refreshing ?? false
  useEffect(() => {
    if (!refreshing) return
    const id = window.setInterval(reload, POLL_MS)
    return () => window.clearInterval(id)
  }, [refreshing, reload])

  if (loading) return <div className="h-24 bg-muted animate-pulse" />
  if (error || !data) return <LoadError message={error ?? ''} onRetry={retry} />

  // Wargaming's error codes (and the server's own: UNREACHABLE…) in words;
  // any other refusal as the server words it.
  const reason = (code: string) =>
    /^[A-Z0-9_]+$/.test(code)
      ? t(`settings.wargaming.errors.${code}`, { defaultValue: t('settings.wargaming.errors.other', { code }) })
      : code
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-GB'
  const chosenRealm = realm ?? data.realm
  const dirty = Boolean(key.trim()) || chosenRealm !== data.realm
  const keyLabel = t(data.configured ? 'settings.wargaming.replaceKey' : 'settings.wargaming.key')

  const save = async () => {
    const body: WargamingUpdate = {}
    if (key.trim()) body.application_id = key.trim()
    if (chosenRealm !== data.realm) body.realm = chosenRealm
    if (Object.keys(body).length === 0) return
    setBusy('save')
    try {
      setData(await trackingApi.saveWargaming(body))
      setKey('')
      setRealm(null)
      push(t('settings.wargaming.saved'), 'success')
    } catch (e) {
      push(reason(apiErrorMessage(e, t)), 'error')
    } finally {
      setBusy(null)
    }
  }

  const clear = async () => {
    if (!(await confirm({ message: t('settings.wargaming.clearConfirm'), destructive: true }))) return
    setBusy('clear')
    try {
      setData(await trackingApi.saveWargaming({ clear: true }))
      setKey('')
      push(t('settings.wargaming.cleared'), 'success')
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3 min-w-0">
      <p className="font-mono-label text-foreground text-xs flex items-center gap-1.5">
        <KeyRound size={12} strokeWidth={1.5} /> {t('settings.wargaming.title')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('settings.wargaming.help')}{' '}
        <ExternalLink href={DEVELOPERS_URL} className="font-mono text-accent hover:underline">
          developers.wargaming.net
        </ExternalLink>
      </p>

      <div className="space-y-1 text-xs" aria-live="polite">
        {data.configured ? (
          <p className="flex items-start gap-1.5 text-foreground">
            <CheckCircle2 size={12} className="text-accent flex-shrink-0 mt-0.5" />
            <span className="min-w-0">
              {t('settings.wargaming.configured', { count: data.ships_known })}
              {data.last_refresh_at && (
                <span className="text-muted-foreground">
                  {' · '}
                  {t('settings.wargaming.refreshedAt', {
                    date: parseUtc(data.last_refresh_at).toLocaleString(locale, {
                      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                    }),
                  })}
                </span>
              )}
            </span>
          </p>
        ) : (
          <p className="text-muted-foreground">{t('settings.wargaming.notConfigured')}</p>
        )}
        {data.refreshing && <p className="text-muted-foreground animate-pulse">{t('settings.wargaming.refreshing')}</p>}
        {data.last_error && (
          <p className="flex items-start gap-1.5 text-red-400">
            <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{t('settings.wargaming.lastError', { reason: reason(data.last_error) })}</span>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label htmlFor="wargaming-realm" className="block">
          <span className="font-mono-label text-[10px] text-muted-foreground">{t('settings.wargaming.realm')}</span>
          <select
            id="wargaming-realm"
            value={chosenRealm}
            onChange={(e) => setRealm(e.target.value)}
            disabled={busy !== null}
            className="block h-9 px-2 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
          >
            {data.realms.map((r) => (
              <option key={r} value={r}>{t(`settings.wargaming.realms.${r}`, { defaultValue: r.toUpperCase() })}</option>
            ))}
          </select>
        </label>
        <label htmlFor="wargaming-key" className="block w-full sm:w-auto sm:flex-1 sm:min-w-[14rem] sm:max-w-sm">
          <span className="font-mono-label text-[10px] text-muted-foreground">{keyLabel}</span>
          <input
            id="wargaming-key"
            aria-label={keyLabel}
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); save() }
            }}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            placeholder={t(data.configured ? 'settings.wargaming.keepPlaceholder' : 'settings.wargaming.keyPlaceholder')}
            className="block w-full h-9 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none font-mono"
          />
        </label>
        <Button type="button" size="sm" onClick={save} disabled={!dirty || busy !== null}>
          <Save size={12} /> {busy === 'save' ? t('common.saving') : t('common.save')}
        </Button>
        {data.configured && (
          <Button type="button" size="sm" variant="ghost" onClick={clear} disabled={busy !== null}>
            <Trash2 size={12} /> {t('settings.wargaming.clear')}
          </Button>
        )}
      </div>
    </div>
  )
}
