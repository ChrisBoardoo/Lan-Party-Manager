import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, Save } from 'lucide-react'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'
import Button from '../../components/ui/Button'

export function SettingRow({
  label,
  description,
  settingKey,
  value,
  onSave,
  isSecret,
  multiline,
}: {
  label: string
  description: string
  settingKey: string
  value: string | null
  onSave: (key: string, value: string) => Promise<void>
  isSecret?: boolean
  multiline?: boolean
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState(value ?? '')
  const [saving, setSaving] = useState(false)
  const [showSecret, setShowSecret] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(settingKey, input)
      setEditing(false)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const displayValue = isSecret && value
    ? (showSecret ? value : value.slice(0, 4) + '••••••••••••')
    : (value ?? '—')

  return (
    <div className="px-4 py-4 border-b border-border last:border-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <p className="font-mono-label text-foreground mb-0.5">{label}</p>
          <p className="text-xs text-muted-foreground mb-2">{description}</p>
          {!editing ? (
            <div className="flex items-center gap-2">
              {multiline ? (
                <pre className="font-mono text-xs text-muted-foreground bg-muted px-2 py-1.5 whitespace-pre-wrap max-w-xl">
                  {displayValue}
                </pre>
              ) : (
                <code className="font-mono text-xs text-muted-foreground bg-muted px-2 py-1">
                  {displayValue}
                </code>
              )}
              {isSecret && value && (
                <button
                  onClick={() => setShowSecret((s) => !s)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  {showSecret ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              )}
            </div>
          ) : (
            <div className={`flex items-start gap-2 ${multiline ? 'max-w-xl' : 'max-w-sm'}`}>
              {multiline ? (
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  rows={4}
                  className="flex-1 px-3 py-2 bg-input border border-border text-foreground text-sm focus:border-accent outline-none font-mono resize-y"
                  autoFocus
                />
              ) : (
                <input
                  type={isSecret && !showSecret ? 'password' : 'text'}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={t('settings.enterFieldPlaceholder', { label: label.toLowerCase() })}
                  className="flex-1 h-9 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none font-mono"
                  autoFocus
                />
              )}
              {isSecret && (
                <button
                  type="button"
                  onClick={() => setShowSecret((s) => !s)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              )}
              <Button size="sm" onClick={handleSave} disabled={saving}>
                <Save size={12} /> {saving ? '...' : t('common.save')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { setInput(value ?? ''); setEditing(false) }}>
                {t('common.cancel')}
              </Button>
            </div>
          )}
        </div>
        {!editing && (
          <button
            onClick={() => setEditing(true)}
            className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
          >
            {t('common.edit')}
          </button>
        )}
      </div>
    </div>
  )
}

// Boolean feature flag stored as the string "true"/"false"; enabled unless
// explicitly "false", matching the backend's get_public_config default.
export function FeatureToggleRow({
  settingKey,
  label,
  description,
  value,
  onToggle,
  defaultOff,
}: {
  settingKey: string
  label: string
  description: string
  value: string | null
  onToggle: (key: string, value: string) => Promise<void>
  defaultOff?: boolean
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { refreshConfig } = useAppConfig()
  const [saving, setSaving] = useState(false)
  const enabled = defaultOff ? value === 'true' : value !== 'false'

  const handleToggle = async () => {
    setSaving(true)
    try {
      await onToggle(settingKey, enabled ? 'false' : 'true')
      await refreshConfig()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="px-4 py-4 flex items-start justify-between gap-4 border-b border-border last:border-0">
      <div className="flex-1 min-w-0">
        <p className="font-mono-label text-foreground mb-0.5">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <button
        type="button"
        onClick={handleToggle}
        disabled={saving}
        role="switch"
        aria-checked={enabled}
        aria-label={label}
        className={`relative w-11 h-6 flex-shrink-0 border transition-colors duration-150 disabled:opacity-50 ${
          enabled ? 'bg-accent border-accent' : 'bg-input border-border'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 bg-background transition-all duration-150 ${
            enabled ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  )
}
