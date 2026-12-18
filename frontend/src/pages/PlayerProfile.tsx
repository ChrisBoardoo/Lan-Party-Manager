import { useEffect, useState, type JSX } from 'react'
import { useParams, useNavigate, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Award, BarChart3, Cpu, Shield, CalendarDays, ArrowLeft, KeyRound, Pencil, Check, X, Trash2, Mail } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { usersApi, eventsApi, setupApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { formatDate } from '../lib/formatDate'
import { User, LanEvent, BadgeAward, Setup, UserGameStatsLine } from '../types'
import Badge from '../components/ui/Badge'
import BadgeList from '../components/BadgeList'
import CollapsibleCard from '../components/ui/CollapsibleCard'
import XpCard from '../components/xp/XpCard'
import { CollectionLink } from '../components/cards/CardsEntry'
import SetupView from '../components/SetupView'
import { ReactionBar } from '../components/MediaReactions'
import PhotoLightbox from '../components/ui/PhotoLightbox'
import Input from '../components/ui/Input'
import SponsorStrip from '../components/SponsorStrip'
import { formatWinRate } from '../components/GameStatsTab'
import TrophyCase, { TrophyCountLine } from '../components/trophies/TrophyCase'
import AchievementsShowcase from '../components/achievements/AchievementsShowcase'
import LoadError from '../components/ui/LoadError'
import { FramedAvatar, StyledName } from '../components/ui/Framed'
import DuelRecordCard from '../components/duels/DuelRecordCard'
import H2HRivalryCard from '../components/rivalries/H2HRivalryCard'
import NudgeModal from '../components/admin/NudgeModal'
import { useUserTrophies } from '../hooks/useUserTrophies'

type PlayerTab = 'showcase' | 'stats' | 'setup' | 'admin'

function isUpcoming(end: string) {
  return new Date(end) >= new Date(new Date().toDateString())
}

export default function PlayerProfile() {
  const { userId } = useParams<{ userId: string }>()
  const navigate = useNavigate()
  const { user: currentUser, isAdmin } = useAuth()
  const { recapEnabled, setupEnabled, duelsEnabled, achievementsEnabled } = useAppConfig()
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm, showSecret } = useConfirm()
  const fail = (e: unknown) => push(apiErrorMessage(e, t), 'error')
  const [player, setPlayer] = useState<User | null>(null)
  const [badges, setBadges] = useState<BadgeAward[]>([])
  const [gameStats, setGameStats] = useState<UserGameStatsLine[]>([])
  const [setup, setSetup] = useState<Setup | null>(null)
  const [reacting, setReacting] = useState(false)
  const [showAvatar, setShowAvatar] = useState(false)
  const [upcomingEvents, setUpcomingEvents] = useState<LanEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [nudgeOpen, setNudgeOpen] = useState(false)
  const [editingUsername, setEditingUsername] = useState(false)
  const [usernameDraft, setUsernameDraft] = useState('')
  const [usernameError, setUsernameError] = useState('')
  const [activeTab, setActiveTab] = useState<PlayerTab>('showcase')

  const id = Number(userId)
  const isSelf = currentUser?.id === id
  const trophyLoad = useUserTrophies(isSelf ? undefined : id)
  const trophies = trophyLoad.data ?? []

  const load = async () => {
    try {
      const [p, events] = await Promise.all([usersApi.get(id), eventsApi.getAll()])
      setPlayer(p)
      setUpcomingEvents(
        events.filter((e) => isUpcoming(e.end_date) && e.attendees.some((a) => a.user_id === id))
      )
    } catch {
      setPlayer(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { setActiveTab('showcase'); load() }, [id])

  useEffect(() => {
    if (!recapEnabled) {
      setBadges([])
      return
    }
    usersApi.badges(id).then(setBadges).catch(() => setBadges([]))
  }, [id, recapEnabled])

  useEffect(() => {
    usersApi.gameStats(id).then(setGameStats).catch(() => setGameStats([]))
  }, [id])

  useEffect(() => {
    if (!setupEnabled) {
      setSetup(null)
      return
    }
    setupApi.get(id).then(setSetup).catch(() => setSetup(null))
  }, [id, setupEnabled])

  if (isSelf) return <Navigate to="/profile" replace />

  const startEditUsername = () => {
    if (!player) return
    setUsernameDraft(player.username)
    setUsernameError('')
    setEditingUsername(true)
  }

  const saveUsername = async () => {
    if (!player) return
    const next = usernameDraft.trim()
    if (next === player.username) {
      setEditingUsername(false)
      return
    }
    if (next.length < 3) {
      setUsernameError(t('profile.usernameTooShort'))
      return
    }
    setUpdating(true)
    setUsernameError('')
    try {
      await usersApi.update(id, { username: next })
      await load()
      setEditingUsername(false)
    } catch (e: any) {
      setUsernameError(
        e.response?.status === 400 ? t('profile.usernameTaken') : t('profile.usernameChangeFailed')
      )
    } finally {
      setUpdating(false)
    }
  }

  const handleRoleChange = async (role: string) => {
    setUpdating(true)
    try {
      await usersApi.updateRole(id, role)
      await load()
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  const handleOrganizerToggle = async () => {
    if (!player) return
    setUpdating(true)
    try {
      await usersApi.update(id, { is_tournament_organizer: !player.is_tournament_organizer })
      await load()
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  const handleArchitectToggle = async () => {
    if (!player) return
    setUpdating(true)
    try {
      await usersApi.update(id, { is_architect: !player.is_architect })
      await load()
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  const handleActiveToggle = async () => {
    if (!player) return
    if (player.is_active && !(await confirm({ message: t('players.deactivateConfirm', { username: player.username }), destructive: true }))) return
    setUpdating(true)
    try {
      if (player.is_active) {
        await usersApi.deactivate(id)
      } else {
        await usersApi.reactivate(id)
      }
      await load()
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  const handleResetPassword = async () => {
    if (!player) return
    if (!(await confirm({ message: t('players.resetPasswordConfirm', { username: player.username }), destructive: true }))) return
    setUpdating(true)
    try {
      const { temp_password } = await usersApi.resetPassword(id)
      await showSecret({ title: t('players.resetPassword'), message: t('players.tempPasswordShown'), secret: temp_password })
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (!player) return
    const ok = await confirm({
      message: t('players.deleteAccountWarning', { username: player.username }),
      destructive: true,
      requireText: player.username,
    })
    if (!ok) return
    setUpdating(true)
    try {
      await usersApi.deleteAccount(id)
      navigate('/')
    } catch (e) {
      fail(e)
    } finally {
      setUpdating(false)
    }
  }

  if (loading) {
    return (
      <main className="max-w-3xl mx-auto px-6 py-12">
        <div className="h-64 bg-muted animate-pulse" />
      </main>
    )
  }

  if (!player) {
    return (
      <main className="max-w-3xl mx-auto px-6 py-12 text-center">
        <p className="font-mono-label text-muted-foreground">{t('players.notFound')}</p>
      </main>
    )
  }

  const tabs: { id: PlayerTab; label: string; icon: JSX.Element; badge?: string }[] = [
    {
      id: 'showcase',
      label: t('players.tabs.showcase'),
      icon: <Award size={14} strokeWidth={1.75} />,
      badge: trophies.length + badges.length > 0 ? String(trophies.length + badges.length) : undefined,
    },
    ...(duelsEnabled || gameStats.length > 0 || !isSelf ? [{
      id: 'stats' as PlayerTab,
      label: t('players.tabs.stats'),
      icon: <BarChart3 size={14} strokeWidth={1.75} />,
      badge: gameStats.length > 0 ? String(gameStats.length) : undefined,
    }] : []),
    ...(setup?.has_content ? [{
      id: 'setup' as PlayerTab,
      label: t('players.tabs.setup'),
      icon: <Cpu size={14} strokeWidth={1.75} />,
    }] : []),
    ...(isAdmin ? [{
      id: 'admin' as PlayerTab,
      label: t('players.tabs.admin'),
      icon: <Shield size={14} strokeWidth={1.75} />,
    }] : []),
  ]

  return (
    <main className="max-w-3xl mx-auto px-6 py-12">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground transition-colors mb-8"
      >
        <ArrowLeft size={12} /> {t('common.back')}
      </button>

      <div className="flex items-center gap-6 mb-8">
        <FramedAvatar userId={player.id} large>
          <div className="w-20 h-20 bg-muted border border-border overflow-hidden flex-shrink-0">
            {player.avatar_url ? (
              <button
                type="button"
                title={t('profile.viewAvatar')}
                aria-label={t('profile.viewAvatar')}
                onClick={() => setShowAvatar(true)}
                className="w-full h-full cursor-zoom-in"
              >
                <img src={player.avatar_url} alt={player.username} className="w-full h-full object-cover" />
              </button>
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <span className="text-3xl font-black text-muted-foreground">
                  {player.username[0].toUpperCase()}
                </span>
              </div>
            )}
          </div>
        </FramedAvatar>
        <div>
          {editingUsername ? (
            <div className="mb-2">
              <div className="flex items-center gap-1.5">
                <Input
                  value={usernameDraft}
                  onChange={(e) => setUsernameDraft(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); saveUsername() }
                    if (e.key === 'Escape') setEditingUsername(false)
                  }}
                  className="h-10 text-lg font-bold"
                />
                <button
                  type="button"
                  onClick={saveUsername}
                  disabled={updating}
                  className="p-2 text-accent hover:text-foreground transition-colors disabled:opacity-50"
                  title={t('common.save')}
                >
                  <Check size={16} strokeWidth={2} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUsername(false)}
                  disabled={updating}
                  className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                  title={t('common.cancel')}
                >
                  <X size={16} strokeWidth={2} />
                </button>
              </div>
              {usernameError && (
                <p className="font-mono-label text-red-500 text-[10px] mt-1">{usernameError}</p>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 mb-2">
              <h1 className="text-3xl font-black tracking-tight text-foreground"><StyledName userId={player.id}>{player.username}</StyledName></h1>
              {isAdmin && (
                <button
                  type="button"
                  onClick={startEditUsername}
                  className="text-muted-foreground hover:text-accent transition-colors"
                  title={t('players.editUsername')}
                >
                  <Pencil size={14} strokeWidth={1.5} />
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            {player.role === 'admin' && <Shield size={14} className="text-accent" strokeWidth={1.5} />}
            <Badge variant={player.role === 'admin' ? 'accent' : player.role === 'treasurer' ? 'warning' : 'default'}>
              {t(`nav.role.${player.role}`)}
            </Badge>
            {player.is_meal_prep_volunteer && <Badge variant="muted">🍕 {t('dashboard.chef')}</Badge>}
            {player.is_tournament_organizer && <Badge variant="muted">🏆 {t('dashboard.organizer')}</Badge>}
            {player.is_architect && <Badge variant="muted">📐 {t('dashboard.architect')}</Badge>}
            {player.clothing_size && <Badge variant="muted">{player.clothing_size}</Badge>}
            {achievementsEnabled && (player.login_streak ?? 0) >= 2 && (
              <Badge variant="accent">🔥 {player.login_streak}{t('achievements.daysLetter')}</Badge>
            )}
            {!player.is_active && <Badge variant="danger">{t('dashboard.inactiveBadge')}</Badge>}
          </div>
          {trophies.length > 0 && (
            <div className="mt-3">
              <TrophyCountLine trophies={trophies} />
            </div>
          )}
        </div>
      </div>

      {/* Sticky Sub-Menu Switcher */}
      <nav
        aria-label={player.username}
        className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-30 -mx-6 px-6 py-2 mb-6 bg-background/95 backdrop-blur border-y border-border flex items-center gap-1.5 overflow-x-auto scrollbar-thin"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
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

      {activeTab === 'showcase' && (
        <div className="space-y-6">
          <div className="space-y-4 empty:hidden">
            <XpCard userId={id} />
            <CollectionLink userId={id} />
          </div>

          {achievementsEnabled && <AchievementsShowcase userId={id} />}

          {trophyLoad.error ? (
            <LoadError message={trophyLoad.error} onRetry={trophyLoad.retry} />
          ) : trophies.length > 0 && (
            <CollapsibleCard
              storageKey={`player_${id}_trophies`}
              title={t('profile.tabs.trophiesSection')}
              summary={String(trophies.length)}
              defaultOpen
            >
              <TrophyCase trophies={trophies} />
            </CollapsibleCard>
          )}

          {badges.length > 0 && (
            <div>
              <p className="font-mono-label text-accent mb-4">{t('recap.badgesTitle')}</p>
              <BadgeList badges={badges} />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="border border-border bg-card p-6 space-y-3">
              <p className="font-mono-label text-muted-foreground">{t('profile.account')}</p>
              {player.email && (
                <div>
                  <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.email')}</p>
                  <p className="font-semibold text-foreground text-sm">{player.email}</p>
                </div>
              )}
              <div>
                <p className="font-mono-label text-muted-foreground text-[10px]">{t('profile.role')}</p>
                <p className="font-semibold text-foreground text-sm">{t(`nav.role.${player.role}`)}</p>
              </div>
            </div>

            {upcomingEvents.length > 0 && (
              <div className="border border-border bg-card p-6 space-y-3">
                <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
                  <CalendarDays size={12} strokeWidth={1.5} /> {t('profile.upcomingEvents')}
                </p>
                <div className="space-y-2">
                  {upcomingEvents.map((e) => {
                    const attendee = e.attendees.find((a) => a.user_id === id)
                    return (
                      <div key={e.id} className="border-t border-border pt-2 first:border-t-0 first:pt-0">
                        <p className="text-sm font-semibold text-foreground truncate">{e.title}</p>
                        {attendee?.arrival_date && attendee.departure_date && (
                          <p className="font-mono-label text-accent text-[10px] mt-0.5">
                            {formatDate(attendee.arrival_date)} → {formatDate(attendee.departure_date)}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'stats' && (
        <div className="space-y-6">
          {!isSelf && (
            <div className="empty:hidden">
              <H2HRivalryCard opponentId={id} opponentUsername={player.username} />
            </div>
          )}

          {duelsEnabled && (
            <div className="empty:hidden">
              <DuelRecordCard userId={id} username={player.username} />
            </div>
          )}

          {gameStats.length > 0 && (
            <div>
              <p className="font-mono-label text-accent mb-4">{t('players.gameStatsTitle')}</p>
              <div className="border border-border bg-card">
                {gameStats.map((g) => (
                  <div key={g.game_id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 border-b border-border last:border-0">
                    <span className="font-bold text-sm text-foreground">{g.name}</span>
                    <span className="font-mono-label text-muted-foreground text-xs tabular-nums">
                      {t('players.gameStatsLine', { played: g.played, wins: g.wins, losses: g.losses })}
                      {g.draws > 0 && ` ${t('players.gameStatsDraws', { draws: g.draws })}`}
                      {g.win_rate != null && ` · ${formatWinRate(g.win_rate)}`}
                      {g.titles > 0 && <span className="text-accent"> · 🏆×{g.titles}</span>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'setup' && setup?.has_content && (
        <div>
          <p className="font-mono-label text-accent mb-4">
            {t('setup.playerTitle', { username: player.username })}
          </p>
          <SetupView
            components={setup.components}
            customFields={setup.custom_fields}
            photos={setup.photos}
          />
          <div className="mt-3">
            <ReactionBar
              reactions={setup.reactions}
              busy={reacting}
              onToggle={async (emoji) => {
                setReacting(true)
                try {
                  setSetup(await setupApi.react(id, emoji))
                } catch {
                  // A failed toggle just leaves the row as it was.
                } finally {
                  setReacting(false)
                }
              }}
            />
          </div>
        </div>
      )}

      {activeTab === 'admin' && isAdmin && (
        <div className="border border-border bg-card p-6">
          <p className="font-mono-label text-accent mb-4">{t('players.adminControls')}</p>
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.changeRole')}</label>
              <select
                value={player.role}
                onChange={(e) => handleRoleChange(e.target.value)}
                disabled={updating}
                className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none disabled:opacity-50"
              >
                <option value="user">{t('nav.role.user')}</option>
                <option value="treasurer">{t('nav.role.treasurer')}</option>
                <option value="admin">{t('nav.role.admin')}</option>
              </select>
            </div>
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.organizerLabel')}</label>
              <button
                onClick={handleOrganizerToggle}
                disabled={updating}
                className={`h-10 px-4 font-mono-label text-xs border transition-colors disabled:opacity-50 ${
                  player.is_tournament_organizer
                    ? 'border-accent text-accent bg-accent/10'
                    : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
                }`}
              >
                {player.is_tournament_organizer ? t('players.revokeOrganizer') : t('players.grantOrganizer')}
              </button>
            </div>
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.architectLabel')}</label>
              <button
                onClick={handleArchitectToggle}
                disabled={updating}
                className={`h-10 px-4 font-mono-label text-xs border transition-colors disabled:opacity-50 ${
                  player.is_architect
                    ? 'border-accent text-accent bg-accent/10'
                    : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
                }`}
              >
                {player.is_architect ? t('players.revokeArchitect') : t('players.grantArchitect')}
              </button>
            </div>
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.accountStatus')}</label>
              {player.deleted_at ? (
                <p className="h-10 px-4 flex items-center font-mono-label text-xs text-red-400 border border-red-900/50 bg-red-950/20">
                  {t('players.accountDeleted')}
                </p>
              ) : (
                <button
                  onClick={handleActiveToggle}
                  disabled={updating}
                  className={`h-10 px-4 font-mono-label text-xs border transition-colors disabled:opacity-50 ${
                    !player.is_active
                      ? 'border-accent text-accent bg-accent/10'
                      : 'border-border text-muted-foreground hover:border-red-700 hover:text-red-400'
                  }`}
                >
                  {player.is_active ? t('players.deactivateAccount') : t('players.reactivateAccount')}
                </button>
              )}
            </div>
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.resetPassword')}</label>
              <button
                onClick={handleResetPassword}
                disabled={updating}
                className="h-10 px-4 font-mono-label text-xs border border-border text-muted-foreground hover:border-foreground hover:text-foreground transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                <KeyRound size={12} strokeWidth={1.5} /> {t('players.resetPassword')}
              </button>
            </div>
            {player.is_active && !player.deleted_at && (
              <div>
                <label className="font-mono-label text-muted-foreground block mb-1.5">
                  {t('nudge.actionLabel')}
                  {player.last_nudge_email_at && (
                    <span className="ml-1.5 text-[10px] text-accent">
                      ({formatDate(player.last_nudge_email_at)})
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setNudgeOpen(true)}
                  disabled={updating}
                  className="h-10 px-4 font-mono-label text-xs border border-accent/60 bg-accent/10 text-accent hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Mail size={12} strokeWidth={1.5} /> {t('nudge.openButton')}
                </button>
              </div>
            )}
            {!player.deleted_at && (
              <div>
                <label className="font-mono-label text-muted-foreground block mb-1.5">{t('players.deleteAccount')}</label>
                <button
                  onClick={handleDeleteAccount}
                  disabled={updating}
                  className="h-10 px-4 font-mono-label text-xs border border-red-900/50 text-red-400 hover:border-red-700 hover:bg-red-950/30 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Trash2 size={12} strokeWidth={1.5} /> {t('players.deleteAccount')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="mt-8">
        <SponsorStrip />
      </div>

      {showAvatar && player.avatar_url && (
        <PhotoLightbox
          photos={[{ id: player.id, url: player.avatar_url, caption: player.username }]}
          index={0}
          onClose={() => setShowAvatar(false)}
        />
      )}
      {nudgeOpen && (
        <NudgeModal
          userId={player.id}
          username={player.username}
          onClose={() => setNudgeOpen(false)}
          onSent={(sentAt) => setPlayer((prev) => (prev ? { ...prev, last_nudge_email_at: sentAt } : prev))}
        />
      )}
    </main>
  )
}
