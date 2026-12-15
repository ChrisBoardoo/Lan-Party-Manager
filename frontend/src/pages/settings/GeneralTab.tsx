import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CURRENCIES, useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'
import type { AppSetting } from '../../types'
import AnnouncementsManager from '../../components/AnnouncementsManager'
import DeletedUsersHistory from '../../components/DeletedUsersHistory'

const CURRENCY_NAMES: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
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
            <CurrencyRow
              value={settings.find((s) => s.key === 'currency')?.value ?? null}
              onSave={onSave}
            />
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
