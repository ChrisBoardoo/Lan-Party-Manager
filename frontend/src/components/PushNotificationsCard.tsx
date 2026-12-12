import { useRef, useState } from 'react'
import axios from 'axios'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Bell, Info, PlusSquare, Send, Share } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useLoad } from '../hooks/useLoad'
import { pushApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { disablePush, enablePush, loadPushDevice, setAnnouncements, type PushState } from '../lib/push'
import Button from './ui/Button'
import LoadError from './ui/LoadError'

// The Profile's "Notifications on this device" card (piste M of the 1.6.0
// roadmap). Per device, not per account: a member may want them on the phone
// and not on the work laptop. Self-contained like RiotIdCard; the browser
// work is in lib/push.ts. Every state that can't have notifications says why,
// and what would change it.

type Busy = 'device' | 'announcements' | 'test' | null

export default function PushNotificationsCard() {
  const { t } = useTranslation()
  const { user, isAdmin } = useAuth()
  const { push } = useToast()
  const userId = user?.id ?? 0
  const { data, loading, error, retry, setData } = useLoad(() => loadPushDevice(userId), [userId])
  const [busy, setBusy] = useState<Busy>(null)
  // A double tap lands before `disabled` re-renders (DiscordButton's busyRef):
  // two subscribe() calls would race each other.
  const busyRef = useRef(false)

  // `action` starts synchronously, still inside the tap: enablePush must
  // reach Notification.requestPermission() before anything is awaited.
  const run = async (what: Exclude<Busy, null>, action: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(what)
    try {
      await action()
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  const toggleDevice = () =>
    run('device', async () => {
      if (!data) return
      if (data.state === 'on') {
        try {
          await disablePush()
          setData({ ...data, state: 'off', endpoint: null, announcements: false })
        } catch {
          // disablePush only throws when the browser itself refused to drop
          // the subscription (the server's answer doesn't matter there).
          push(t('push.unsubscribeFailed'), 'error')
        }
        return
      }
      if (!data.publicKey) {
        push(t('push.subscribeFailed'), 'error')
        return
      }
      try {
        const result = await enablePush(data.publicKey, userId)
        if (result.outcome === 'denied') {
          setData({ ...data, state: 'denied' })
        } else if (result.outcome === 'dismissed') {
          push(t('push.dismissed'), 'info')
        } else {
          setData({ ...data, state: 'on', endpoint: result.endpoint, announcements: result.announcements })
          push(t('push.enabledToast'), 'success')
        }
      } catch (e) {
        if (Notification.permission === 'denied') {
          setData({ ...data, state: 'denied' })
          return
        }
        // The server's refusal in its own words; the browser's (push service
        // unreachable, Brave without Google's push…) in ours.
        push(axios.isAxiosError(e) ? apiErrorMessage(e, t) : t('push.subscribeFailed'), 'error')
      }
    })

  const toggleAnnouncements = () =>
    run('announcements', async () => {
      if (!data?.endpoint) return
      const next = !data.announcements
      try {
        await setAnnouncements(data.endpoint, userId, next)
        setData({ ...data, announcements: next })
      } catch (e) {
        push(apiErrorMessage(e, t), 'error')
      }
    })

  const sendTest = () =>
    run('test', async () => {
      try {
        const result = await pushApi.test()
        // Not queued: the server has no device of this member on record (it
        // dropped this one) or its send queue is full. Saying "sent" would
        // send the member looking for a notification that never comes.
        if (result?.queued === false) push(t('push.testNotSent'), 'error')
        else push(t('push.testSent'), 'success')
      } catch (e) {
        push(apiErrorMessage(e, t), 'error')
      }
    })

  return (
    <div className="border border-border bg-card p-6 space-y-4">
      <div>
        <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
          <Bell size={12} strokeWidth={1.5} /> {t('push.title')}
        </p>
        <p className="text-xs text-muted-foreground mt-1">{t('push.intro')}</p>
      </div>

      {loading ? (
        <p className="font-mono-label text-muted-foreground text-[10px] animate-pulse">{t('common.loading')}</p>
      ) : error ? (
        <LoadError message={error} onRetry={retry} />
      ) : !data ? null : isUnavailable(data.state) ? (
        <Unavailable state={data.state} isAdmin={isAdmin} />
      ) : (
        <>
          <div className="border border-border">
            <SwitchRow
              label={t('push.deviceLabel')}
              description={data.state === 'on' ? t('push.deviceOn') : t('push.deviceOff')}
              checked={data.state === 'on'}
              disabled={busy !== null}
              onToggle={toggleDevice}
            />
            {data.state === 'on' && (
              <SwitchRow
                label={t('push.announcementsLabel')}
                description={t('push.announcementsDesc')}
                checked={data.announcements}
                disabled={busy !== null}
                onToggle={toggleAnnouncements}
              />
            )}
          </div>
          {data.state === 'on' && (
            <Button type="button" variant="outline" size="sm" onClick={sendTest} disabled={busy !== null}>
              <Send size={14} strokeWidth={1.5} />
              {t('push.sendTest')}
            </Button>
          )}
        </>
      )}
    </div>
  )
}

type UnavailableState = Exclude<PushState, 'on' | 'off'>

function isUnavailable(state: PushState): state is UnavailableState {
  return state !== 'on' && state !== 'off'
}

/** The switch of the admin's feature rows (Settings' FeatureToggleRow), with
 *  room for a line of explanation under its label. */
function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onToggle,
}: {
  label: string
  description: string
  checked: boolean
  disabled: boolean
  onToggle: () => void
}) {
  return (
    <div className="px-4 py-3 flex items-start justify-between gap-4 border-b border-border last:border-0">
      <div className="flex-1 min-w-0">
        <p className="font-mono-label text-foreground mb-0.5">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`relative w-11 h-6 flex-shrink-0 border transition-colors duration-150 disabled:opacity-50 ${
          checked ? 'bg-accent border-accent' : 'bg-input border-border'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 bg-background transition-all duration-150 ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  )
}

/** Why this device can't have notifications, and what would change it. */
function Unavailable({ state, isAdmin }: { state: UnavailableState; isAdmin: boolean }) {
  const { t } = useTranslation()
  let body
  switch (state) {
    case 'disabled':
      body = (
        <>
          <p>{t('push.stateDisabled')}</p>
          {isAdmin ? (
            <p>
              {t('push.stateDisabledAdmin')}{' '}
              <Link to="/settings" className="text-accent hover:underline">
                {t('push.openSettings')}
              </Link>
            </p>
          ) : (
            <p>{t('push.stateDisabledMember')}</p>
          )}
        </>
      )
      break
    case 'ios-install':
      body = (
        <>
          <p>{t('push.stateIosInstall')}</p>
          <ol className="space-y-1.5">
            <li className="flex items-start gap-2">
              <Share size={14} strokeWidth={1.5} className="text-foreground flex-shrink-0 mt-0.5" aria-hidden />
              <span>1. {t('push.iosStep1')}</span>
            </li>
            <li className="flex items-start gap-2">
              <PlusSquare size={14} strokeWidth={1.5} className="text-foreground flex-shrink-0 mt-0.5" aria-hidden />
              <span>2. {t('push.iosStep2')}</span>
            </li>
            <li className="flex items-start gap-2">
              <Bell size={14} strokeWidth={1.5} className="text-foreground flex-shrink-0 mt-0.5" aria-hidden />
              <span>3. {t('push.iosStep3')}</span>
            </li>
          </ol>
        </>
      )
      break
    case 'desktop-app':
      body = <p>{t('push.stateDesktopApp')}</p>
      break
    case 'insecure':
      body = <p>{t('push.stateInsecure')}</p>
      break
    case 'ios-old':
      body = <p>{t('push.stateIosOld')}</p>
      break
    case 'denied':
      body = <p>{t('push.stateDenied')}</p>
      break
    case 'unsupported':
      body = <p>{t('push.stateUnsupported')}</p>
      break
  }
  return (
    <div className="border border-border bg-muted/30 px-4 py-3 flex items-start gap-3">
      <Info size={14} strokeWidth={1.5} className="text-accent flex-shrink-0 mt-0.5" aria-hidden />
      <div className="min-w-0 space-y-2 text-xs text-muted-foreground leading-relaxed break-words">{body}</div>
    </div>
  )
}
