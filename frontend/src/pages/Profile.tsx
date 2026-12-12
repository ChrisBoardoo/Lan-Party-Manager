import { useState, useRef, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { apiErrorMessage } from '../lib/apiError'
import { useRevokeObjectUrl } from '../hooks/useRevokeObjectUrl'
import { useUserTrophies } from '../hooks/useUserTrophies'
import { usersApi, eventsApi, discordApi, steamApi } from '../lib/api'
import { isEmbeddedInDesktop, requestDiscordAuth, requestSteamAuth } from '../lib/desktopBridge'
import { formatDate } from '../lib/formatDate'
import { isUpcoming } from '../lib/eventDates'
import Button from '../components/ui/Button'
import Badge from '../components/ui/Badge'
import Input from '../components/ui/Input'
import BadgeList from '../components/BadgeList'
import XpCard from '../components/xp/XpCard'
import AvatarFrameShop from '../components/cosmetics/AvatarFrameShop'
import { CollectionLink } from '../components/cards/CardsEntry'
import MySetupCard from '../components/MySetupCard'
import GamesLibraryCard from '../components/GamesLibraryCard'
import RiotIdCard from '../components/RiotIdCard'
import GameAccountsCard from '../components/GameAccountsCard'
import PushNotificationsCard from '../components/PushNotificationsCard'
import TrophyCase, { TrophyCountLine, TrophyEncouragement } from '../components/trophies/TrophyCase'
import LoadError from '../components/ui/LoadError'
import { CLOTHING_SIZES, LanEvent, BadgeAward } from '../types'
import { Camera, Check, Shield, CalendarDays, ChevronRight, RotateCw, KeyRound, Phone, Pencil, X, Link2, Unlink } from 'lucide-react'

// The organizer role isn't here: an admin grants it from the member's player
// page (PlayerProfile.tsx) — self-service let a member run a fake tournament
// during a LAN and pay himself the XP (D-2 of the 2026-10-20 review).
interface ProfileForm {
  clothing_size: string
  phone: string
  is_meal_prep_volunteer: boolean
}

interface PasswordChangeForm {
  current_password: string
  new_password: string
  confirm_new_password: string
}

export default function Profile() {
  const { user, refreshUser, isAdmin, adoptToken } = useAuth()
  const { recapEnabled, setupEnabled, merchSizeEnabled, gamesEnabled, lolStatsEnabled, trophiesEnabled, avatarFramesEnabled } = useAppConfig()
  const { t } = useTranslation()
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
      // Same "upcoming" as the Hub and the Events page: a LAN stays listed
      // through its last day, then drops off.
      setUpcomingEvents(events.filter((e) => e.my_rsvp === 'in' && isUpcoming(e.end_date)))
    })
  }, [])

  // Own effect, own catch — the badges endpoint is recap-gated, and a 404 while
  // the feature is off is a normal response, not a page failure.
  useEffect(() => {
    if (!user || !recapEnabled) {
      setBadges([])
      return
    }
    usersApi.badges(user.id).then(setBadges).catch(() => setBadges([]))
  }, [user, recapEnabled])

  // ── Discord linking ──
  const [searchParams, setSearchParams] = useSearchParams()
  const [discordEnabled, setDiscordEnabled] = useState(false)
  const [discordBusy, setDiscordBusy] = useState(false)
  const [discordNotice, setDiscordNotice] = useState('')
  // See DiscordButton.tsx's `busyRef` — React state alone can't stop a
  // second invocation from a duplicate WebView2 click event landing in the
  // same tick, since `disabled` only takes effect on the next render.
  const discordBusyRef = useRef(false)
  // Linking takes the account password first (a stolen session alone must not
  // be enough to add a new way into the account).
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
    searchParams.delete('discord')
    setSearchParams(searchParams, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const linkDiscord = async () => {
    if (discordBusyRef.current) return
    discordBusyRef.current = true
    setDiscordBusy(true)
    setDiscordPwError('')
    // A notice left from an earlier attempt (or a failed unlink) would read
    // as this attempt's outcome.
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
        // The desktop app forwards its "invite code" argument as `code`,
        // which is exactly where /auth/discord/link reads the ticket.
        requestDiscordAuth('link', ticket)
      } else {
        window.location.href = await discordApi.link(ticket)
      }
    } finally {
      // See DiscordButton.tsx's `go()` — the desktop app's case keeps this
      // component mounted (it hands off to the system browser), unlike a
      // plain top-level redirect.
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

  // ── Steam linking (link-only — no login/registration via Steam, see md/2.features/Steam_Link.md) ──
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
    searchParams.delete('steam')
    setSearchParams(searchParams, { replace: true })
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

  const { register, handleSubmit, watch, setValue } = useForm<ProfileForm>({
    defaultValues: {
      clothing_size: user?.clothing_size ?? '',
      phone: user?.phone ?? '',
      is_meal_prep_volunteer: user?.is_meal_prep_volunteer ?? false,
    },
  })

  const clothingSize = watch('clothing_size')
  const isMealPrep = watch('is_meal_prep_volunteer')

  const onSubmit = async (data: ProfileForm) => {
    if (!user) return
    setSaving(true)
    try {
      await usersApi.update(user.id, data)
      await refreshUser()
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
      // Without this the optimistic preview stays on screen for an image that
      // was never saved, and you'd find the old avatar back days later. Upload
      // used to be effectively unfailable; the 12 MB cap and the narrowed format
      // list are what make this reachable.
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

  return (
    <main className="max-w-4xl lg:max-w-6xl 3xl:max-w-[1600px] 4xl:max-w-[2240px] 5xl:max-w-[2880px] mx-auto px-6 py-12">
      {/* Header */}
      <div className="mb-12">
        <div className="font-mono-label text-accent mb-3">{t('profile.tagline')}</div>
        <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none mb-2">
          {t('profile.heroLine1')}
          <br />
          <span className="text-accent">{t('profile.heroLine2')}</span>
        </h1>
        {user?.profile_complete ? (
          <Badge variant="success">{t('profile.profileComplete')}</Badge>
        ) : (
          <Badge variant="warning">{t('profile.profileIncomplete')}</Badge>
        )}
        {trophies.length > 0 && (
          <div className="mt-3">
            <TrophyCountLine trophies={trophies} />
          </div>
        )}
      </div>

      {/* In the order the crew asked for: upcoming events and avatar first
          (identity), then contact/account/social, then the heavier My Setup
          block, then the rest. One column on a phone; from lg the small cards
          flow into columns (read top to bottom, same order), and My Setup /
          Games — wide content with their own grids — stay full width, side by
          side from 4xl. Phone/clothing size/roles
          are all on the same ProfileForm (react-hook-form tracks values via
          `register`, not by which DOM element wraps the input) but there's
          no single <form> tag around them any more — Change Password sits
          between them in this order with its own <form>, and forms can't
          nest, so Save Profile below triggers handleSubmit(onSubmit)
          directly on click instead. */}
      <div className="space-y-6">
        <div className="lg:columns-2 3xl:columns-3 4xl:columns-4 5xl:columns-5 gap-6 [&>*]:mb-6 [&>*]:break-inside-avoid [&>*:last-child]:mb-0">
        {/* 00 — XP (renders nothing while the feature is off) */}
        {user && <XpCard userId={user.id} isSelf />}
        {user && <CollectionLink userId={user.id} isSelf />}

        {/* 00b — Trophy showcase, after the XP (the XP moves every month, the
            trophies at each LAN); a line of encouragement while it's empty. */}
        {trophiesEnabled && trophyLoad.error && <LoadError message={trophyLoad.error} onRetry={trophyLoad.retry} />}
        {trophiesEnabled && trophyLoad.data && (
          <div className="border border-border bg-card p-6">
            {trophies.length > 0 ? <TrophyCase trophies={trophies} columns={1} /> : <TrophyEncouragement />}
          </div>
        )}

        {/* 01 — Upcoming events */}
        {upcomingEvents.length > 0 && (
          <div className="border border-border bg-card p-6 space-y-3">
            <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
              <CalendarDays size={12} strokeWidth={1.5} /> {t('profile.upcomingEvents')}
            </p>
            <div className="space-y-2">
              {/* Each row opens its LAN: the profile is where a member checks
                  their dates, the event page is where they act on them. */}
              {upcomingEvents.map((e) => (
                <Link
                  key={e.id}
                  to={`/events/${e.id}`}
                  className="group flex items-center justify-between gap-3 border-t border-border pt-2 first:border-t-0 first:pt-0"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate transition-colors group-hover:text-accent">{e.title}</p>
                    {e.my_arrival_date && e.my_departure_date && (
                      <p className="font-mono-label text-accent text-[10px] mt-0.5">
                        {formatDate(e.my_arrival_date)} → {formatDate(e.my_departure_date)}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={14} strokeWidth={1.5} className="flex-shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-accent" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* 02 — Avatar */}
        <div className="border border-border bg-card p-6">
          <p className="font-mono-label text-muted-foreground mb-4">{t('profile.avatar')}</p>

          {/* Avatar preview */}
          <div className="w-full max-w-xs aspect-square bg-muted border border-border mb-4 overflow-hidden relative">
            {(avatarPreview ?? user?.avatar_url) ? (
              <img
                src={avatarPreview ?? user?.avatar_url ?? ''}
                alt={user?.username}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <span className="text-6xl font-black text-muted-foreground">
                  {user?.username?.[0]?.toUpperCase()}
                </span>
              </div>
            )}
            {avatarLoading && (
              <div className="absolute inset-0 bg-background/80 flex items-center justify-center">
                <span className="font-mono-label text-muted-foreground animate-pulse">
                  {t('profile.uploading')}
                </span>
              </div>
            )}
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={handleAvatarChange}
          />
          <div className="flex gap-2 max-w-xs">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 min-w-0"
              onClick={() => fileRef.current?.click()}
              disabled={avatarLoading}
            >
              <Camera size={14} strokeWidth={1.5} className="flex-shrink-0" />
              <span className="truncate">
                {avatarLoading ? t('profile.uploading') : t('profile.changePhoto')}
              </span>
            </Button>
            {user?.avatar_url && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleAvatarRotate}
                disabled={avatarLoading}
                title={t('profile.rotatePhoto')}
              >
                <RotateCw size={14} strokeWidth={1.5} />
              </Button>
            )}
          </div>
          {avatarError && (
            <p className="font-mono-label text-red-400 text-[10px] mt-2">{avatarError}</p>
          )}
        </div>

        {/* 02b — Avatar frames bought with spendable XP (backend cosmetics.py) */}
        {avatarFramesEnabled && user && (
          <AvatarFrameShop username={user.username} avatarUrl={user.avatar_url ?? null} />
        )}

        {/* 03 — T-Shirt size (opt-out feature — merch_size_enabled) */}
        {merchSizeEnabled && (
          <div className="border border-border bg-card p-6">
            <div className="border-b border-border pb-3 mb-4">
              <p className="font-mono-label text-accent">{t('profile.merchSizeStep')}</p>
              <p className="text-xs text-muted-foreground mt-1">{t('profile.merchSizeDesc')}</p>
            </div>
            <div className="grid grid-cols-7 gap-1 max-w-xl">
              {CLOTHING_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setValue('clothing_size', size)}
                  className={`py-3 text-sm font-bold font-mono transition-all duration-150 border ${
                    clothingSize === size
                      ? 'bg-accent text-accent-foreground border-accent'
                      : 'bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
            <input type="hidden" {...register('clothing_size', { required: true })} />
            {!clothingSize && (
              <p className="font-mono-label text-accent mt-2 text-[10px]">{t('profile.selectASize')}</p>
            )}
          </div>
        )}

        {/* 04 — Contributions / roles */}
        <div className="border border-border bg-card p-6">
          <div className="border-b border-border pb-3 mb-4">
            <p className="font-mono-label text-accent">{t('profile.contributionsStep')}</p>
            <p className="text-xs text-muted-foreground mt-1">{t('profile.contributionsDesc')}</p>
          </div>
          <div className="space-y-3">
            {[
              {
                key: 'is_meal_prep_volunteer' as const,
                active: isMealPrep,
                label: t('profile.mealPrepLabel'),
                desc: t('profile.mealPrepDesc'),
              },
            ].map(({ key, active, label, desc }) => (
              <button
                key={key}
                type="button"
                onClick={() => setValue(key, !active)}
                className={`w-full flex items-center justify-between p-4 border text-left transition-all duration-150 ${
                  active
                    ? 'border-accent bg-accent/5'
                    : 'border-border hover:border-border-hover'
                }`}
              >
                <div>
                  <p className={`font-mono-label ${active ? 'text-accent' : 'text-foreground'}`}>
                    {label}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                </div>
                <div
                  className={`w-5 h-5 border flex items-center justify-center flex-shrink-0 transition-colors ${
                    active ? 'border-accent bg-accent' : 'border-border'
                  }`}
                >
                  {active && <Check size={12} strokeWidth={3} className="text-accent-foreground" />}
                </div>
                <input type="hidden" {...register(key)} />
              </button>
            ))}
          </div>
        </div>

        {/* 05 — Phone */}
        <div className="border border-border bg-card p-6">
          <div className="border-b border-border pb-3 mb-4">
            <p className="font-mono-label text-accent flex items-center gap-1.5">
              <Phone size={12} strokeWidth={1.5} /> {t('profile.phoneLabel')}
            </p>
            <p className="text-xs text-muted-foreground mt-1">{t('profile.phoneHint')}</p>
          </div>
          <Input
            type="tel"
            autoComplete="tel"
            placeholder="+33 6 12 34 56 78"
            className="max-w-sm"
            {...register('phone')}
          />
        </div>

        {/* 06 — Account info */}
        <div className="border border-border bg-card p-6 space-y-3">
          <p className="font-mono-label text-muted-foreground">{t('profile.account')}</p>
          <div>
            <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.username')}</p>
            {editingUsername ? (
              <div className="mt-1">
                <div className="flex items-center gap-1.5">
                  <Input
                    value={usernameDraft}
                    onChange={(e) => setUsernameDraft(e.target.value)}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); saveUsername() }
                      if (e.key === 'Escape') setEditingUsername(false)
                    }}
                    className="h-9 max-w-xs"
                  />
                  <button
                    type="button"
                    onClick={saveUsername}
                    disabled={usernameSaving}
                    className="p-2 text-accent hover:text-foreground transition-colors disabled:opacity-50"
                    title={t('common.save')}
                  >
                    <Check size={14} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingUsername(false)}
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
                <p className="font-semibold text-foreground">{user?.username}</p>
                <button
                  type="button"
                  onClick={startEditUsername}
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
            <p className="font-semibold text-foreground text-sm">{user?.email}</p>
          </div>
          <div>
            <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.role')}</p>
            <div className="flex items-center gap-2 mt-1">
              {user?.role === 'admin' && <Shield size={14} className="text-accent" strokeWidth={1.5} />}
              <Badge variant={user?.role === 'admin' ? 'accent' : user?.role === 'treasurer' ? 'warning' : 'default'}>
                {t(`nav.role.${user?.role}`)}
              </Badge>
            </div>
          </div>
        </div>

        {/* 06b — Push notifications on this device (also explains why not,
            when the admin hasn't switched them on or this browser can't) */}
        <PushNotificationsCard />

        {/* 07 — Discord link */}
        {discordEnabled && (
          <div className="border border-border bg-card p-6 space-y-3">
            <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
              <Link2 size={12} strokeWidth={1.5} /> {t('profile.discordTitle')}
            </p>

            {discordNotice === 'linked' && (
              <p className="font-mono-label text-green-400 text-[10px]">{t('profile.discordLinked')}</p>
            )}
            {discordNotice === 'already_linked' && (
              <p className="font-mono-label text-red-400 text-[10px]">{t('profile.discordAlreadyLinked')}</p>
            )}
            {(discordNotice === 'error' || discordNotice === 'unlink_failed') && (
              <p className="font-mono-label text-red-400 text-[10px]">{t('discord.signInFailed')}</p>
            )}

            {user?.discord_username ? (
              <>
                <p className="text-sm text-foreground">
                  {t('profile.discordLinkedAs')}{' '}
                  <span className="font-semibold">{user.discord_username}</span>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="max-w-xs"
                  onClick={unlinkDiscord}
                  disabled={discordBusy || user.has_password === false}
                >
                  <Unlink size={14} strokeWidth={1.5} /> {t('profile.discordUnlink')}
                </Button>
                {user.has_password === false && (
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    {t('profile.discordUnlinkBlocked')}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{t('profile.discordLinkHint')}</p>
                <div className="max-w-xs">
                  <Input
                    label={t('profile.discordLinkPasswordLabel')}
                    type="password"
                    autoComplete="current-password"
                    value={discordPw}
                    onChange={(e) => setDiscordPw(e.target.value)}
                    error={discordPwError || undefined}
                  />
                </div>
                <button
                  type="button"
                  onClick={linkDiscord}
                  disabled={discordBusy || !discordPw}
                  className="w-full max-w-xs h-10 flex items-center justify-center gap-2 bg-[#5865F2] text-white font-mono-label hover:bg-[#4752c4] transition-colors disabled:opacity-50"
                >
                  {discordBusy ? t('discord.redirecting') : t('profile.discordLink')}
                </button>
              </>
            )}
          </div>
        )}

        {/* 07b — Steam link */}
        {steamEnabled && (
          <div className="border border-border bg-card p-6 space-y-3">
            <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
              <Link2 size={12} strokeWidth={1.5} /> {t('profile.steamTitle')}
            </p>

            {steamNotice === 'linked' && (
              <p className="font-mono-label text-green-400 text-[10px]">{t('profile.steamLinked')}</p>
            )}
            {steamNotice === 'already_linked' && (
              <p className="font-mono-label text-red-400 text-[10px]">{t('profile.steamAlreadyLinked')}</p>
            )}
            {(steamNotice === 'error' || steamNotice === 'unlink_failed') && (
              <p className="font-mono-label text-red-400 text-[10px]">{t('profile.steamSignInFailed')}</p>
            )}

            {user?.steam_username ? (
              <>
                <p className="text-sm text-foreground">
                  {t('profile.steamLinkedAs')}{' '}
                  <span className="font-semibold">{user.steam_username}</span>
                </p>
                <Button variant="outline" size="sm" className="max-w-xs" onClick={unlinkSteam} disabled={steamBusy}>
                  <Unlink size={14} strokeWidth={1.5} /> {t('profile.steamUnlink')}
                </Button>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{t('profile.steamLinkHint')}</p>
                <button
                  type="button"
                  onClick={linkSteam}
                  disabled={steamBusy}
                  className="w-full max-w-xs h-10 flex items-center justify-center gap-2 bg-[#171a21] text-white font-mono-label hover:bg-[#2a3f5a] transition-colors disabled:opacity-50"
                >
                  {steamBusy ? t('discord.redirecting') : t('profile.steamLink')}
                </button>
              </>
            )}
          </div>
        )}

        {/* 07c — Riot ID (typed, not OAuth) — what LoL LAN stats match players by */}
        {(gamesEnabled || lolStatsEnabled) && <RiotIdCard />}

        {/* 07d — Game accounts of the tracked games that need one (Games ›
            Game tracking); renders nothing while there's no such game */}
        <GameAccountsCard />
        </div>

        {/* 08 — My Setup, 09 — Games (library / wishlist) */}
        {(setupEnabled || gamesEnabled) && (
          <div
            className={`space-y-6 4xl:space-y-0 4xl:grid 4xl:gap-6 4xl:items-start 4xl:[&>*]:mt-0 ${
              setupEnabled && gamesEnabled ? '4xl:grid-cols-2' : ''
            }`}
          >
            {setupEnabled && <MySetupCard />}
            {gamesEnabled && <GamesLibraryCard />}
          </div>
        )}

        {/* 10 — Change password, 11 — Badges */}
        <div className="space-y-6 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start">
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

        {/* 11 — Badges */}
        {badges.length > 0 && (
          <div className="space-y-3">
            <p className="font-mono-label text-accent">{t('recap.badgesTitle')}</p>
            <BadgeList badges={badges} />
          </div>
        )}
        </div>

        {/* 12 — Save */}
        <div className="flex items-center gap-4">
          <Button type="button" onClick={handleSubmit(onSubmit)} disabled={saving} size="lg">
            {saving ? t('profile.saving') : saved ? (
              <><Check size={14} /> {t('profile.saved')}</>
            ) : (
              t('profile.saveProfile')
            )}
          </Button>
          {saved && (
            <span className="font-mono-label text-green-400">
              {t('profile.profileUpdated')}
            </span>
          )}
        </div>
      </div>
    </main>
  )
}
