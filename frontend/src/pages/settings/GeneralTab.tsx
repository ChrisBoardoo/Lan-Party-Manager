import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CURRENCIES, useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'
import type { AppSetting } from '../../types'
import AnnouncementsManager from '../../components/AnnouncementsManager'
import DeletedUsersHistory from '../../components/DeletedUsersHistory'
import Button from '../../components/ui/Button'
import { FeatureToggleRow } from './SettingsControls'

const CURRENCY_NAMES: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
}

function CrewIdentityRow({
  nameValue,
  taglineValue,
  onSave,
}: {
  nameValue: string | null
  taglineValue: string | null
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { refreshConfig } = useAppConfig()
  const [name, setName] = useState(nameValue ?? '')
  const [tagline, setTagline] = useState(taglineValue ?? '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setName(nameValue ?? '')
  }, [nameValue])

  useEffect(() => {
    setTagline(taglineValue ?? '')
  }, [taglineValue])

  const dirty = name.trim() !== (nameValue ?? '').trim() || tagline.trim() !== (taglineValue ?? '').trim()

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dirty || saving) return
    setSaving(true)
    try {
      if (name.trim() !== (nameValue ?? '').trim()) {
        await onSave('crew_name', name.trim())
      }
      if (tagline.trim() !== (taglineValue ?? '').trim()) {
        await onSave('crew_tagline', tagline.trim())
      }
      await refreshConfig()
      push(t('settings.crewIdentitySaved'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSave} className="px-4 py-4 border-t border-border">
      <p className="font-mono-label text-foreground mb-0.5">{t('settings.crewIdentityLabel')}</p>
      <p className="text-xs text-muted-foreground mb-3">{t('settings.crewIdentityDesc')}</p>
      <div className="flex flex-col sm:flex-row gap-2.5 max-w-2xl">
        <input
          type="text"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('settings.crewNamePlaceholder')}
          aria-label={t('settings.crewNamePlaceholder')}
          disabled={saving}
          className="h-10 px-3 flex-1 bg-input border border-border text-foreground text-sm focus:border-accent outline-none transition-colors disabled:opacity-50"
        />
        <input
          type="text"
          maxLength={80}
          value={tagline}
          onChange={(e) => setTagline(e.target.value)}
          placeholder={t('settings.crewTaglinePlaceholder')}
          aria-label={t('settings.crewTaglinePlaceholder')}
          disabled={saving}
          className="h-10 px-3 flex-1 bg-input border border-border text-foreground text-sm focus:border-accent outline-none transition-colors disabled:opacity-50"
        />
        <Button type="submit" disabled={!dirty || saving} className="w-full sm:w-auto shrink-0">
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}

function CurrencyRow({
  value,
  onSave,
}: {
  value: string | null
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { refreshConfig } = useAppConfig()
  const [saving, setSaving] = useState(false)
  const current = value || '€'

  const handleChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value
    if (next === current) return
    setSaving(true)
    try {
      await onSave('currency', next)
      await refreshConfig()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="px-4 py-4">
      <p className="font-mono-label text-foreground mb-0.5">{t('settings.currencyLabel')}</p>
      <p className="text-xs text-muted-foreground mb-3">{t('settings.currencyDesc')}</p>
      <select
        value={current}
        onChange={handleChange}
        disabled={saving}
        className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none transition-colors disabled:opacity-50"
      >
        {CURRENCIES.map((c) => (
          <option key={c} value={c} className="bg-muted">
            {c} — {CURRENCY_NAMES[c]}
          </option>
        ))}
      </select>
    </div>
  )
}

export default function GeneralTab({
  settings,
  loading,
  onSave,
}: {
  settings: AppSetting[]
  loading: boolean
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()
  return (
    <>
      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.currencySectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.currencySectionDesc')}
        </p>
        <div className="border border-border bg-card">
          {loading ? (
            <div className="p-8 text-center">
              <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
            </div>
          ) : (
            <>
              <CurrencyRow
                value={settings.find((s) => s.key === 'currency')?.value ?? null}
                onSave={onSave}
              />
              <CrewIdentityRow
                nameValue={settings.find((s) => s.key === 'crew_name')?.value ?? null}
                taglineValue={settings.find((s) => s.key === 'crew_tagline')?.value ?? null}
                onSave={onSave}
              />
              <FeatureToggleRow
                settingKey="public_signature_enabled"
                label={t('settings.publicSignatureLabel')}
                description={t('settings.publicSignatureDesc')}
                value={settings.find((s) => s.key === 'public_signature_enabled')?.value ?? null}
                onToggle={onSave}
              />
            </>
          )}
        </div>
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.announcementsSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.announcementsSectionDesc')}</p>
        <AnnouncementsManager />
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.removedUsersSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.removedUsersSectionDesc')}</p>
        <DeletedUsersHistory />
      </section>
    </>
  )
}
