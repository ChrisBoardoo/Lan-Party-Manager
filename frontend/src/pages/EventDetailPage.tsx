import { useEffect, useRef, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { eventsApi, mediaApi, tournamentsApi, expensesApi, settingsApi, prizesApi } from '../lib/api'
import { LanEvent, MediaItem, Tournament, Expense, Prize } from '../types'
import { formatDate } from '../lib/formatDate'
import { apiErrorMessage } from '../lib/apiError'
import { useToast } from '../contexts/ToastContext'
import Badge from '../components/ui/Badge'
import Button from '../components/ui/Button'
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
import ChecklistSection from '../components/ChecklistSection'
import WifiCard from '../components/WifiCard'
import ServersCard from '../components/servers/ServersCard'
import EventTrophiesSection from '../components/trophies/EventTrophiesSection'
import SouvenirDeckSection from '../components/cards/SouvenirDeckSection'
import {
  ArrowLeft, CalendarDays, MapPin, Clock, ImagePlus, Trophy, DollarSign,
  Plus, Play, MessageCircle, Gift, Package, ShoppingCart, Sparkles, ChevronRight, ListChecks, Zap,
} from 'lucide-react'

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
  const { user } = useAuth()
  const { currency, treasuryEnabled, prizesEnabled, gearEnabled, groceriesEnabled, recapEnabled, sponsorsEnabled, checklistEnabled, trophiesEnabled, cardsEnabled } = useAppConfig()
  const { t } = useTranslation()
  const { push } = useToast()
  const eventId = Number(id)
  const isAdmin = user?.role === 'admin'
  const canCreateTournament = user?.is_tournament_organizer || user?.role === 'admin' || user?.role === 'treasurer'

  const [event, setEvent] = useState<LanEvent | null>(null)
  const [media, setMedia] = useState<MediaItem[]>([])
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [prizes, setPrizes] = useState<Prize[]>([])
  const [discordInvite, setDiscordInvite] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [viewer, setViewer] = useState<{ items: MediaItem[]; index: number } | null>(null)
  const [showTournamentModal, setShowTournamentModal] = useState(false)
  const [showQuickTournament, setShowQuickTournament] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadStatus, setUploadStatus] = useState<{ done: number; total: number; progress: number } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Only the event itself decides "not found". The side panels are optional:
  // a feature-gated endpoint answers 404 to non-admins when its feature is off
  // (require_feature), so folding them into one Promise.all would let a hidden
  // Treasury report the whole event as missing.
  const load = () => {
    eventsApi.get(eventId)
      .then(setEvent)
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false))

    mediaApi.getAll(eventId).then(setMedia).catch(() => setMedia([]))
    tournamentsApi.getAll(eventId).then(setTournaments).catch(() => setTournaments([]))
    settingsApi.getDiscordInvite().then((d) => setDiscordInvite(d.discord_invite_url)).catch(() => {})
  }

  useEffect(() => { load() }, [eventId])

  useEffect(() => {
    if (!prizesEnabled) { setPrizes([]); return }
    prizesApi.getForEvent(eventId).then(setPrizes).catch(() => {})
  }, [eventId, prizesEnabled])

  useEffect(() => {
    if (!treasuryEnabled) { setExpenses([]); return }
    expensesApi.getAll(eventId).then(setExpenses).catch(() => setExpenses([]))
  }, [eventId, treasuryEnabled])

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

  // Keeps the gallery grid and the open lightbox in step after a reaction or
  // caption edit — same shape as Media.tsx.
  const handleItemUpdated = (updated: MediaItem) => {
    const swap = (i: MediaItem) => (i.id === updated.id ? updated : i)
    setMedia((prev) => prev.map(swap))
    setViewer((v) => (v ? { ...v, items: v.items.map(swap) } : v))
  }

  const totalExpenses = expenses.reduce((sum, ex) => sum + ex.amount, 0)

  if (loading) {
    return (
      <main className="max-w-4xl mx-auto px-6 py-12">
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
  // Wide screens: from xl the page splits in two columns, the LAN itself on the
  // left and the logistics (gear, groceries, checklist) on the right, instead of
  // ~10 sections stacked in an 848px column (26% of a 3440px screen). Without
  // any logistics section there's nothing for a right column, so it stays narrow.
  const hasLogistics = gearEnabled || groceriesEnabled || checklistEnabled

  return (
    <main className="max-w-4xl xl:max-w-7xl 3xl:max-w-[1600px] 4xl:max-w-[2240px] 5xl:max-w-[2880px] mx-auto px-6 py-12">
      <button
        onClick={() => navigate('/events')}
        className="flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground transition-colors mb-8"
      >
        <ArrowLeft size={12} /> {t('common.back')}
      </button>

      {/* Recap */}
      <div className="border border-border bg-card mb-6">
        {event.cover_image_url && (
          <div className="w-full h-48 sm:h-64 4xl:h-96 overflow-hidden border-b border-border">
            <img src={event.cover_image_url} alt={event.title} className="w-full h-full object-cover" />
          </div>
        )}
        <div className="p-6">
          <div className="flex items-center gap-2 flex-wrap mb-3">
            <Badge variant={upcoming ? 'accent' : 'muted'}>
              {upcoming ? t('events.card.upcoming') : t('events.card.past')}
            </Badge>
            {upcoming && <EventCountdown startDate={event.start_date} />}
          </div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-foreground mb-4">{event.title}</h1>
          <div className="flex flex-wrap items-center gap-4 mb-3">
            <div className="flex items-center gap-2">
              <Clock size={12} strokeWidth={1.5} className="text-muted-foreground" />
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
          </div>
          {event.description && (
            <p className="text-sm text-muted-foreground leading-relaxed border-t border-border pt-3 mt-3">
              {event.description}
            </p>
          )}
          {discordInvite && (
            <ExternalLink
              href={discordInvite}
              className="inline-flex items-center gap-2 font-mono-label text-accent hover:text-accent/80 transition-colors mt-4"
            >
              <MessageCircle size={12} strokeWidth={1.5} /> {t('eventDetail.joinDiscord')}
            </ExternalLink>
          )}
        </div>
      </div>

      {/* Mobile/tablet sticky section jump-bar: avoids scrolling past 10 cards
          to reach Groceries, Gear or the personal packing Checklist on a phone. */}
      <nav
        aria-label={event.title}
        className="xl:hidden sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-30 -mx-6 px-6 py-2 mb-6 bg-background/95 backdrop-blur border-y border-border flex items-center gap-2 overflow-x-auto scrollbar-thin"
      >
        <a
          href="#event-attendees"
          className="font-mono-label text-[10px] px-3 py-2 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent whitespace-nowrap shrink-0 transition-colors"
        >
          {t('eventDetail.jumpOverview')}
        </a>
        {hasLogistics && (
          <a
            href="#event-logistics"
            className="font-mono-label text-[10px] px-3 py-2 border border-accent/60 bg-accent/10 text-accent whitespace-nowrap shrink-0 transition-colors"
          >
            {t('eventDetail.jumpLogistics')}
          </a>
        )}
        <a
          href="#event-media"
          className="font-mono-label text-[10px] px-3 py-2 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent whitespace-nowrap shrink-0 transition-colors"
        >
          {t('eventDetail.jumpMedia')}
        </a>
        <a
          href="#event-tournaments"
          className="font-mono-label text-[10px] px-3 py-2 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent whitespace-nowrap shrink-0 transition-colors"
        >
          {t('eventDetail.jumpTournaments')}
        </a>
        {(treasuryEnabled || prizesEnabled || trophiesEnabled) && (
          <a
            href="#event-extras"
            className="font-mono-label text-[10px] px-3 py-2 border border-border bg-card text-muted-foreground hover:text-foreground hover:border-accent whitespace-nowrap shrink-0 transition-colors"
          >
            {t('eventDetail.jumpExtras')}
          </a>
        )}
      </nav>

      {/* Guest WiFi — only for the current event's attendees (and admins) */}
      {(event.my_rsvp === 'in' || isAdmin) && upcoming && <WifiCard eventId={eventId} />}

      {/* The crew's game servers — every signed-in member, while the LAN is to come or under way */}
      {upcoming && <ServersCard eventId={eventId} />}

      {/* Phone: one column, in this order. With logistics: the event on the
          left, logistics on the right from xl; from 4xl the event side flows
          into two columns (read top to bottom), and from 5xl the logistics get
          a grid of two — a grid, not columns, so a list growing while someone
          types in it never jumps to the other column. Without logistics the
          event sections flow into 2, 3 then 4 columns. In columns, every
          section's own top margin is replaced by a bottom one. */}
      <div className={hasLogistics ? 'xl:grid xl:grid-cols-2 4xl:grid-cols-3 5xl:grid-cols-4 xl:gap-6 xl:items-start' : ''}>
        <div
          className={
            hasLogistics
              ? '4xl:col-span-2 4xl:columns-2 4xl:gap-6 4xl:[&>*]:mt-0 4xl:[&>*]:mb-6 4xl:[&>*]:break-inside-avoid'
              : 'xl:columns-2 4xl:columns-3 5xl:columns-4 xl:gap-6 xl:[&>*]:mt-0 xl:[&>*]:mb-6 xl:[&>*]:break-inside-avoid'
          }
        >
          {/* Attendees */}
          <div id="event-attendees" className="border border-border bg-card p-6 mb-6 scroll-mt-28">
            <p className="font-mono-label text-accent mb-1">{t('eventDetail.attendeesTitle')}</p>
            <AttendeeRoster
              event={event}
              isAdmin={isAdmin}
              currentUserId={user?.id}
              onAttendanceChanged={load}
              defaultExpanded
            />
          </div>

          {/* Media */}
          <div id="event-media" className="border border-border bg-card p-6 mb-6 scroll-mt-28">
            <div className="flex items-center justify-between mb-4">
              <p className="font-mono-label text-accent">{t('eventDetail.mediaTitle')}</p>
              <input ref={fileRef} type="file" multiple accept="image/*,video/*" className="hidden" onChange={handleUpload} />
              <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={uploading}>
                <ImagePlus size={12} />{' '}
                {uploadStatus
                  ? `${uploadStatus.done + 1}/${uploadStatus.total} · ${uploadStatus.progress}%`
                  : uploading
                    ? t('eventDetail.uploading')
                    : t('eventDetail.addMedia')}
              </Button>
            </div>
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
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
                {media.map((item, i) => (
                  <button
                    key={item.id}
                    onClick={() => setViewer({ items: media, index: i })}
                    className="aspect-square border border-border bg-muted overflow-hidden group relative"
                  >
                    {item.file_type === 'image' ? (
                      <img src={item.thumbnail_url ?? item.url} alt={item.original_name} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                    ) : item.thumbnail_url ? (
                      <img src={item.thumbnail_url} alt={item.original_name} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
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

          {/* Tournaments */}
          <div id="event-tournaments" className="border border-border bg-card p-6 mb-6 scroll-mt-28">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <p className="font-mono-label text-accent flex items-center gap-1.5">
                <Trophy size={12} strokeWidth={1.5} /> {t('eventDetail.tournamentsTitle')}
              </p>
              {canCreateTournament && (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button size="sm" onClick={() => setShowQuickTournament(true)}>
                    <Zap size={12} /> {t('tournaments.quick.button')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setShowTournamentModal(true)}>
                    <Plus size={12} /> {t('eventDetail.addTournament')}
                  </Button>
                </div>
              )}
            </div>
            {tournaments.length === 0 ? (
              <p className="font-mono-label text-muted-foreground text-xs">{t('eventDetail.noTournamentsYet')}</p>
            ) : (
              <div className="space-y-2">
                {tournaments.map((tour) => (
                  <Link
                    key={tour.id}
                    to={`/tournaments?t=${tour.id}`}
                    className="flex items-center justify-between px-4 py-3 border border-border hover:border-accent transition-colors"
                  >
                    <span className="text-sm font-semibold text-foreground">{tour.game_name}</span>
                    <Badge variant="muted">{t(`roundLabels.${tour.status}`, tour.status)}</Badge>
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Expenses */}
          <div id="event-extras" className="scroll-mt-28" />
          {treasuryEnabled && (
          <div className="border border-border bg-card p-6">
            <div className="flex items-center justify-between mb-4">
              <p className="font-mono-label text-accent flex items-center gap-1.5">
                <DollarSign size={12} strokeWidth={1.5} /> {t('eventDetail.expensesTitle')}
              </p>
              <span className="font-mono font-black text-foreground tabular-nums">{totalExpenses.toFixed(2)}{currency}</span>
            </div>
            {expenses.length === 0 ? (
              <p className="font-mono-label text-muted-foreground text-xs">{t('eventDetail.noExpensesYet')}</p>
            ) : (
              <div className="space-y-2">
                {expenses.map((ex) => (
                  <div key={ex.id} className="flex items-center justify-between px-4 py-2 border-b border-border last:border-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-sm text-foreground truncate">{ex.description}</span>
                      <Badge variant={(CATEGORY_COLORS[ex.category] as any) ?? 'muted'}>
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
          )}

          {/* Prizes (read-only display; managed on the Prizes page) */}
          {prizesEnabled && (
            <div className="border border-border bg-card p-6 mt-6">
              <p className="font-mono-label text-accent flex items-center gap-1.5 mb-4">
                <Gift size={12} strokeWidth={1.5} /> {t('prizes.eventBlockTitle')}
              </p>
              {prizes.length === 0 ? (
                <p className="font-mono-label text-muted-foreground text-xs">{t('prizes.emptyEvent')}</p>
              ) : (
                <PrizeGrid prizes={prizes} />
              )}
            </div>
          )}

          {/* Trophies — put in play, voted, revealed (the kiosk plays the ceremony) */}
          {trophiesEnabled && <EventTrophiesSection event={event} isAdmin={isAdmin} currentUserId={user?.id} />}

          {/* Post-event recap — only once there's an event to look back on. */}
          {recapEnabled && !upcoming && (
            <Link
              to={`/events/${eventId}/recap`}
              className="mt-6 border border-accent bg-accent/5 p-6 flex items-center justify-between gap-4 hover:bg-accent/10 transition-colors"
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

        {/* Right column: its first section's mt-6 would push it below the left one. */}
        <div id="event-logistics" className="scroll-mt-28 xl:[&>*:first-child]:mt-0 5xl:col-span-2 5xl:grid 5xl:grid-cols-2 5xl:gap-6 5xl:items-start 5xl:[&>*]:mt-0">
          {/* Gear / BYO — who's bringing what */}
          {gearEnabled && (
            <div className="border border-border bg-card p-6 mt-6">
              <p className="font-mono-label text-accent flex items-center gap-1.5 mb-4">
                <Package size={12} strokeWidth={1.5} /> {t('gear.blockTitle')}
              </p>
              <GearSection eventId={eventId} />
            </div>
          )}

          {/* Groceries — the food/drink shopping list */}
          {groceriesEnabled && (
            <div className="border border-border bg-card p-6 mt-6">
              <p className="font-mono-label text-accent flex items-center gap-1.5 mb-4">
                <ShoppingCart size={12} strokeWidth={1.5} /> {t('groceries.blockTitle')}
              </p>
              <GroceriesSection eventId={eventId} attendees={event.attendees} />
            </div>
          )}

          {/* Private packing checklist — visible only to the logged-in viewer. */}
          {checklistEnabled && (
            <div className="border border-border bg-card p-6 mt-6">
              <p className="font-mono-label text-accent flex items-center gap-1.5 mb-4">
                <ListChecks size={12} strokeWidth={1.5} /> {t('checklist.blockTitle')}
              </p>
              <ChecklistSection eventId={eventId} event={event} />
            </div>
          )}
        </div>
      </div>

      {/* The LAN's Souvenir deck: composed and locked by an admin, full width
          because its workshop opens full screen anyway. */}
      {isAdmin && cardsEnabled && <SouvenirDeckSection event={event} />}

      {/* Sponsors: admin manager + public strip. Gated on sponsorsEnabled too —
          isAdmin alone used to be enough, so the manager kept showing up here
          even after the feature was switched off in Settings. */}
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
        // Straight to the Arena with the new bracket open: that's where its
        // results are entered.
        <QuickTournamentModal
          presetEventId={eventId}
          onClose={() => setShowQuickTournament(false)}
          onOpen={(tid) => navigate(`/tournaments?t=${tid}`)}
        />
      )}
    </main>
  )
}
