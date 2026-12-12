import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, AlertTriangle, CheckCircle2, Cloud, Copy, Check, Plug, Save, Send, Unplug } from 'lucide-react'
import { cloudBackupApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { useLoad } from '../hooks/useLoad'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import LoadError from './ui/LoadError'
import Button from './ui/Button'
import { formatBytes } from './ui/Lightbox'
import type { CloudBackupConfig, CloudBackupUpdate } from '../types'

const INPUT = 'w-full h-9 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none font-mono'
const CREATE_CMD = 'rclone config create lpm drive scope=drive.file'
const SHOW_CMD = 'rclone config show lpm'

/** How often the card refreshes while a copy is being sent: only then, and
 *  only while the page is open. */
const POLL_MS = 3000

/**
 * Settings → Backup → cloud copy (backend/cloud_backup.py): connect the
 * admin's own storage through rclone, set the encryption password, see how
 * the last nights went. The remote and the password are write-only.
 */
export default function CloudBackup() {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const { data, loading, error, retry, reload, setData } = useLoad(() => cloudBackupApi.get(), [])
  const [remote, setRemote] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [path, setPath] = useState<string | null>(null)
  const [keep, setKeep] = useState<string | null>(null)
  const [editRemote, setEditRemote] = useState(false)
  const [editPassword, setEditPassword] = useState(false)
  const [busy, setBusy] = useState<null | 'save' | 'toggle' | 'test' | 'run' | 'disconnect'>(null)
  const [test, setTest] = useState<{ ok: boolean; error: string | null } | null>(null)

  const running = data?.running ?? false
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(reload, POLL_MS)
    return () => window.clearInterval(id)
  }, [running, reload])

  if (loading) {
    return (
      <div className="border border-border bg-card p-6 mt-4 text-center">
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      </div>
    )
  }
  if (error || !data) return <div className="mt-4"><LoadError message={error ?? ''} onRetry={retry} /></div>

  const apply = (next: CloudBackupConfig) => {
    setData(next)
    setRemote(''); setPassword(''); setConfirmPw(''); setPath(null); setKeep(null)
    setEditRemote(false); setEditPassword(false)
  }

  const save = async () => {
    if (password && password !== confirmPw) {
      push(t('settings.cloudBackup.passwordMismatch'), 'error')
      return
    }
    const body: CloudBackupUpdate = {}
    if (remote.trim()) body.remote = remote
    if (password) body.password = password
    if (path !== null && path.trim() !== data.path) body.path = path.trim()
    if (keep !== null && Number(keep) !== data.keep_days) body.keep_days = Number(keep)
    if (Object.keys(body).length === 0) return
    setBusy('save')
    try {
      apply(await cloudBackupApi.save(body))
      setTest(null)
      push(t('settings.cloudBackup.saved'), 'success')
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const toggle = async () => {
    setBusy('toggle')
    try {
      setData(await cloudBackupApi.save({ enabled: !data.enabled }))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const runTest = async () => {
    setBusy('test')
    setTest(null)
    try {
      setTest(await cloudBackupApi.test())
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const runNow = async () => {
    setBusy('run')
    try {
      await cloudBackupApi.run()
      push(t('settings.cloudBackup.runStarted'), 'success')
      await reload()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const disconnect = async () => {
    if (!(await confirm({ message: t('settings.cloudBackup.disconnectConfirm'), destructive: true }))) return
    setBusy('disconnect')
    try {
      apply(await cloudBackupApi.disconnect())
      setTest(null)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const showRemoteForm = !data.remote_type || editRemote
  const showPasswordForm = !data.password_set || editPassword
  const dirty = Boolean(remote.trim() || password || (path !== null && path.trim() !== data.path)
    || (keep !== null && Number(keep) !== data.keep_days))

  return (
    <div className="border border-border bg-card p-6 mt-4">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-start gap-2 min-w-0">
          <Cloud size={16} className="text-accent flex-shrink-0 mt-0.5" strokeWidth={1.5} />
          <div className="min-w-0">
            <p className="font-mono-label text-foreground mb-1">{t('settings.cloudBackup.title')}</p>
            <p className="text-xs text-muted-foreground">{t('settings.cloudBackup.desc')}</p>
          </div>
        </div>
        {data.configured && (
          <button
            type="button"
            onClick={toggle}
            disabled={busy !== null}
            role="switch"
            aria-checked={data.enabled}
            aria-label={t('settings.cloudBackup.enabledLabel')}
            title={t('settings.cloudBackup.enabledLabel')}
            className={`relative w-11 h-6 flex-shrink-0 border transition-colors duration-150 disabled:opacity-50 ${
              data.enabled ? 'bg-accent border-accent' : 'bg-input border-border'
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 bg-background transition-all duration-150 ${
                data.enabled ? 'left-[22px]' : 'left-0.5'
              }`}
            />
          </button>
        )}
      </div>

      {!data.rclone_version ? (
        <p className="flex items-start gap-1.5 font-mono-label text-[10px] text-red-400">
          <AlertTriangle size={12} className="flex-shrink-0" /> {t('settings.cloudBackup.noRclone')}
        </p>
      ) : (
        <>
          <StatusLine data={data} />

          {/* The connection */}
          <div className="mt-5 pt-5 border-t border-border">
            {showRemoteForm ? (
              <div className="space-y-3">
                <ol className="space-y-2 text-xs text-muted-foreground list-decimal list-inside">
                  <li>
                    {t('settings.cloudBackup.step1')}{' '}
                    <a href="https://rclone.org/downloads/" target="_blank" rel="noreferrer" className="text-accent hover:underline">
                      rclone.org/downloads
                    </a>
                  </li>
                  <li>
                    {t('settings.cloudBackup.step2')}
                    <CopyCommand command={CREATE_CMD} />
                  </li>
                  <li>
                    {t('settings.cloudBackup.step3')}
                    <CopyCommand command={SHOW_CMD} />
                  </li>
                </ol>
                <label htmlFor="cloud-backup-remote" className="block">
                  <span className="font-mono-label text-[10px] text-muted-foreground">{t('settings.cloudBackup.remoteLabel')}</span>
                  <textarea
                    id="cloud-backup-remote"
                    aria-label={t('settings.cloudBackup.remoteLabel')}
                    value={remote}
                    onChange={(e) => setRemote(e.target.value)}
                    rows={5}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={'[lpm]\ntype = drive\nscope = drive.file\ntoken = {"access_token":…}'}
                    className="mt-1 w-full px-3 py-2 bg-input border border-border text-foreground text-xs focus:border-accent outline-none font-mono resize-y"
                  />
                </label>
                {editRemote && (
                  <Button size="sm" variant="ghost" onClick={() => { setEditRemote(false); setRemote('') }}>
                    {t('common.cancel')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs text-foreground min-w-0">
                  <Plug size={12} className="text-green-400 flex-shrink-0" />
                  <span className="truncate">
                    {t('settings.cloudBackup.connected', { name: data.remote_name, type: data.remote_type })}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => setEditRemote(true)}
                  className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t('settings.cloudBackup.replaceRemote')}
                </button>
              </div>
            )}
          </div>

          {/* The encryption password */}
          <div className="mt-5 pt-5 border-t border-border">
            {showPasswordForm ? (
              <div className="space-y-2">
                <p className="font-mono-label text-[10px] text-muted-foreground">{t('settings.cloudBackup.passwordLabel')}</p>
                <p className="flex items-start gap-1.5 text-xs text-accent">
                  <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" /> {t('settings.cloudBackup.passwordHint')}
                </p>
                {editPassword && <p className="text-xs text-muted-foreground">{t('settings.cloudBackup.passwordChangeHint')}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-xl">
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder={t('settings.cloudBackup.passwordLabel')}
                    aria-label={t('settings.cloudBackup.passwordLabel')}
                    className={INPUT}
                  />
                  <input
                    type="password"
                    value={confirmPw}
                    onChange={(e) => setConfirmPw(e.target.value)}
                    autoComplete="new-password"
                    placeholder={t('settings.cloudBackup.passwordConfirm')}
                    aria-label={t('settings.cloudBackup.passwordConfirm')}
                    className={INPUT}
                  />
                </div>
                {editPassword && (
                  <Button size="sm" variant="ghost" onClick={() => { setEditPassword(false); setPassword(''); setConfirmPw('') }}>
                    {t('common.cancel')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs text-foreground">
                  <CheckCircle2 size={12} className="text-green-400" /> {t('settings.cloudBackup.passwordSet')}
                </p>
                <button
                  type="button"
                  onClick={() => setEditPassword(true)}
                  className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t('settings.cloudBackup.changePassword')}
                </button>
              </div>
            )}
          </div>

          {/* Where, and for how long */}
          <div className="mt-5 pt-5 border-t border-border">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
              <label htmlFor="cloud-backup-path" className="block">
                <span className="font-mono-label text-[10px] text-muted-foreground">{t('settings.cloudBackup.pathLabel')}</span>
                <input
                  id="cloud-backup-path"
                  aria-label={t('settings.cloudBackup.pathLabel')}
                  value={path ?? data.path}
                  onChange={(e) => setPath(e.target.value)}
                  className={`mt-1 ${INPUT}`}
                />
                <span className="block mt-1 text-[11px] text-muted-foreground">{t('settings.cloudBackup.pathHint')}</span>
              </label>
              <label htmlFor="cloud-backup-keep" className="block">
                <span className="font-mono-label text-[10px] text-muted-foreground">{t('settings.cloudBackup.keepLabel')}</span>
                <input
                  id="cloud-backup-keep"
                  aria-label={t('settings.cloudBackup.keepLabel')}
                  type="number"
                  min={1}
                  max={3650}
                  value={keep ?? String(data.keep_days)}
                  onChange={(e) => setKeep(e.target.value)}
                  className={`mt-1 ${INPUT}`}
                />
              </label>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={save} disabled={!dirty || busy !== null}>
              <Save size={12} /> {busy === 'save' ? '…' : t('common.save')}
            </Button>
            <Button size="sm" variant="outline" onClick={runTest} disabled={!data.configured || running || busy !== null}>
              <Plug size={12} /> {busy === 'test' ? t('settings.cloudBackup.testing') : t('settings.cloudBackup.test')}
            </Button>
            <Button size="sm" variant="outline" onClick={runNow} disabled={!data.configured || running || busy !== null}>
              <Send size={12} /> {running ? t('settings.cloudBackup.running') : t('settings.cloudBackup.run')}
            </Button>
            {data.remote_type && (
              <Button size="sm" variant="ghost" onClick={disconnect} disabled={running || busy !== null}>
                <Unplug size={12} /> {t('settings.cloudBackup.disconnect')}
              </Button>
            )}
          </div>

          {test && (
            <p className={`flex items-start gap-1.5 mt-3 text-xs break-words ${test.ok ? 'text-green-400' : 'text-red-400'}`}>
              {test.ok ? <CheckCircle2 size={12} className="flex-shrink-0" /> : <AlertCircle size={12} className="flex-shrink-0" />}
              <span className="min-w-0">
                {test.ok ? t('settings.cloudBackup.testOk') : t('settings.cloudBackup.testFailed', { error: test.error ?? '' })}
              </span>
            </p>
          )}

          <p className="mt-4 text-[11px] text-muted-foreground">{t('settings.cloudBackup.restoreHelp')}</p>
        </>
      )}
    </div>
  )
}

function StatusLine({ data }: { data: CloudBackupConfig }) {
  const { t, i18n } = useTranslation()
  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const s = data.status

  if (data.running) {
    return (
      <p className="font-mono-label text-[10px] text-accent animate-pulse">{t('settings.cloudBackup.running')}</p>
    )
  }
  if (!s?.last_run_at) {
    return <p className="font-mono-label text-[10px] text-muted-foreground">{t('settings.cloudBackup.neverRun')}</p>
  }
  return (
    <div className="space-y-1">
      {s.ok ? (
        <p className="flex items-start gap-1.5 font-mono-label text-[10px] text-green-400">
          <CheckCircle2 size={12} className="flex-shrink-0" />
          <span className="min-w-0">
            {t('settings.cloudBackup.lastOk', { date: when(s.last_run_at) })}
            {' · '}
            {t('settings.cloudBackup.lastDetails', {
              db: formatBytes(s.db_bytes), files: s.files, size: formatBytes(s.bytes),
            })}
          </span>
        </p>
      ) : (
        <>
          <p className="flex items-start gap-1.5 text-xs text-red-400 break-words">
            <AlertCircle size={12} className="flex-shrink-0" />
            <span className="min-w-0">
              {t('settings.cloudBackup.lastError', { date: when(s.last_run_at), error: s.error ?? '' })}
            </span>
          </p>
          <p className="font-mono-label text-[10px] text-muted-foreground">
            {s.last_ok_at
              ? t('settings.cloudBackup.lastOk', { date: when(s.last_ok_at) })
              : t('settings.cloudBackup.neverOk')}
          </p>
        </>
      )}
    </div>
  )
}

function CopyCommand({ command }: { command: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(id)
  }, [copied])

  return (
    <span className="mt-1 flex items-center gap-2 max-w-full">
      <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground bg-muted px-2 py-1">
        {command}
      </code>
      <button
        type="button"
        onClick={() => { navigator.clipboard.writeText(command); setCopied(true) }}
        className="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors"
        aria-label={t('common.copy')}
        title={t('common.copy')}
      >
        {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
      </button>
    </span>
  )
}
