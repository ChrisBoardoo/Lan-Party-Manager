import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate, Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { eventsApi, mediaApi, tournamentsApi, expensesApi, settingsApi, prizesApi, floorplanApi } from '../lib/api'
import { LanEvent, MediaItem, Tournament, Expense, Prize, EventFloorplanData, Team, User } from '../types'
import { formatDate } from '../lib/formatDate'
import { eventInProgress } from '../lib/eventDates'
import { apiErrorMessage } from '../lib/apiError'
import { useToast } from '../contexts/ToastContext'
import Badge from '../components/ui/Badge'
import Button from '../components/ui/Button'
import CollapsibleCard from '../components/ui/CollapsibleCard'
import EventCountdown from '../components/ui/EventCountdown'
import ExternalLink from '../components/ui/ExternalLink'
import AttendeeRoster from '../components/AttendeeRoster'
import Lightbox from '../components/ui/Lightbox'
import CreateTournamentModal from '../components/CreateTournamentModal'
import QuickTournamentModal from '../components/QuickTournamentModal'
import SponsorStrip from '../components/SponsorStrip'
import SponsorsAdminCard from '../components/SponsorsAdminCard'
import PrizeGrid from '../components/PrizeGrid'
import GearSection from '../components/GearSection'
import GroceriesSection from '../components/GroceriesSection'
import EventMealsSection from '../components/EventMealsSection'
import EventFloorplanSection from '../components/floorplan/EventFloorplanSection'
import ChecklistSection from '../components/ChecklistSection'
import WifiCard from '../components/WifiCard'
import ServersCard from '../components/servers/ServersCard'
import ServersModal from '../components/servers/ServersModal'
import AddToCalendarModal from '../components/ui/AddToCalendarModal'
import EventTrophiesSection from '../components/trophies/EventTrophiesSection'
import SouvenirDeckSection from '../components/cards/SouvenirDeckSection'
import FlashLanModal from '../components/media/FlashLanModal'
import EventBingoSection from '../components/bingo/EventBingoSection'
import CarpoolSection from '../components/events/CarpoolSection'
import TeamMembersModal from '../components/tournaments/TeamMembersModal'
import {
  ArrowLeft, MapPin, Clock, ImagePlus, Trophy, DollarSign,
  Plus, Play, MessageCircle, Gift, Package, ShoppingCart, Sparkles, ChevronRight,
  ListChecks, Zap, Users, Box, LayoutGrid, Camera, Server, CheckCircle2, CalendarPlus,
} from 'lucide-react'

type LanTab = 'overview' | 'floorplan' | 'logistics' | 'media'

function isUpcoming(end: string) {
  return new Date(end) >= new Date(new Date().toDateString())
}

const CATEGORY_COLORS: Record<string, string> = {
  food: 'warning',
  drinks: 'accent',
  equipment: 'default',
  accommodation: 'success',
  transport: 'muted',
  games: 'danger',
  prizes: 'accent',
  general: 'muted',
}

export default function EventDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const {
    currency, treasuryEnabled, prizesEnabled, gearEnabled, groceriesEnabled,
    mealsEnabled, floorplanEnabled, recapEnabled, sponsorsEnabled,
    checklistEnabled, trophiesEnabled, cardsEnabled, kioskEnabled, bingoEnabled, carpoolEnabled,
  } = useAppConfig()
  const { t } = useTranslation()
  const { push } = useToast()
  const eventId = Number(id)
  const isAdmin = user?.role === 'admin'
  const canCreateTournament = user?.is_tournament_organizer || user?.role === 'admin' || user?.role === 'treasurer'

  const [event, setEvent] = useState<LanEvent | null>(null)
  const [media, setMedia] = useState<MediaItem[]>([])
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [inspectedTeam, setInspectedTeam] = useState<{ team: Team; subtitle: string } | null>(null)
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [prizes, setPrizes] = useState<Prize[]>([])
  const [floorplanSummary, setFloorplanSummary] = useState<EventFloorplanData | null>(null)
  const [serverCount, setServerCount] = useState(0)
  const [discordInvite, setDiscordInvite] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [viewer, setViewer] = useState<{ items: MediaItem[]; index: number } | null>(null)
  const [showTournamentModal, setShowTournamentModal] = useState(false)
  const [showQuickTournament, setShowQuickTournament] = useState(false)
  const [flashLanOpen, setFlashLanOpen] = useState(false)
  const [serversModalOpen, setServersModalOpen] = useState(false)
  const [calendarModalOpen, setCalendarModalOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadStatus, setUploadStatus] = useState<{ done: number; total: number; progress: number } | null>(null)
  const [groceriesRefreshKey, setGroceriesRefreshKey] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)

  const hasLogistics = gearEnabled || groceriesEnabled || mealsEnabled || checklistEnabled || carpoolEnabled

  const initialTab = useMemo<LanTab>(() => {
    const hash = location.hash.replace('#', '')
    if (hash === 'event-floorplan' && floorplanEnabled) return 'floorplan'
    if ((hash === 'event-logistics' || hash === 'event-meals') && hasLogistics) return 'logistics'
    if (hash === 'event-media') return 'media'
    return 'overview'
  }, [location.hash, floorplanEnabled, hasLogistics])

  const [activeTab, setActiveTab] = useState<LanTab>(initialTab)

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab, eventId])

  // Only the event itself decides "not found". The side panels are optional:
  // a feature-gated endpoint answers 404 to non-admins when its feature is off.
  const load = useCallback(() => {
    eventsApi.get(eventId)
      .then(setEvent)
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false))

    mediaApi.getAll(eventId).then(setMedia).catch(() => setMedia([]))
    tournamentsApi.getAll(eventId).then(setTournaments).catch(() => setTournaments([]))
    settingsApi.getDiscordInvite().then((d) => setDiscordInvite(d.discord_invite_url)).catch(() => {})
  }, [eventId])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!prizesEnabled) { setPrizes([]); return }
    prizesApi.getForEvent(eventId).then(setPrizes).catch(() => {})
  }, [eventId, prizesEnabled])

  useEffect(() => {
    if (!treasuryEnabled) { setExpenses([]); return }
    expensesApi.getAll(eventId).then(setExpenses).catch(() => setExpenses([]))
  }, [eventId, treasuryEnabled])

  useEffect(() => {
    if (!floorplanEnabled) { setFloorplanSummary(null); return }
    floorplanApi.forEvent(eventId).then(setFloorplanSummary).catch(() => setFloorplanSummary(null))
  }, [eventId, floorplanEnabled])

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0) return
    setUploading(true)
    let uploadedAny = false
    for (let i = 0; i < files.length; i++) {
      setUploadStatus({ done: i, total: files.length, progress: 0 })
      try {
        await mediaApi.upload(files[i], undefined, eventId, (pct) => {
          setUploadStatus({ done: i, total: files.length, progress: pct })
        })
        uploadedAny = true
      } catch (err) {
        push(apiErrorMessage(err, t), 'error')
      }
    }
    setUploading(false)
    setUploadStatus(null)
    if (fileRef.current) fileRef.current.value = ''
    if (uploadedAny) load()
  }

  const handleItemUpdated = (updated: MediaItem) => {
    const swap = (i: MediaItem) => (i.id === updated.id ? updated : i)
    setMedia((prev) => prev.map(swap))
    setViewer((v) => (v ? { ...v, items: v.items.map(swap) } : v))
  }

  const totalExpenses = expenses.reduce((sum, ex) => sum + ex.amount, 0)
  const mySeat = useMemo(
    () => (user && floorplanSummary ? floorplanSummary.seats.find((s) => s.user_id === user.id) ?? null : null),
    [floorplanSummary, user],
  )

  if (loading) {
    return (
      <main className="max-w-5xl mx-auto px-6 py-12">
        <div className="h-64 bg-muted animate-pulse" />
      </main>
    )
  }

  if (notFound || !event) {
    return (
      <main className="max-w-4xl mx-auto px-6 py-12 text-center">
        <p className="font-mono-label text-muted-foreground">{t('eventDetail.notFound')}</p>
      </main>
    )
  }

  const upcoming = isUpcoming(event.end_date)
  const isLiveNow = Boolean(eventInProgress([event]))

  const tabs: { id: LanTab; label: string; shortLabel: string; icon: JSX.Element; badge?: string }[] = [
    {
      id: 'overview',
      label: t('eventDetail.tabOverview'),
      shortLabel: t('eventDetail.tabOverviewShort'),
      icon: <LayoutGrid size={14} strokeWidth={1.75} />,
    },
    ...(floorplanEnabled
      ? [{
          id: 'floorplan' as LanTab,
          label: t('eventDetail.tabFloorplan'),
          shortLabel: t('eventDetail.tabFloorplanShort'),
          icon: <Box size={14} strokeWidth={1.75} />,
          badge: mySeat ? `#${mySeat.seat_number}` : floorplanSummary?.total_seats ? `${floorplanSummary.seats.length}/${floorplanSummary.total_seats}` : undefined,
        }]
      : []),
    ...(hasLogistics
      ? [{
          id: 'logistics' as LanTab,
          label: t('eventDetail.tabLogistics'),
          shortLabel: t('eventDetail.tabLogisticsShort'),
          icon: <Package size={14} strokeWidth={1.75} />,
        }]
      : []),
    {
      id: 'media',
      label: t('eventDetail.tabMedia'),
      shortLabel: t('eventDetail.tabMediaShort'),
      icon: <Camera size={14} strokeWidth={1.75} />,
      badge: media.length > 0 ? String(media.length) : undefined,
    },
  ]

  return (
    <main className="max-w-5xl xl:max-w-7xl 3xl:max-w-[1600px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <button
        onClick={() => navigate('/events')}
        className="flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground transition-colors mb-6"
      >
        <ArrowLeft size={12} /> {t('common.back')}
      </button>

      {/* Mission Control Hero */}
      <div className="border border-border bg-card mb-6 overflow-hidden">
        {event.cover_image_url && (
          <div className="relative w-full h-44 sm:h-60 4xl:h-80 overflow-hidden border-b border-border bg-background">
            <img src={event.cover_image_url} alt={event.title} className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-background/95 via-background/30 to-transparent" />
            <div className="absolute bottom-3 left-4 sm:left-6 right-4 sm:right-6 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant={upcoming ? 'accent' : 'muted'}>
                  {upcoming ? t('events.card.upcoming') : t('events.card.past')}
                </Badge>
                {upcoming && <EventCountdown startDate={event.start_date} />}
              </div>
              {recapEnabled && !upcoming && (
                <Link
                  to={`/events/${eventId}/recap`}
                  className="px-3 py-1.5 bg-accent text-accent-foreground font-mono-label text-[10px] inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
                >
                  <Sparkles size={11} /> {t('recap.blockTitle')}
                </Link>
              )}
            </div>
          </div>
        )}

        <div className="p-5 sm:p-6">
          {!event.cover_image_url && (
            <div className="flex items-center gap-2 flex-wrap mb-3">
              <Badge variant={upcoming ? 'accent' : 'muted'}>
                {upcoming ? t('events.card.upcoming') : t('events.card.past')}
              </Badge>
              {upcoming && <EventCountdown startDate={event.start_date} />}
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-foreground mb-3">
                {event.title}
              </h1>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="flex items-center gap-2">
                  <Clock size={12} strokeWidth={1.5} className="text-accent" />
                  <span className="font-mono-label text-foreground">
                    {formatDate(event.start_date)}
                    {event.start_date !== event.end_date && <> → {formatDate(event.end_date)}</>}
                  </span>
                </div>
                {event.location && (
                  <div className="flex items-center gap-2">
                    <MapPin size={12} strokeWidth={1.5} className="text-muted-foreground" />
                    <span className="font-mono-label text-muted-foreground">{event.location}</span>
                  </div>
                )}
                {discordInvite && (
                  <ExternalLink
                    href={discordInvite}
                    className="inline-flex items-center gap-1.5 font-mono-label text-accent hover:text-accent/80 transition-colors"
                  >
                    <MessageCircle size={12} strokeWidth={1.5} /> {t('eventDetail.joinDiscord')}
                  </ExternalLink>
                )}
              </div>
            </div>
          </div>

          {event.description && (
            <p className="text-sm text-muted-foreground leading-relaxed border-t border-border pt-3 mt-4">
              {event.description}
            </p>
          )}
        </div>

        {/* Tactical KPI Strip */}
        <div className="border-t border-border bg-background/70 px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 border font-mono-label text-[10px] inline-flex items-center gap-1.5 ${
              event.my_rsvp === 'in'
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400'
                : 'border-border bg-card text-muted-foreground'
            }`}
          >
            <CheckCircle2 size={11} />
            {event.my_rsvp === 'in' ? t('eventDetail.kpiAttending') : t('eventDetail.kpiNotAttending')}
          </span>

          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="px-2.5 py-1 border border-border bg-card hover:border-accent font-mono-label text-[10px] text-foreground inline-flex items-center gap-1.5 transition-colors"
          >
            <Users size={11} className="text-accent" />
            {event.capacity
              ? `${event.rsvp_count}/${event.capacity}`
              : event.rsvp_count}{' '}
            {t('eventDetail.kpiCrew')}
          </button>

          {floorplanEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('floorplan')}
              className={`px-2.5 py-1 border font-mono-label text-[10px] inline-flex items-center gap-1.5 transition-colors ${
                mySeat
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400 hover:border-emerald-400'
                  : 'border-accent/60 bg-accent/10 text-accent hover:bg-accent/20'
              }`}
            >
              <Box size={11} />
              {mySeat
                ? t('floorplan.mySeatLabel', { num: mySeat.seat_number })
                : t('eventDetail.kpiPickSeat')}
            </button>
          )}

          {tournaments.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="px-2.5 py-1 border border-border bg-card hover:border-accent font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 transition-colors"
            >
              <Trophy size={11} className="text-accent" />
              {tournaments.length} {t('eventDetail.kpiTournaments')}
            </button>
          )}

          {serverCount > 0 && (
            <button
              type="button"
              onClick={() => setServersModalOpen(true)}
              className="px-2.5 py-1 border border-border bg-card hover:border-accent font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 transition-colors"
            >
              <Server size={11} className="text-accent" />
              {serverCount} {t('eventDetail.kpiServers')}
            </button>
          )}

          {upcoming && (
            <button
              type="button"
              onClick={() => setCalendarModalOpen(true)}
              className="px-2.5 py-1 border border-border bg-card hover:border-accent font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 transition-colors"
              title={t('calendar.addToCalendar')}
            >
              <CalendarPlus size={11} className="text-accent" />
              {t('calendar.addShort')}
            </button>
          )}

          {media.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('media')}
              className="px-2.5 py-1 border border-border bg-card hover:border-accent font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 transition-colors"
            >
              <Camera size={11} className="text-accent" />
              {media.length} {t('eventDetail.kpiMedia')}
            </button>
          )}
          {kioskEnabled && isLiveNow && (
            <button
              type="button"
              onClick={() => setFlashLanOpen(true)}
              className="px-2.5 py-1 border border-accent/60 bg-accent/10 hover:bg-accent/20 font-mono-label text-[10px] text-accent inline-flex items-center gap-1.5 transition-colors"
            >
              <Camera size={11} />
              {t('flashLan.ctaButton')}
            </button>
          )}
        </div>
      </div>

      {/* Sticky Mission Control Switcher — all-visible compact grid on mobile (no hidden swipe), inline tabs on sm+ */}
      <nav
        aria-label={event.title}
        className={`sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-30 -mx-4 sm:-mx-6 px-3 sm:px-6 py-2 mb-6 bg-background/95 backdrop-blur border-y border-border grid ${
          tabs.length === 4 ? 'grid-cols-4' : tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
        } gap-1.5 sm:flex sm:items-center sm:gap-1.5`}
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[48px] sm:min-h-[38px] px-1.5 sm:px-3.5 py-1.5 border font-mono-label transition-colors min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 sm:whitespace-nowrap sm:shrink-0 ${
                active
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent/60'
              }`}
            >
              <span className="inline-flex items-center gap-1 sm:contents">
                {tab.icon}
                {tab.badge && (
                  <span
                    className={`sm:order-last px-1 sm:px-1.5 py-0.5 text-[9px] font-mono leading-none ${
                      active ? 'bg-background/25 text-accent-foreground' : 'bg-muted text-foreground'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </span>
              <span className="sm:hidden text-[9px] leading-tight tracking-wide truncate max-w-full">
                {tab.shortLabel}
              </span>
              <span className="hidden sm:inline text-[11px]">{tab.label}</span>
            </button>
          )
        })}
      </nav>

      {/* TAB 1 — OVERVIEW / HQ */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {(event.my_rsvp === 'in' || isAdmin) && upcoming && <WifiCard eventId={eventId} />}

          {upcoming && (
            <ServersCard
              eventId={eventId}
              defaultOpen={false}
              onCountChange={setServerCount}
            />
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            {/* Left Column: Attendees + Tournaments */}
            <div className="space-y-6">
              <CollapsibleCard
                id="event-attendees"
                storageKey={`event_${eventId}_attendees`}
                defaultOpen
                icon={<Users size={12} strokeWidth={1.6} />}
                title={t('eventDetail.attendeesTitle')}
                summary={
                  event.capacity
                    ? `${event.rsvp_count}/${event.capacity}`
                    : String(event.rsvp_count)
                }
              >
                {event.attendees.length === 0 ? (
                  <p className="font-mono-label text-muted-foreground text-xs pt-3">{t('events.card.noAttendees')}</p>
                ) : (
                  <AttendeeRoster
                    event={event}
                    isAdmin={isAdmin}
                    currentUserId={user?.id}
                    onAttendanceChanged={load}
                    defaultExpanded
                    compactLimit={11}
                    hideToggleHeader
                  />
                )}
              </CollapsibleCard>

              <CollapsibleCard
                id="event-tournaments"
                storageKey={`event_${eventId}_tournaments`}
                defaultOpen
                icon={<Trophy size={12} strokeWidth={1.5} />}
                title={t('eventDetail.tournamentsTitle')}
                summary={String(tournaments.length)}
                actions={
                  canCreateTournament ? (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                      <Button size="sm" className="w-full sm:w-auto justify-center" onClick={() => setShowQuickTournament(true)}>
                        <Zap size={12} /> {t('tournaments.quick.button')}
                      </Button>
                      <Button size="sm" variant="outline" className="w-full sm:w-auto justify-center" onClick={() => setShowTournamentModal(true)}>
                        <Plus size={12} /> {t('eventDetail.addTournament')}
                      </Button>
                    </div>
                  ) : undefined
                }
              >
                <div className="pt-3">
                  {tournaments.length === 0 ? (
                    <p className="font-mono-label text-muted-foreground text-xs">{t('eventDetail.noTournamentsYet')}</p>
                  ) : (
                    <div className="space-y-2">
                      {tournaments.map((tour) => (
                        <div key={tour.id} className="border border-border hover:border-border-hover transition-colors">
                          <Link
                            to={`/tournaments?t=${tour.id}`}
                            className="flex items-center justify-between px-4 py-3 hover:bg-muted/30 transition-colors"
                          >
                            <span className="text-sm font-semibold text-foreground">{tour.game_name}</span>
                            <Badge variant="muted">{t(`roundLabels.${tour.status}`, tour.status)}</Badge>
                          </Link>
                          {tour.teams.length > 0 && (
                            <div className="px-4 py-2 border-t border-border/60 bg-background/40 flex flex-wrap gap-1.5">
                              {tour.teams.map((tm) => (
                                <button
                                  key={tm.id}
                                  type="button"
                                  onClick={() => setInspectedTeam({ team: tm, subtitle: tour.game_name })}
                                  aria-label={t('tournaments.rosterModal.viewRoster', { team: tm.team_name })}
                                  className="inline-flex items-center gap-1.5 px-2 py-1 min-h-[28px] border border-border bg-card hover:border-accent hover:text-accent text-xs font-medium text-foreground transition-colors"
                                >
                                  {tm.color && (
                                    <span className="w-2 h-2 flex-shrink-0" style={{ backgroundColor: tm.color }} aria-hidden="true" />
                                  )}
                                  <span className="truncate max-w-[160px]">{tm.team_name}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CollapsibleCard>
            </div>

            {/* Right Column: Expenses + Prizes + Trophies + Recap */}
            <div className="space-y-6">
              {treasuryEnabled && (
                <CollapsibleCard
                  id="event-extras"
                  storageKey={`event_${eventId}_expenses`}
                  defaultOpen
                  icon={<DollarSign size={12} strokeWidth={1.5} />}
                  title={t('eventDetail.expensesTitle')}
                  summary={`${totalExpenses.toFixed(2)}${currency}`}
                >
                  <div className="pt-3">
                    {expenses.length === 0 ? (
                      <p className="font-mono-label text-muted-foreground text-xs">{t('eventDetail.noExpensesYet')}</p>
                    ) : (
                      <div className="space-y-2">
                        {expenses.map((ex) => (
                          <div key={ex.id} className="flex items-center justify-between px-2 py-2 border-b border-border last:border-0">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-sm text-foreground truncate">{ex.description}</span>
                              <Badge variant={(CATEGORY_COLORS[ex.category] as 'warning' | 'accent' | 'default' | 'success' | 'muted' | 'danger') ?? 'muted'}>
                                {t(`categories.${ex.category}`, ex.category)}
                              </Badge>
                            </div>
                            <span className="font-mono font-black text-foreground tabular-nums flex-shrink-0">
                              {ex.amount.toFixed(2)}{currency}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </CollapsibleCard>
              )}

              {prizesEnabled && (
                <CollapsibleCard
                  storageKey={`event_${eventId}_prizes`}
                  defaultOpen={prizes.length > 0}
                  icon={<Gift size={12} strokeWidth={1.5} />}
                  title={t('prizes.eventBlockTitle')}
                  summary={String(prizes.length)}
                >
                  <div className="pt-3">
                    {prizes.length === 0 ? (
                      <p className="font-mono-label text-muted-foreground text-xs">{t('prizes.emptyEvent')}</p>
                    ) : (
                      <PrizeGrid prizes={prizes} />
                    )}
                  </div>
                </CollapsibleCard>
              )}

              {trophiesEnabled && <EventTrophiesSection event={event} isAdmin={isAdmin} currentUserId={user?.id} />}

              {bingoEnabled && <EventBingoSection eventId={eventId} isAdmin={isAdmin} />}

              {recapEnabled && !upcoming && (
                <Link
                  to={`/events/${eventId}/recap`}
                  className="border border-accent bg-accent/5 p-5 flex items-center justify-between gap-4 hover:bg-accent/10 transition-colors"
                >
                  <div>
                    <p className="font-mono-label text-accent flex items-center gap-1.5 mb-1">
                      <Sparkles size={12} strokeWidth={1.5} /> {t('recap.blockTitle')}
                    </p>
                    <p className="text-sm text-muted-foreground">{t('recap.blockDesc')}</p>
                  </div>
                  <ChevronRight size={20} strokeWidth={1.5} className="text-accent shrink-0" />
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2 — VENUE 3D FLOORPLAN & SEAT BOOKING */}
      {activeTab === 'floorplan' && floorplanEnabled && (
        <CollapsibleCard
          storageKey={`event_${eventId}_floorplan`}
          defaultOpen
          icon={<Box size={12} strokeWidth={1.6} />}
          title={t('floorplan.blockTitle')}
          summary={
            floorplanSummary?.total_seats
              ? `${floorplanSummary.seats.length}/${floorplanSummary.total_seats}`
              : undefined
          }
        >
          <div className="pt-3">
            <EventFloorplanSection
              event={event}
              attendees={event.attendees}
              embedded
              onFloorplanChange={setFloorplanSummary}
            />
          </div>
        </CollapsibleCard>
      )}

      {/* TAB 3 — LOGISTICS & MEALS */}
      {activeTab === 'logistics' && hasLogistics && (
        <div id="event-logistics" className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
          <div className="space-y-6">
            {mealsEnabled && (
              <EventMealsSection
                event={event}
                attendees={event.attendees}
                onGroceriesPushed={() => setGroceriesRefreshKey((k) => k + 1)}
              />
            )}

            {gearEnabled && (
              <CollapsibleCard
                storageKey={`event_${eventId}_gear`}
                defaultOpen
                icon={<Package size={12} strokeWidth={1.5} />}
                title={t('gear.blockTitle')}
              >
                <div className="pt-3">
                  <GearSection eventId={eventId} />
                </div>
              </CollapsibleCard>
            )}
          </div>

          <div className="space-y-6">
            {groceriesEnabled && (
              <CollapsibleCard
                storageKey={`event_${eventId}_groceries`}
                defaultOpen
                icon={<ShoppingCart size={12} strokeWidth={1.5} />}
                title={t('groceries.blockTitle')}
              >
                <div className="pt-3">
                  <GroceriesSection key={groceriesRefreshKey} eventId={eventId} attendees={event.attendees} />
                </div>
              </CollapsibleCard>
            )}

            {checklistEnabled && (
              <CollapsibleCard
                storageKey={`event_${eventId}_checklist`}
                defaultOpen
                icon={<ListChecks size={12} strokeWidth={1.5} />}
                title={t('checklist.blockTitle')}
              >
                <div className="pt-3">
                  <ChecklistSection eventId={eventId} event={event} />
                </div>
              </CollapsibleCard>
            )}
            {carpoolEnabled && <CarpoolSection eventId={eventId} />}
          </div>
        </div>
      )}

      {/* TAB 4 — MEDIA & SOUVENIRS */}
      {activeTab === 'media' && (
        <div className="space-y-6">
          <CollapsibleCard
            id="event-media"
            storageKey={`event_${eventId}_media`}
            defaultOpen
            icon={<Camera size={12} strokeWidth={1.5} />}
            title={t('eventDetail.mediaTitle')}
            summary={String(media.length)}
            actions={
              <>
                <input ref={fileRef} type="file" multiple accept="image/*,video/*" className="hidden" onChange={handleUpload} />
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  <ImagePlus size={12} />{' '}
                  {uploadStatus
                    ? `${uploadStatus.done + 1}/${uploadStatus.total} · ${uploadStatus.progress}%`
                    : uploading
                      ? t('eventDetail.uploading')
                      : t('eventDetail.addMedia')}
                </Button>
              </>
            }
          >
            <div className="pt-3">
              {uploadStatus && (
                <div className="h-1 w-full bg-muted mb-4 overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-150"
                    style={{ width: `${uploadStatus.progress}%` }}
                  />
                </div>
              )}
              {media.length === 0 ? (
                <p className="font-mono-label text-muted-foreground text-xs">{t('eventDetail.noMediaYet')}</p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5">
                  {media.map((item, i) => (
                    <button
                      key={item.id}
                      onClick={() => setViewer({ items: media, index: i })}
                      className="aspect-square border border-border hover:border-accent hover:shadow-[0_0_12px_rgba(255,61,0,0.22)] bg-muted overflow-hidden relative transition-[border-color,box-shadow] duration-200"
                    >
                      {item.file_type === 'image' ? (
                        <img src={item.thumbnail_url ?? item.url} alt={item.original_name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      ) : item.thumbnail_url ? (
                        <img src={item.thumbnail_url} alt={item.original_name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Play size={14} strokeWidth={1.5} className="text-muted-foreground" />
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </CollapsibleCard>

          {isAdmin && cardsEnabled && <SouvenirDeckSection event={event} />}
        </div>
      )}

      {/* Sponsors (persistent footer strip) */}
      {isAdmin && sponsorsEnabled && (
        <div className="mt-6">
          <SponsorsAdminCard eventId={eventId} />
        </div>
      )}
      <div className="mt-6">
        <SponsorStrip eventId={eventId} />
      </div>

      {viewer && (
        <Lightbox
          items={viewer.items}
          index={viewer.index}
          onClose={() => setViewer(null)}
          onItemUpdated={handleItemUpdated}
        />
      )}
      {showTournamentModal && (
        <CreateTournamentModal
          presetEventId={eventId}
          onClose={() => setShowTournamentModal(false)}
          onCreate={load}
        />
      )}
      {showQuickTournament && (
        <QuickTournamentModal
          presetEventId={eventId}
          onClose={() => setShowQuickTournament(false)}
          onOpen={(tid) => navigate(`/tournaments?t=${tid}`)}
        />
      )}
      {flashLanOpen && (
        <FlashLanModal
          eventId={eventId}
          onClose={() => setFlashLanOpen(false)}
          onUploaded={(item) => setMedia((prev) => [item, ...prev])}
        />
      )}
      {serversModalOpen && (
        <ServersModal
          eventId={eventId}
          onClose={() => setServersModalOpen(false)}
        />
      )}
      {calendarModalOpen && (() => {
        const myAttendee = event.attendees.find((a) => a.user_id === user?.id)
        const startDate = myAttendee?.arrival_date || event.start_date
        const endDate = myAttendee?.departure_date || event.end_date
        const safeSlug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `lan-${event.id}`
        return (
          <AddToCalendarModal
            title={event.title}
            timing={{ allDay: true, startDate, endDate }}
            location={event.location}
            description={event.description}
            url={typeof window !== 'undefined' ? window.location.href : undefined}
            onDownloadIcs={() => eventsApi.downloadIcs(event.id, `${safeSlug}.ics`)}
            onClose={() => setCalendarModalOpen(false)}
          />
        )
      })()}
      {inspectedTeam && (
        <TeamMembersModal
          team={inspectedTeam.team}
          subtitle={inspectedTeam.subtitle}
          usersById={new Map<number, Pick<User, 'id' | 'username' | 'avatar_url'>>(
            event.attendees.map((a) => [a.user_id, { id: a.user_id, username: a.username, avatar_url: a.avatar_url }]),
          )}
          onClose={() => setInspectedTeam(null)}
        />
      )}
    </main>
  )
}
