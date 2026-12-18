import { useState, useRef, useEffect, useMemo, type JSX } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Award, Check, Gamepad2, LayoutDashboard, Settings2, Shield } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { apiErrorMessage } from '../lib/apiError'
import { useRevokeObjectUrl } from '../hooks/useRevokeObjectUrl'
import { useUserTrophies } from '../hooks/useUserTrophies'
import { usersApi, eventsApi, discordApi, steamApi, presenceApi } from '../lib/api'
import { LIVE_STATUS_OPTIONS } from '../lib/liveStatus'
import type { UserLiveStatus } from '../types'
import { isEmbeddedInDesktop, requestDiscordAuth, requestSteamAuth } from '../lib/desktopBridge'
import { isUpcoming } from '../lib/eventDates'
import Button from '../components/ui/Button'
import Badge from '../components/ui/Badge'
import { FramedAvatar, StyledName } from '../components/ui/Framed'
import { TrophyCountLine } from '../components/trophies/TrophyCase'
import AchievementsShowcase from '../components/achievements/AchievementsShowcase'
import type { LanEvent, BadgeAward } from '../types'
import ProfileOverviewTab, { type ProfileFormValues } from './profile/ProfileOverviewTab'
import ProfileAchievementsTab from './profile/ProfileAchievementsTab'
import ProfileGamingTab from './profile/ProfileGamingTab'
import ProfileAccountTab, { type PasswordChangeForm } from './profile/ProfileAccountTab'

type ProfileTab = 'overview' | 'achievements' | 'gaming' | 'account'

export default function Profile() {
  const { user, refreshUser, adoptToken } = useAuth()
  const {
    recapEnabled, setupEnabled, merchSizeEnabled, gamesEnabled, lolStatsEnabled,
    trophiesEnabled, avatarFramesEnabled, achievementsEnabled,
  } = useAppConfig()
  const { t } = useTranslation()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [avatarLoading, setAvatarLoading] = useState(false)
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)
  useRevokeObjectUrl(avatarPreview)
  const [avatarError, setAvatarError] = useState('')
  const { push } = useToast()
  const [upcomingEvents, setUpcomingEvents] = useState<LanEvent[]>([])
  const [badges, setBadges] = useState<BadgeAward[]>([])
  const trophyLoad = useUserTrophies(user?.id)
  const trophies = trophyLoad.data ?? []
  const fileRef = useRef<HTMLInputElement>(null)

  const initialTab = useMemo<ProfileTab>(() => {
    if (location.hash === '#achievements') return 'achievements'
    const raw = searchParams.get('tab')
    if (raw === 'overview' || raw === 'achievements' || raw === 'gaming' || raw === 'account') return raw
    if (searchParams.get('discord') || searchParams.get('steam')) return 'gaming'
    return 'overview'
  }, [location.hash, searchParams])
  const [activeTab, setActiveTab] = useState<ProfileTab>(initialTab)

  useEffect(() => {
    if (location.hash === '#achievements') {
      setActiveTab('achievements')
    }
  }, [location.hash])

  const selectTab = (tab: ProfileTab) => {
    setActiveTab(tab)
    const next = new URLSearchParams(searchParams)
    if (tab === 'overview') next.delete('tab')
    else next.set('tab', tab)
    setSearchParams(next, { replace: true })
  }

  const [editingUsername, setEditingUsername] = useState(false)
  const [usernameDraft, setUsernameDraft] = useState('')
  const [usernameSaving, setUsernameSaving] = useState(false)
  const [usernameError, setUsernameError] = useState('')

  const startEditUsername = () => {
    setUsernameDraft(user?.username ?? '')
    setUsernameError('')
    setEditingUsername(true)
  }

  const saveUsername = async () => {
    if (!user) return
    const next = usernameDraft.trim()
    if (next === user.username) {
      setEditingUsername(false)
      return
    }
    if (next.length < 3) {
      setUsernameError(t('profile.usernameTooShort'))
      return
    }
    setUsernameSaving(true)
    setUsernameError('')
    try {
      await usersApi.update(user.id, { username: next })
      await refreshUser()
      setEditingUsername(false)
    } catch (e: any) {
      setUsernameError(
        e.response?.status === 400 ? t('profile.usernameTaken') : t('profile.usernameChangeFailed')
      )
    } finally {
      setUsernameSaving(false)
    }
  }

  useEffect(() => {
    eventsApi.getAll().then((events) => {
      setUpcomingEvents(events.filter((e) => e.my_rsvp === 'in' && isUpcoming(e.end_date)))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!user || !recapEnabled) {
      setBadges([])
      return
    }
    usersApi.badges(user.id).then(setBadges).catch(() => setBadges([]))
  }, [user, recapEnabled])

  // ── Discord linking ──
  const [discordEnabled, setDiscordEnabled] = useState(false)
  const [discordBusy, setDiscordBusy] = useState(false)
  const [discordNotice, setDiscordNotice] = useState('')
  const discordBusyRef = useRef(false)
  const [discordPw, setDiscordPw] = useState('')
  const [discordPwError, setDiscordPwError] = useState('')

  useEffect(() => {
    discordApi.config().then((c) => setDiscordEnabled(c.enabled)).catch(() => {})
  }, [])

  useEffect(() => {
    const d = searchParams.get('discord')
    if (!d) return
    if (d === 'linked') refreshUser()
    setDiscordNotice(d)
    setActiveTab('gaming')
    const next = new URLSearchParams(searchParams)
    next.delete('discord')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const linkDiscord = async () => {
    if (discordBusyRef.current) return
    discordBusyRef.current = true
    setDiscordBusy(true)
    setDiscordPwError('')
    setDiscordNotice('')
    try {
      let ticket: string
      try {
        ticket = await discordApi.linkTicket(discordPw)
      } catch (e: any) {
        setDiscordPwError(
          e.response?.status === 400 ? t('profile.currentPasswordIncorrect') : t('discord.signInFailed')
        )
        return
      }
      setDiscordPw('')
      if (isEmbeddedInDesktop()) {
        requestDiscordAuth('link', ticket)
      } else {
        window.location.href = await discordApi.link(ticket)
      }
    } finally {
      discordBusyRef.current = false
      setDiscordBusy(false)
    }
  }

  const unlinkDiscord = async () => {
    setDiscordBusy(true)
    setDiscordNotice('')
    try {
      await discordApi.unlink()
      await refreshUser()
    } catch {
      setDiscordNotice('unlink_failed')
    } finally {
      setDiscordBusy(false)
    }
  }

  // ── Steam linking ──
  const [steamEnabled, setSteamEnabled] = useState(false)
  const [steamBusy, setSteamBusy] = useState(false)
  const [steamNotice, setSteamNotice] = useState('')
  const steamBusyRef = useRef(false)

  useEffect(() => {
    steamApi.config().then((c) => setSteamEnabled(c.enabled)).catch(() => {})
  }, [])

  useEffect(() => {
    const s = searchParams.get('steam')
    if (!s) return
    if (s === 'linked') refreshUser()
    setSteamNotice(s)
    setActiveTab('gaming')
    const next = new URLSearchParams(searchParams)
    next.delete('steam')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const linkSteam = async () => {
    if (steamBusyRef.current) return
    steamBusyRef.current = true
    setSteamBusy(true)
    try {
      if (isEmbeddedInDesktop()) {
        requestSteamAuth()
      } else {
        window.location.href = await steamApi.link()
      }
    } catch {
      setSteamNotice('error')
    } finally {
      steamBusyRef.current = false
      setSteamBusy(false)
    }
  }

  const unlinkSteam = async () => {
    setSteamBusy(true)
    setSteamNotice('')
    try {
      await steamApi.unlink()
      await refreshUser()
    } catch {
      setSteamNotice('unlink_failed')
    } finally {
      setSteamBusy(false)
    }
  }

  const { register, handleSubmit, watch, setValue, reset, formState: { isDirty } } = useForm<ProfileFormValues>({
    defaultValues: {
      clothing_size: user?.clothing_size ?? '',
      phone: user?.phone ?? '',
      is_meal_prep_volunteer: user?.is_meal_prep_volunteer ?? false,
    },
  })

  const clothingSize = watch('clothing_size')
  const isMealPrep = watch('is_meal_prep_volunteer')

  const onSubmit = async (data: ProfileFormValues) => {
    if (!user) return
    setSaving(true)
    try {
      await usersApi.update(user.id, data)
      await refreshUser()
      reset(data)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !user) return

    setAvatarPreview(URL.createObjectURL(file))
    setAvatarLoading(true)
    setAvatarError('')
    try {
      await usersApi.uploadAvatar(user.id, file)
      await refreshUser()
    } catch {
      setAvatarPreview(null)
      setAvatarError(t('profile.avatarRejected'))
    } finally {
      setAvatarLoading(false)
    }
  }

  const handleAvatarRotate = async () => {
    if (!user) return
    setAvatarPreview(null)
    setAvatarLoading(true)
    setAvatarError('')
    try {
      await usersApi.rotateAvatar(user.id)
      await refreshUser()
    } catch (e) {
      setAvatarError(apiErrorMessage(e, t))
    } finally {
      setAvatarLoading(false)
    }
  }

  const [pwSaved, setPwSaved] = useState(false)
  const [pwError, setPwError] = useState('')
  const {
    register: registerPw,
    handleSubmit: handleSubmitPw,
    watch: watchPw,
    reset: resetPw,
    formState: { errors: pwErrors, isSubmitting: pwSubmitting },
  } = useForm<PasswordChangeForm>()

  const onSubmitPasswordChange = async (data: PasswordChangeForm) => {
    if (!user) return
    setPwError('')
    try {
      const res = await usersApi.changePassword(user.id, {
        current_password: data.current_password,
        new_password: data.new_password,
      })
      adoptToken(res.access_token)
      resetPw()
      setPwSaved(true)
      setTimeout(() => setPwSaved(false), 3000)
    } catch (e: any) {
      if (e.response?.status === 400) {
        setPwError(t('profile.currentPasswordIncorrect'))
      } else {
        setPwError(t('profile.passwordChangeFailed'))
      }
    }
  }

  if (!user) return null

  const linkedCount =
    (discordEnabled && user.discord_username ? 1 : 0) +
    (steamEnabled && user.steam_username ? 1 : 0) +
    ((gamesEnabled || lolStatsEnabled) && user.riot_id ? 1 : 0)
  const linkedTotal =
    (discordEnabled ? 1 : 0) +
    (steamEnabled ? 1 : 0) +
    (gamesEnabled || lolStatsEnabled ? 1 : 0)

  const tabs: { id: ProfileTab; label: string; icon: JSX.Element; badge?: string }[] = [
    {
      id: 'overview',
      label: t('profile.tabs.overview'),
      icon: <LayoutDashboard size={14} strokeWidth={1.75} />,
      badge: upcomingEvents.length > 0 ? String(upcomingEvents.length) : undefined,
    },
    {
      id: 'achievements',
      label: t('profile.tabs.achievements'),
      icon: <Award size={14} strokeWidth={1.75} />,
      badge: trophies.length + badges.length > 0 ? String(trophies.length + badges.length) : undefined,
    },
    {
      id: 'gaming',
      label: t('profile.tabs.gaming'),
      icon: <Gamepad2 size={14} strokeWidth={1.75} />,
      badge: linkedTotal > 0 ? `${linkedCount}/${linkedTotal}` : undefined,
    },
    {
      id: 'account',
      label: t('profile.tabs.account'),
      icon: <Settings2 size={14} strokeWidth={1.75} />,
    },
  ]

  return (
    <main className="max-w-4xl lg:max-w-6xl 3xl:max-w-[1600px] 4xl:max-w-[2240px] 5xl:max-w-[2880px] mx-auto px-6 py-10 pb-24">
      {/* Compact Hero Header */}
      <div className="mb-8 flex flex-wrap items-center gap-5">
        <FramedAvatar userId={user.id} large>
          <div className="w-20 h-20 bg-muted border border-border overflow-hidden flex-shrink-0">
            {(avatarPreview ?? user.avatar_url) ? (
              <img
                src={avatarPreview ?? user.avatar_url ?? ''}
                alt={user.username}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <span className="text-3xl font-black text-muted-foreground">
                  {user.username[0]?.toUpperCase()}
                </span>
              </div>
            )}
          </div>
        </FramedAvatar>

        <div className="min-w-0 flex-1">
          <div className="font-mono-label text-accent mb-1">{t('profile.tagline')}</div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tighter text-foreground leading-none mb-2.5 truncate">
            <StyledName userId={user.id}>{user.username}</StyledName>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {user.role === 'admin' && <Shield size={13} className="text-accent" strokeWidth={1.5} />}
            <Badge variant={user.role === 'admin' ? 'accent' : user.role === 'treasurer' ? 'warning' : 'default'}>
              {t(`nav.role.${user.role}`)}
            </Badge>
            {user.profile_complete ? (
              <Badge variant="success">{t('profile.profileComplete')}</Badge>
            ) : (
              <Badge variant="warning">{t('profile.profileIncomplete')}</Badge>
            )}
            {user.is_meal_prep_volunteer && <Badge variant="muted">🍕 {t('dashboard.chef')}</Badge>}
            {user.is_tournament_organizer && <Badge variant="muted">🏆 {t('dashboard.organizer')}</Badge>}
            {user.is_architect && <Badge variant="muted">📐 {t('dashboard.architect')}</Badge>}
            {user.clothing_size && <Badge variant="muted">{user.clothing_size}</Badge>}
            {achievementsEnabled && (user.login_streak ?? 0) >= 2 && (
              <Badge variant="accent">🔥 {user.login_streak}{t('achievements.daysLetter')}</Badge>
            )}
          </div>
          {(() => {
            const todayStr = new Date().toLocaleDateString('sv-SE')
            const hasLiveLan = upcomingEvents.some((e) => e.start_date <= todayStr && todayStr <= e.end_date)
            if (!hasLiveLan) return null
            const pick = async (st: UserLiveStatus) => {
              const next = user.live_status === st ? null : st
              try {
                await presenceApi.setStatus(next)
                await refreshUser()
              } catch (err) {
                push(apiErrorMessage(err, t), 'error')
              }
            }
            return (
              <div className="mt-2.5 flex items-center flex-wrap gap-1.5">
                {LIVE_STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => { void pick(opt.id) }}
                    className={`px-2 py-0.5 border font-mono-label text-[10px] transition-colors ${
                      user.live_status === opt.id
                        ? opt.pillClass
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {opt.emoji} {t(opt.labelKey)}
                  </button>
                ))}
              </div>
            )
          })()}
          {trophies.length > 0 && (
            <div className="mt-2.5">
              <TrophyCountLine trophies={trophies} />
            </div>
          )}
        </div>
      </div>

      {/* Sticky 4-Tab Switcher */}
      <nav
        aria-label={t('profile.tagline')}
        className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-30 -mx-6 px-6 py-2 mb-6 bg-background/95 backdrop-blur border-y border-border flex items-center gap-1.5 overflow-x-auto scrollbar-thin"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[38px] px-3.5 py-1.5 border font-mono-label text-[11px] inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent/60'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge && (
                <span
                  className={`px-1.5 py-0.5 text-[9px] font-mono ${
                    active ? 'bg-background/25 text-accent-foreground' : 'bg-muted text-foreground'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {activeTab === 'overview' && (
        <ProfileOverviewTab
          user={user}
          upcomingEvents={upcomingEvents}
          merchSizeEnabled={merchSizeEnabled}
          avatarFramesEnabled={avatarFramesEnabled}
          fileRef={fileRef}
          avatarPreview={avatarPreview}
          avatarLoading={avatarLoading}
          avatarError={avatarError}
          onAvatarChange={handleAvatarChange}
          onAvatarRotate={() => { void handleAvatarRotate() }}
          register={register}
          setValue={setValue}
          clothingSize={clothingSize}
          isMealPrep={isMealPrep}
          saving={saving}
          saved={saved}
          onSaveClick={() => { void handleSubmit(onSubmit)() }}
        />
      )}

      {activeTab === 'achievements' && (
        <ProfileAchievementsTab
          achievementsSlot={achievementsEnabled ? <AchievementsShowcase /> : undefined}
          trophiesEnabled={trophiesEnabled}
          trophies={trophies}
          trophyError={trophyLoad.error}
          trophyLoaded={!!trophyLoad.data}
          onRetryTrophies={trophyLoad.retry}
          badges={badges}
        />
      )}

      {activeTab === 'gaming' && (
        <ProfileGamingTab
          user={user}
          setupEnabled={setupEnabled}
          gamesEnabled={gamesEnabled}
          lolStatsEnabled={lolStatsEnabled}
          discordEnabled={discordEnabled}
          discordBusy={discordBusy}
          discordNotice={discordNotice}
          discordPw={discordPw}
          discordPwError={discordPwError}
          onDiscordPwChange={setDiscordPw}
          onLinkDiscord={() => { void linkDiscord() }}
          onUnlinkDiscord={() => { void unlinkDiscord() }}
          steamEnabled={steamEnabled}
          steamBusy={steamBusy}
          steamNotice={steamNotice}
          onLinkSteam={() => { void linkSteam() }}
          onUnlinkSteam={() => { void unlinkSteam() }}
        />
      )}

      {activeTab === 'account' && (
        <ProfileAccountTab
          user={user}
          editingUsername={editingUsername}
          usernameDraft={usernameDraft}
          usernameSaving={usernameSaving}
          usernameError={usernameError}
          onUsernameDraftChange={setUsernameDraft}
          onStartEditUsername={startEditUsername}
          onCancelEditUsername={() => setEditingUsername(false)}
          onSaveUsername={() => { void saveUsername() }}
          registerPw={registerPw}
          handleSubmitPw={handleSubmitPw}
          watchPw={watchPw}
          pwErrors={pwErrors}
          pwSubmitting={pwSubmitting}
          pwSaved={pwSaved}
          pwError={pwError}
          onSubmitPasswordChange={(d) => { void onSubmitPasswordChange(d) }}
        />
      )}

      {/* Sticky Dirty-State Save Bar */}
      {isDirty && (
        <div className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] lg:bottom-4 inset-x-4 max-w-xl mx-auto z-40 border border-accent bg-card/95 backdrop-blur px-4 py-2.5 flex items-center justify-between gap-3 shadow-lg">
          <span className="font-mono-label text-[11px] text-accent truncate">
            {t('profile.tabs.unsavedChanges')}
          </span>
          <Button type="button" size="sm" disabled={saving} onClick={() => { void handleSubmit(onSubmit)() }}>
            <Check size={13} />
            {saving ? t('profile.saving') : t('common.save')}
          </Button>
        </div>
      )}
    </main>
  )
}
