import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, CheckCircle2, Mail, Send } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { settingsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import type { AppSetting } from '../../types'
import Button from '../../components/ui/Button'
import ExternalLinkButton from '../../components/ui/ExternalLink'
import { FeatureToggleRow, SettingRow } from './SettingsControls'

function DiscordTest({ hasWebhook }: { hasWebhook: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<'announcement' | 'reminder' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; type: string } | null>(null)

  const run = async (type: 'announcement' | 'reminder') => {
    setBusy(type)
    setResult(null)
    try {
      await settingsApi.testDiscord(type)
      setResult({ ok: true, type })
    } catch {
      setResult({ ok: false, type })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-4 border border-border bg-card p-4">
      <p className="font-mono-label text-foreground mb-1">{t('settings.discordTestLabel')}</p>
      <p className="text-xs text-muted-foreground mb-3">
        {hasWebhook ? t('settings.discordTestDesc') : t('settings.discordTestNoWebhook')}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" className="max-w-full !whitespace-normal" disabled={!hasWebhook || busy !== null} onClick={() => run('announcement')}>
          <Send size={12} /> {busy === 'announcement' ? t('settings.discordTesting') : t('settings.discordTestAnnouncement')}
        </Button>
        <Button size="sm" variant="outline" className="max-w-full !whitespace-normal" disabled={!hasWebhook || busy !== null} onClick={() => run('reminder')}>
          <Send size={12} /> {busy === 'reminder' ? t('settings.discordTesting') : t('settings.discordTestReminder')}
        </Button>
        {result && (
          <span className={`flex items-center gap-1.5 font-mono-label text-[10px] ${result.ok ? 'text-green-400' : 'text-red-400'}`}>
            {result.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
            {result.ok ? t('settings.discordTestSent') : t('settings.discordTestFailed')}
          </span>
        )}
      </div>
    </div>
  )
}

function SmtpTest({ hasHost }: { hasHost: boolean }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [recipient, setRecipient] = useState(user?.email ?? '')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  const run = async () => {
    setBusy(true)
    setResult(null)
    try {
      const res = await settingsApi.testSmtp(recipient.trim() || undefined)
      setResult({ ok: true, message: t('settings.smtpTestSent', { to: res.to }) })
    } catch (e) {
      setResult({ ok: false, message: apiErrorMessage(e, t) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 border border-border bg-card p-4">
      <p className="font-mono-label text-foreground mb-1">{t('settings.smtpTestLabel')}</p>
      <p className="text-xs text-muted-foreground mb-3">
        {hasHost ? t('settings.smtpTestDesc') : t('settings.smtpTestNoHost')}
      </p>
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <input
          type="email"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder={user?.email || 'test@example.com'}
          disabled={!hasHost || busy}
          aria-label={t('settings.smtpTestRecipient')}
          className="h-9 px-3 bg-input border border-border text-sm text-foreground flex-1 min-w-0 focus:border-accent outline-none disabled:opacity-50"
        />
        <Button
          size="sm"
          variant="outline"
          className="w-full sm:w-auto justify-center"
          disabled={!hasHost || busy || !recipient.trim()}
          onClick={run}
        >
          <Mail size={12} /> {busy ? t('settings.smtpTesting') : t('settings.smtpTestButton')}
        </Button>
      </div>
      {result && (
        <p className={`mt-2.5 flex items-center gap-1.5 font-mono-label text-[10px] ${result.ok ? 'text-green-400' : 'text-red-400'}`}>
          {result.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
          <span>{result.message}</span>
        </p>
      )}
    </div>
  )
}

export default function IntegrationsTab({
  settings,
  loading,
  onSave,
}: {
  settings: AppSetting[]
  loading: boolean
  onSave: (key: string, value: string) => Promise<void>
}) {
  const { t } = useTranslation()

  const SETTING_META: Record<string, { label: string; description: string; isSecret?: boolean }> = {
    twitch_client_id: { label: t('settings.twitchClientIdLabel'), description: t('settings.twitchClientIdDesc') },
    twitch_client_secret: { label: t('settings.twitchClientSecretLabel'), description: t('settings.twitchClientSecretDesc'), isSecret: true },
  }
  const DISCORD_META: Record<string, { label: string; description: string }> = {
    discord_invite_url: { label: t('settings.discordInviteLabel'), description: t('settings.discordInviteDesc') },
    discord_webhook_url: { label: t('settings.discordWebhookLabel'), description: t('settings.discordWebhookDesc') },
    app_timezone: { label: t('settings.appTimezoneLabel'), description: t('settings.appTimezoneDesc') },
    reminder_days_before: { label: t('settings.reminderDaysLabel'), description: t('settings.reminderDaysDesc') },
  }
  const DISCORD_SSO_META: Record<string, { label: string; description: string; isSecret?: boolean }> = {
    discord_oauth_client_id: { label: t('settings.discordOauthClientIdLabel'), description: t('settings.discordOauthClientIdDesc') },
    discord_oauth_client_secret: { label: t('settings.discordOauthClientSecretLabel'), description: t('settings.discordOauthClientSecretDesc'), isSecret: true },
  }
  const STEAM_LINK_META: Record<string, { label: string; description: string; isSecret?: boolean }> = {
    steam_web_api_key: { label: t('settings.steamWebApiKeyLabel'), description: t('settings.steamWebApiKeyDesc'), isSecret: true },
  }
  const DISCORD_TEMPLATE_META: Record<string, { label: string; description: string; multiline?: boolean }> = {
    discord_tpl_reminder: { label: t('settings.discordReminderLabel'), description: t('settings.discordReminderDesc'), multiline: true },
    discord_tpl_announcement: { label: t('settings.discordAnnouncementLabel'), description: t('settings.discordAnnouncementDesc'), multiline: true },
  }
  const EMAIL_META: Record<string, { label: string; description: string; isSecret?: boolean }> = {
    smtp_host: { label: t('settings.smtpHostLabel'), description: t('settings.smtpHostDesc') },
    smtp_port: { label: t('settings.smtpPortLabel'), description: t('settings.smtpPortDesc') },
    smtp_username: { label: t('settings.smtpUsernameLabel'), description: t('settings.smtpUsernameDesc') },
    smtp_password: { label: t('settings.smtpPasswordLabel'), description: t('settings.smtpPasswordDesc'), isSecret: true },
    smtp_from_address: { label: t('settings.smtpFromLabel'), description: t('settings.smtpFromDesc') },
    smtp_use_tls: { label: t('settings.smtpTlsLabel'), description: t('settings.smtpTlsDesc') },
    app_base_url: { label: t('settings.appBaseUrlLabel'), description: t('settings.appBaseUrlDesc') },
  }

  const renderRows = (metaMap: Record<string, { label: string; description: string; isSecret?: boolean; multiline?: boolean }>) =>
    settings.map((s) => {
      const meta = metaMap[s.key]
      if (!meta) return null
      return (
        <SettingRow
          key={s.key}
          settingKey={s.key}
          label={meta.label}
          description={meta.description}
          value={s.value}
          isSecret={meta.isSecret}
          multiline={meta.multiline}
          onSave={onSave}
        />
      )
    })

  const baseUrl = (settings.find((s) => s.key === 'app_base_url')?.value || '').replace(/\/$/, '')

  return (
    <>
      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.twitchSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.twitchDesc')} <span className="font-mono text-muted-foreground">dev.twitch.tv</span>.
        </p>
        <div className="border border-border bg-card">
          {loading ? <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div> : renderRows(SETTING_META)}
        </div>
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.discordSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.discordDesc')}</p>
        <div className="border border-border bg-card mb-4">
          {loading ? <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div> : renderRows(DISCORD_META)}
        </div>
        <p className="text-xs text-muted-foreground mb-2">{t('settings.discordTemplatesIntro')}</p>
        <div className="border border-border bg-card">
          {loading ? <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div> : renderRows(DISCORD_TEMPLATE_META)}
        </div>
        {!loading && <DiscordTest hasWebhook={!!settings.find((s) => s.key === 'discord_webhook_url')?.value} />}
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.discordSsoSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.discordSsoDesc')} <span className="font-mono text-muted-foreground">discord.com/developers</span>.
        </p>
        <div className="border border-border bg-card">
          {loading ? (
            <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div>
          ) : (
            <>
              <FeatureToggleRow
                settingKey="discord_oauth_enabled"
                label={t('settings.discordOauthEnabledLabel')}
                description={t('settings.discordOauthEnabledDesc')}
                value={settings.find((s) => s.key === 'discord_oauth_enabled')?.value ?? null}
                onToggle={onSave}
                defaultOff
              />
              {renderRows(DISCORD_SSO_META)}
            </>
          )}
        </div>
        {!loading && (
          <p className="text-xs text-muted-foreground mt-3 leading-relaxed">
            {t('settings.discordSsoRedirectHint')}{' '}
            <span className="font-mono text-foreground break-all">{baseUrl}/api/auth/discord/callback</span>
          </p>
        )}
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.steamLinkSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          {t('settings.steamLinkDesc')}{' '}
          <ExternalLinkButton href="https://steamcommunity.com/dev/apikey" className="font-mono text-accent hover:underline">
            steamcommunity.com/dev/apikey
          </ExternalLinkButton>.
        </p>
        <div className="border border-border bg-card">
          {loading ? (
            <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div>
          ) : (
            <>
              <FeatureToggleRow
                settingKey="steam_link_enabled"
                label={t('settings.steamLinkEnabledLabel')}
                description={t('settings.steamLinkEnabledDesc')}
                value={settings.find((s) => s.key === 'steam_link_enabled')?.value ?? null}
                onToggle={onSave}
                defaultOff
              />
              {renderRows(STEAM_LINK_META)}
            </>
          )}
        </div>
        {!loading && (
          <p className="text-xs text-muted-foreground mt-3 leading-relaxed">
            {t('settings.steamLinkRedirectHint')}{' '}
            <span className="font-mono text-foreground break-all">{baseUrl}/api/auth/steam/callback</span>
          </p>
        )}
      </section>

      <section className="mb-10">
        <div className="flex items-center gap-3 mb-4">
          <h2 className="text-xl font-black tracking-tight text-foreground">{t('settings.emailSectionTitle')}</h2>
          <span className="font-mono-label text-accent text-xs">{t('settings.adminOnlyTag')}</span>
        </div>
        <p className="text-sm text-muted-foreground mb-6">{t('settings.emailDesc')}</p>
        <div className="border border-border bg-card">
          {loading ? <div className="p-8 text-center"><p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p></div> : renderRows(EMAIL_META)}
        </div>
        {!loading && <SmtpTest hasHost={!!settings.find((s) => s.key === 'smtp_host')?.value} />}
      </section>
    </>
  )
}
