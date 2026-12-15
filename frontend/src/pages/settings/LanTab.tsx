import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import QRCode from 'react-qr-code'
import { AlertTriangle } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'
import { wifiQrPayload } from '../../lib/wifiQr'
import type { AppSetting } from '../../types'
import TrophiesAdminCard from '../../components/trophies/TrophiesAdminCard'
import KioskManager from '../../components/KioskManager'
import ServersAdminCard from '../../components/servers/ServersAdminCard'
import MerchAdminCard from '../../components/merch/MerchAdminCard'
import { FeatureToggleRow, SettingRow } from './SettingsControls'

const WIFI_SECURITY_OPTIONS = ['WPA', 'WEP', 'nopass'] as const

function WifiSecurityRow({
  value,
  onSave,
}: {
  value: string | null
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [saving, setSaving] = useState(false)
  const current = value || 'WPA'

  const handleChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSaving(true)
    try {
      await onSave('wifi_security', e.target.value)
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="px-4 py-4 border-b border-border">
      <p className="font-mono-label text-foreground mb-0.5">{t('settings.wifiSecurityLabel')}</p>
      <p className="text-xs text-muted-foreground mb-3">{t('settings.wifiSecurityDesc')}</p>
      <select
        value={current}
        onChange={handleChange}
        disabled={saving}
        className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none transition-colors disabled:opacity-50"
      >
        {WIFI_SECURITY_OPTIONS.map((s) => (
          <option key={s} value={s} className="bg-muted">
            {t(`settings.wifiSecurity_${s}`)}
          </option>
        ))}
      </select>
    </div>
  )
}

function WifiPreview({ settings }: { settings: AppSetting[] }) {
  const { t } = useTranslation()
  const get = (key: string) => settings.find((s) => s.key === key)?.value ?? null
  const ssid = (get('wifi_ssid') || '').trim()
  const security = (get('wifi_security') || 'WPA') as 'WPA' | 'WEP' | 'nopass'
  const hasBaseUrl = !!get('app_base_url')

  if (!ssid) {
    return <p className="text-xs text-muted-foreground mt-3">{t('settings.wifiEmptyHint')}</p>
  }

  return (
    <div className="border border-border bg-card p-4 mt-4 flex flex-col sm:flex-row items-start gap-4">
      <div className="bg-white p-3 shrink-0">
        <QRCode
          value={wifiQrPayload({ ssid, password: get('wifi_password'), security, hidden: get('wifi_hidden') === 'true' })}
          size={128}
        />
      </div>
      <div className="min-w-0">
        <p className="font-mono-label text-foreground mb-1">{t('settings.wifiPreviewLabel')}</p>
        <p className="text-xs text-muted-foreground">{t('settings.wifiPreviewDesc')}</p>
        {!hasBaseUrl && (
          <p className="flex items-start gap-1.5 mt-3 text-xs text-accent">
            <AlertTriangle size={12} className="shrink-0 mt-0.5" /> {t('settings.wifiNoBaseUrlWarning')}
          </p>
        )}
      </div>
    </div>
  )
}

export default function LanTab({
  settings,
  loading,
  trophiesEnabled,
  serversEnabled,
  merchEnabled,
  onSave,
}: {
  settings: AppSetting[]
  loading: boolean
  trophiesEnabled: boolean
  serversEnabled: boolean
  merchEnabled: boolean
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const val = (key: string) => settings.find((s) => s.key === key)?.value ?? null
  const WIFI_META: Record<string, { label: string; description: string; isSecret?: boolean }> = {
    wifi_ssid: { label: t('settings.wifiSsidLabel'), description: t('settings.wifiSsidDesc') },
    wifi_password: { label: t('settings.wifiPasswordLabel'), description: t('settings.wifiPasswordDesc'), isSecret: true },
  }

  return (
    <>
      {trophiesEnabled && (
        <section className="mb-10">
          <div className="flex items-center gap-3 mb-4">
            <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.trophiesSectionTitle')}</h2>
            <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
          </div>
          <p className="text-sm text-muted-foreground mb-6">{t('settings.trophiesSectionDesc')}</p>
          <TrophiesAdminCard />
        </section>
      )}

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.kioskSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.kioskSectionDesc')}</p>
        <div className="border border-border bg-card mb-4">
          {loading ? (
            <div className="p-8 text-center">
              <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
            </div>
          ) : (
            <>
              <FeatureToggleRow settingKey="kiosk_enabled" label={t('settings.kioskToggleLabel')} description={t('settings.kioskToggleDesc')} value={val('kiosk_enabled')} onToggle={onSave} defaultOff />
              {val('kiosk_enabled') === 'true' && (
                <FeatureToggleRow settingKey="kiosk_live_drop_enabled" label={t('settings.kioskLiveDropLabel')} description={t('settings.kioskLiveDropDesc')} value={val('kiosk_live_drop_enabled')} onToggle={onSave} />
              )}
            </>
          )}
        </div>
        {!loading && val('kiosk_enabled') === 'true' && (
          <KioskManager appBaseUrl={val('app_base_url')} />
        )}
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.wifiSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.wifiSectionDesc')}</p>
        <div className="border border-border bg-card">
          {loading ? (
            <div className="p-8 text-center">
              <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
            </div>
          ) : (
            <>
              {(['wifi_ssid', 'wifi_password'] as const).map((key) => (
                <SettingRow
                  key={key}
                  settingKey={key}
                  label={WIFI_META[key].label}
                  description={WIFI_META[key].description}
                  value={val(key)}
                  isSecret={WIFI_META[key].isSecret}
                  onSave={onSave}
                />
              ))}
              <WifiSecurityRow value={val('wifi_security')} onSave={onSave} />
              <FeatureToggleRow settingKey="wifi_hidden" label={t('settings.wifiHiddenLabel')} description={t('settings.wifiHiddenDesc')} value={val('wifi_hidden')} onToggle={onSave} defaultOff />
            </>
          )}
        </div>
        {!loading && <WifiPreview settings={settings} />}
      </section>

      {serversEnabled && (
        <section className="mb-10">
          <div className="flex items-center gap-3 mb-4">
            <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.serversSectionTitle')}</h2>
            <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
          </div>
          <p className="text-sm text-muted-foreground mb-6">{t('settings.serversSectionDesc')}</p>
          <ServersAdminCard />
        </section>
      )}

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.merchSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.merchSectionDesc')}{' '}
          {!merchEnabled && <span className="text-foreground">{t('settings.merchSectionOff')}</span>}
        </p>
        {!loading && (
          <div className="border border-border bg-card mb-4">
            <FeatureToggleRow settingKey="merch_kiosk_enabled" label={t('settings.merchKioskToggleLabel')} description={t('settings.merchKioskToggleDesc')} value={val('merch_kiosk_enabled')} onToggle={onSave} defaultOff />
          </div>
        )}
        <MerchAdminCard />
      </section>
    </>
  )
}
