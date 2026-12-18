import { useState } from 'react'
import type { FieldErrors, UseFormHandleSubmit, UseFormRegister, UseFormWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Check, KeyRound, Mail, Pencil, Shield, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { usersApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import PushNotificationsCard from '../../components/PushNotificationsCard'
import type { User } from '../../types'

export interface PasswordChangeForm {
  current_password: string
  new_password: string
  confirm_new_password: string
}

interface ProfileAccountTabProps {
  user: User
  editingUsername: boolean
  usernameDraft: string
  usernameSaving: boolean
  usernameError: string
  onUsernameDraftChange: (v: string) => void
  onStartEditUsername: () => void
  onCancelEditUsername: () => void
  onSaveUsername: () => void
  registerPw: UseFormRegister<PasswordChangeForm>
  handleSubmitPw: UseFormHandleSubmit<PasswordChangeForm>
  watchPw: UseFormWatch<PasswordChangeForm>
  pwErrors: FieldErrors<PasswordChangeForm>
  pwSubmitting: boolean
  pwSaved: boolean
  pwError: string
  onSubmitPasswordChange: (data: PasswordChangeForm) => void
}

/** Tab 4 — Account & Device: account identity, Web Push PWA card, and password update. */
export default function ProfileAccountTab({
  user,
  editingUsername,
  usernameDraft,
  usernameSaving,
  usernameError,
  onUsernameDraftChange,
  onStartEditUsername,
  onCancelEditUsername,
  onSaveUsername,
  registerPw,
  handleSubmitPw,
  watchPw,
  pwErrors,
  pwSubmitting,
  pwSaved,
  pwError,
  onSubmitPasswordChange,
}: ProfileAccountTabProps) {
  const { t } = useTranslation()
  const { refreshUser } = useAuth()
  const { weeklyDigestEnabled } = useAppConfig()
  const { push } = useToast()
  const [digestBusy, setDigestBusy] = useState(false)

  const handleToggleDigest = async () => {
    if (digestBusy) return
    setDigestBusy(true)
    try {
      const next = !user.weekly_digest_opt_in
      await usersApi.setDigestOptIn(next)
      await refreshUser()
      push(next ? t('digest.enabledToast') : t('digest.disabledToast'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setDigestBusy(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <div className="space-y-6">
        <div className="border border-border bg-card p-6 space-y-3">
          <p className="font-mono-label text-muted-foreground">{t('profile.account')}</p>
          <div>
            <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.username')}</p>
            {editingUsername ? (
              <div className="mt-1">
                <div className="flex items-center gap-1.5">
                  <Input
                    value={usernameDraft}
                    onChange={(e) => onUsernameDraftChange(e.target.value)}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); onSaveUsername() }
                      if (e.key === 'Escape') onCancelEditUsername()
                    }}
                    className="h-9 max-w-xs"
                  />
                  <button
                    type="button"
                    onClick={onSaveUsername}
                    disabled={usernameSaving}
                    className="p-2 text-accent hover:text-foreground transition-colors disabled:opacity-50"
                    title={t('common.save')}
                  >
                    <Check size={14} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEditUsername}
                    disabled={usernameSaving}
                    className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                    title={t('common.cancel')}
                  >
                    <X size={14} strokeWidth={2} />
                  </button>
                </div>
                {usernameError && (
                  <p className="font-mono-label text-red-500 text-[10px] mt-1">{usernameError}</p>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <p className="font-semibold text-foreground">{user.username}</p>
                <button
                  type="button"
                  onClick={onStartEditUsername}
                  className="text-muted-foreground hover:text-accent transition-colors"
                  title={t('profile.editUsername')}
                >
                  <Pencil size={12} strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>
          <div>
            <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.email')}</p>
            <p className="font-semibold text-foreground text-sm">{user.email}</p>
          </div>
          <div>
            <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.role')}</p>
            <div className="flex items-center gap-2 mt-1">
              {user.role === 'admin' && <Shield size={14} className="text-accent" strokeWidth={1.5} />}
              <Badge variant={user.role === 'admin' ? 'accent' : user.role === 'treasurer' ? 'warning' : 'default'}>
                {t(`nav.role.${user.role}`)}
              </Badge>
            </div>
          </div>
        </div>

        <PushNotificationsCard />

        {weeklyDigestEnabled && (
          <div className="border border-border bg-card p-6 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-mono-label text-accent flex items-center gap-1.5">
                  <Mail size={12} strokeWidth={1.75} aria-hidden="true" />
                  {t('digest.profileTitle')}
                </p>
                <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                  {t('digest.profileDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!user.weekly_digest_opt_in}
                disabled={digestBusy}
                onClick={() => { void handleToggleDigest() }}
                className={`px-3 py-1.5 border font-mono-label text-[10px] shrink-0 transition-colors disabled:opacity-50 ${
                  user.weekly_digest_opt_in
                    ? 'border-emerald-500 bg-emerald-600 text-white'
                    : 'border-border bg-background text-muted-foreground hover:border-accent hover:text-foreground'
                }`}
              >
                {user.weekly_digest_opt_in ? t('common.enabled') : t('common.disabled')}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="border border-border bg-card p-6">
        <p className="font-mono-label text-muted-foreground mb-4 flex items-center gap-1.5">
          <KeyRound size={12} strokeWidth={1.5} /> {t('profile.changePasswordTitle')}
        </p>
        <form onSubmit={handleSubmitPw(onSubmitPasswordChange)} className="space-y-3 max-w-sm">
          <Input
            label={t('profile.currentPasswordLabel')}
            type="password"
            autoComplete="current-password"
            {...registerPw('current_password', { required: t('profile.currentPasswordRequired') })}
            error={pwErrors.current_password?.message}
          />
          <Input
            label={t('profile.newPasswordLabel')}
            type="password"
            autoComplete="new-password"
            {...registerPw('new_password', {
              required: t('profile.newPasswordRequired'),
              minLength: { value: 8, message: t('register.passwordMinLength') },
              validate: (v) =>
                new TextEncoder().encode(v).length <= 72 || t('register.passwordMaxLength'),
            })}
            error={pwErrors.new_password?.message}
          />
          <Input
            label={t('profile.confirmNewPasswordLabel')}
            type="password"
            autoComplete="new-password"
            {...registerPw('confirm_new_password', {
              required: t('profile.confirmNewPasswordRequired'),
              validate: (v) => v === watchPw('new_password') || t('register.passwordsNoMatch'),
            })}
            error={pwErrors.confirm_new_password?.message}
          />
          {pwError && (
            <p className="font-mono-label text-red-500">{pwError}</p>
          )}
          <Button type="submit" variant="outline" size="sm" className="w-full" disabled={pwSubmitting}>
            {pwSubmitting ? t('profile.saving') : pwSaved ? (
              <><Check size={14} /> {t('profile.passwordChanged')}</>
            ) : (
              t('profile.changePasswordButton')
            )}
          </Button>
        </form>
      </div>
    </div>
  )
}
