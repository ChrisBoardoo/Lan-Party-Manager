import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, AlertTriangle, Check, CheckCircle2, Copy, Download, ExternalLink, HardDrive, Upload } from 'lucide-react'
import { useConfirm } from '../../contexts/ConfirmContext'
import { backupApi } from '../../lib/api'
import Button from '../../components/ui/Button'
import ExternalLinkButton from '../../components/ui/ExternalLink'
import { formatBytes } from '../../components/ui/Lightbox'
import BackupModal, { RestoreModal } from '../../components/BackupModal'
import CloudBackup from '../../components/CloudBackup'
import { COMPOSE_SNIPPET, DOCKER_HUB_BACKEND, DOCKER_HUB_FRONTEND } from './featurePresets'

function RestoreBackup() {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [status, setStatus] = useState<'idle' | 'restoring' | 'done' | 'error'>('idle')
  const { confirm } = useConfirm()

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) { setFile(f); setStatus('idle') }
  }

  const run = async () => {
    if (!file) return
    if (!(await confirm({ message: t('settings.restoreConfirm'), destructive: true }))) return
    setStatus('restoring')
  }

  return (
    <div className="border border-border bg-card p-6 mt-4">
      <div className="flex items-start gap-2 mb-4">
        <AlertTriangle size={16} className="text-accent flex-shrink-0 mt-0.5" strokeWidth={1.5} />
        <div>
          <p className="font-mono-label text-foreground mb-1">{t('settings.restoreLabel')}</p>
          <p className="text-xs text-muted-foreground">{t('settings.restoreDesc')}</p>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".tar.gz,.tgz,application/gzip"
        className="hidden"
        onChange={pick}
        disabled={status === 'restoring' || status === 'done'}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={status === 'restoring' || status === 'done'}>
          <Upload size={12} /> {t('settings.restoreChooseFile')}
        </Button>
        {file && <span className="font-mono text-xs text-muted-foreground truncate max-w-xs">{file.name}</span>}
        {file && status !== 'done' && (
          <Button size="sm" onClick={run} disabled={status === 'restoring'}>
            {status === 'restoring' ? t('settings.restoreRunning') : t('settings.restoreButton')}
          </Button>
        )}
      </div>

      {status === 'restoring' && file && <RestoreModal file={file} onClose={() => setStatus('idle')} />}

      {status === 'done' && (
        <p className="flex items-center gap-1.5 mt-3 font-mono-label text-[10px] text-green-400">
          <CheckCircle2 size={12} /> {t('settings.restoreDone')}
        </p>
      )}
      {status === 'error' && (
        <p className="flex items-center gap-1.5 mt-3 font-mono-label text-[10px] text-red-400">
          <AlertCircle size={12} /> {t('settings.restoreError')}
        </p>
      )}
    </div>
  )
}

interface StorageStats {
  disk_total: number
  disk_used: number
  disk_free: number
  uploads_size: number
}

function StorageStatus() {
  const { t } = useTranslation()
  const [stats, setStats] = useState<StorageStats | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    backupApi.storage().then(setStats).catch(() => setError(true))
  }, [])

  if (error) {
    return (
      <div className="border border-border bg-card p-6">
        <p className="text-sm text-muted-foreground">{t('settings.storageError')}</p>
      </div>
    )
  }

  if (!stats) {
    return (
      <div className="border border-border bg-card p-6 text-center">
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      </div>
    )
  }

  const usedPct = stats.disk_total > 0 ? Math.min(100, (stats.disk_used / stats.disk_total) * 100) : 0
  const low = stats.disk_total > 0 && stats.disk_free / stats.disk_total < 0.1

  return (
    <div className="border border-border bg-card p-6">
      <div className="flex items-center justify-between gap-3 mb-3">
        <p className="font-mono-label text-foreground flex items-center gap-1.5">
          <HardDrive size={12} strokeWidth={1.5} /> {t('settings.storageDiskLabel')}
        </p>
        <p className={`font-mono-label text-xs ${low ? 'text-red-400' : 'text-muted-foreground'}`}>
          {t('settings.storageFreeOfTotal', { free: formatBytes(stats.disk_free), total: formatBytes(stats.disk_total) })}
        </p>
      </div>
      <div className="w-full h-2 bg-input border border-border overflow-hidden">
        <div className={`h-full transition-all duration-300 ${low ? 'bg-red-400' : 'bg-accent'}`} style={{ width: `${usedPct}%` }} />
      </div>
      {low && (
        <p className="flex items-center gap-1.5 mt-2 font-mono-label text-[10px] text-red-400">
          <AlertTriangle size={12} /> {t('settings.storageLowWarning')}
        </p>
      )}
      <div className="mt-4 pt-4 border-t border-border flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{t('settings.storageUploadsLabel')}</p>
        <p className="font-mono-label text-foreground text-xs">{formatBytes(stats.uploads_size)}</p>
      </div>
    </div>
  )
}

function ComposeBlock() {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    navigator.clipboard.writeText(COMPOSE_SNIPPET)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="border border-border bg-card">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted">
        <span className="font-mono-label text-muted-foreground text-[10px]">docker-compose.yml</span>
        <button onClick={handleCopy} className="flex items-center gap-1.5 font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors">
          {copied ? <><Check size={10} className="text-green-400" /> {t('common.copied')}</> : <><Copy size={10} /> {t('common.copy')}</>}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-foreground overflow-x-auto leading-relaxed">
        <code>{COMPOSE_SNIPPET}</code>
      </pre>
    </div>
  )
}

export default function SystemTab({
  backingUp,
  imageTag,
  onStartBackup,
  onCloseBackup,
}: {
  backingUp: boolean
  imageTag: string
  onStartBackup: () => void
  onCloseBackup: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <section className="mb-10">
        <h2 className="text-xl font-black tracking-tight text-foreground mb-4">{t('settings.backupSectionTitle')}</h2>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.backupDesc')}</p>
        <div className="border border-border bg-card p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-mono-label text-foreground mb-1">{t('settings.fullBackupLabel')}</p>
            <p className="text-xs text-muted-foreground">{t('settings.fullBackupDesc')}</p>
          </div>
          <Button onClick={onStartBackup} disabled={backingUp}>
            <Download size={14} />
            {backingUp ? t('settings.preparing') : t('settings.downloadBackup')}
          </Button>
        </div>
        {backingUp && <BackupModal onClose={onCloseBackup} />}
        <RestoreBackup />
        <CloudBackup />
      </section>

      <section className="mb-10">
        <h2 className="text-xl font-black tracking-tight text-foreground mb-4">{t('settings.storageSectionTitle')}</h2>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.storageSectionDesc')}</p>
        <StorageStatus />
      </section>

      <section className="mb-10">
        <h2 className="text-xl font-black tracking-tight text-foreground mb-4">{t('settings.deploymentSectionTitle')}</h2>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.deploymentDescPrefix')}{' '}
          <code className="font-mono text-xs bg-muted px-1.5 py-0.5 text-foreground">docker compose up</code>.{' '}
          {t('settings.deploymentDescSuffix')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          {[
            { label: t('settings.backendImage'), repo: 'crosswax/lanpartymanager-backend', url: DOCKER_HUB_BACKEND },
            { label: t('settings.frontendImage'), repo: 'crosswax/lanpartymanager-frontend', url: DOCKER_HUB_FRONTEND },
          ].map(({ label, repo, url }) => (
            <ExternalLinkButton
              key={repo}
              href={url}
              className="border border-border bg-card p-4 flex items-center justify-between group hover:border-accent transition-colors duration-150"
            >
              <div>
                <p className="font-mono-label text-muted-foreground text-[10px] mb-1">{label}</p>
                <p className="font-mono text-sm text-foreground">{repo}</p>
                <p className="font-mono-label text-muted-foreground text-[10px] mt-1">:latest · {imageTag}</p>
              </div>
              <ExternalLink size={12} strokeWidth={1.5} className="text-muted-foreground group-hover:text-accent transition-colors flex-shrink-0" />
            </ExternalLinkButton>
          ))}
        </div>

        <ComposeBlock />
      </section>
    </>
  )
}
