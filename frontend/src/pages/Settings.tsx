import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useLoad } from '../hooks/useLoad'
import { settingsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import LoadError from '../components/ui/LoadError'
import type { AppSetting } from '../types'
import { FEATURE_PRESETS, SETTINGS_TABS, type SettingsTab } from './settings/featurePresets'
import GeneralTab from './settings/GeneralTab'
import FeaturesTab from './settings/FeaturesTab'
import LanTab from './settings/LanTab'
import IntegrationsTab from './settings/IntegrationsTab'
import SystemTab from './settings/SystemTab'

const IMAGE_TAG = ':1.7.0'

export default function Settings() {
  const { user } = useAuth()
  const { prizesEnabled, planningEnabled, trophiesEnabled, serversEnabled, merchEnabled, refreshConfig } = useAppConfig()
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab') as SettingsTab | null
  const activeTab: SettingsTab = rawTab && SETTINGS_TABS.includes(rawTab) ? rawTab : 'general'
  const setTab = (tab: SettingsTab) => {
    setSearchParams(tab === 'general' ? {} : { tab }, { replace: true })
  }
  const [settings, setSettings] = useState<AppSetting[]>([])
  const [backingUp, setBackingUp] = useState(false)
  const [applyingPreset, setApplyingPreset] = useState<string | null>(null)

  const load = async () => {
    setSettings(await settingsApi.getAll())
  }

  const { loading, error, retry } = useLoad(load, [])

  // After every hook: a return before them broke the rules of hooks (F-10 of
  // the 2026-10-20 review — harmless only while the role never changes).
  if (user?.role !== 'admin') return <Navigate to="/" replace />

  const handleSave = async (key: string, value: string) => {
    await settingsApi.update(key, value || null)
    await load()
  }

  const applyPreset = async (presetId: 'essential' | 'friends' | 'all') => {
    const label = t(`settings.presets.${presetId}`)
    if (!(await confirm(t('settings.presets.confirm', { name: label })))) return
    setApplyingPreset(presetId)
    try {
      const entries = Object.entries(FEATURE_PRESETS[presetId])
      await Promise.all(entries.map(([k, v]) => settingsApi.update(k, v)))
      await Promise.all([load(), refreshConfig()])
      push(t('settings.presets.applied'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setApplyingPreset(null)
    }
  }

  return (
    <main className="max-w-6xl mx-auto px-6 py-12">
      {error && <LoadError message={error} onRetry={retry} />}
      <div className="mb-8">
        <div className="font-mono-label text-accent mb-3">{t('settings.tagline')}</div>
        <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
          {t('settings.heroLine1')}
          <br />
          <span className="lpm-shimmer">{t('settings.heroLine2')}</span>
        </h1>
      </div>

      <nav
        aria-label={t('settings.tagline')}
        className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-8 border-b border-border -mx-1 px-1"
      >
        {SETTINGS_TABS.map((tab) => {
          const active = activeTab === tab
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setTab(tab)}
              aria-current={active ? 'page' : undefined}
              className={`font-mono-label text-xs px-3.5 py-2.5 border whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground'
              }`}
            >
              {t(`settings.tabs.${tab}`)}
            </button>
          )
        })}
      </nav>

      {activeTab === 'general' && <GeneralTab settings={settings} loading={loading} onSave={handleSave} />}
      {activeTab === 'features' && (
        <FeaturesTab
          settings={settings}
          loading={loading}
          prizesEnabled={prizesEnabled}
          planningEnabled={planningEnabled}
          applyingPreset={applyingPreset}
          onApplyPreset={applyPreset}
          onSave={handleSave}
        />
      )}
      {activeTab === 'lan' && (
        <LanTab
          settings={settings}
          loading={loading}
          trophiesEnabled={trophiesEnabled}
          serversEnabled={serversEnabled}
          merchEnabled={merchEnabled}
          onSave={handleSave}
        />
      )}
      {activeTab === 'integrations' && <IntegrationsTab settings={settings} loading={loading} onSave={handleSave} />}
      {activeTab === 'system' && (
        <SystemTab
          backingUp={backingUp}
          imageTag={IMAGE_TAG}
          onStartBackup={() => setBackingUp(true)}
          onCloseBackup={() => setBackingUp(false)}
        />
      )}
    </main>
  )
}
