import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { eventsApi, eventInvitesApi, floorplanApi, gearApi } from '../lib/api'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useUpcomingEvent } from '../contexts/UpcomingEventContext'
import { useRevokeObjectUrl } from '../hooks/useRevokeObjectUrl'
import { apiErrorMessage, isApiStatus } from '../lib/apiError'
import { LanEvent, EventInvite, FloorplanTemplateSummary } from '../types'
import { formatDate } from '../lib/formatDate'
import Button from '../components/ui/Button'
import Badge from '../components/ui/Badge'
import Input from '../components/ui/Input'
import QRModal from '../components/ui/QRModal'
import EventCountdown from '../components/ui/EventCountdown'
import AttendeeRoster from '../components/AttendeeRoster'
import {
  Plus, X, CalendarDays, MapPin, Clock, Trash2, Users, CheckCircle2, Circle, Check,
  Ticket, QrCode, Copy, ImagePlus, RotateCw, AlertTriangle, Package, Lock, ArrowRight, Pencil,
} from 'lucide-react'

// ── helpers ───────────────────────────────────────────────────────────────────

function eventDays(start: string, end: string) {
  const diff = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000)
  return diff + 1
}

function isUpcoming(end: string) {
  return new Date(end) >= new Date(new Date().toDateString())
}

// ── Event Modal ───────────────────────────────────────────────────────────────

interface EventForm {
  title: string
  description: string
  location: string
  start_date: string
  end_date: string
  capacity: string
}

function EventModal({
  event,
  onClose,
  onSave,
}: {
  event?: LanEvent
  onClose: () => void
  onSave: () => void
}) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { floorplanEnabled } = useAppConfig()
  const [templates, setTemplates] = useState<FloorplanTemplateSummary[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState('')

  useEffect(() => {
    if (event || !floorplanEnabled) return
    floorplanApi.listTemplates().then(setTemplates).catch(() => setTemplates([]))
  }, [event, floorplanEnabled])
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<EventForm>({
    defaultValues: event
      ? {
          title: event.title,
          description: event.description ?? '',
          location: event.location ?? '',
          start_date: event.start_date,
          end_date: event.end_date,
          capacity: event.capacity ? String(event.capacity) : '',
        }
      : {},
  })
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState<string | null>(event?.cover_image_url ?? null)
  useRevokeObjectUrl(coverPreview)
  const coverFileRef = useRef<HTMLInputElement>(null)

  const handleCoverPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setCoverFile(file)
    setCoverPreview(URL.createObjectURL(file))
  }

  const onSubmit = async (data: EventForm) => {
    const payload = {
      title: data.title,
      description: data.description || undefined,
      location: data.location || undefined,
      start_date: data.start_date,
      end_date: data.end_date,
      capacity: data.capacity ? Number(data.capacity) : undefined,
    }
    let saved: LanEvent
    try {
      saved = event
        ? await eventsApi.update(event.id, payload)
        : await eventsApi.create(payload)
    } catch (e) {
      // The modal stays open with what was typed: fix it and save again.
      push(apiErrorMessage(e, t), 'error')
      return
    }
    if (coverFile) {
      try {
        await eventsApi.uploadCover(saved.id, coverFile)
      } catch (e) {
        // The event itself is saved: show it in the list, and say the
        // cover didn't make it (add it again by editing the event).
        push(apiErrorMessage(e, t), 'error')
      }
    }
    if (!event && selectedTemplateId) {
      try {
        await floorplanApi.applyTemplate(saved.id, Number(selectedTemplateId))
      } catch (e) {
        push(apiErrorMessage(e, t), 'error')
      }
    }
    onSave()
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-background/90 z-50 flex items-center justify-center p-4 sm:p-6">
      <div className="bg-card border border-border w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <p className="font-mono-label text-accent">
            {event ? t('events.modal.editEvent') : t('events.modal.addEvent')}
          </p>
          <button onClick={onClose}>
            <X size={16} className="text-muted-foreground hover:text-foreground" />
          </button>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4 overflow-y-auto">
          <Input
            label={t('events.modal.titleLabel')}
            placeholder={t('events.modal.titlePlaceholder')}
            {...register('title', { required: t('events.modal.titleRequired') })}
            error={errors.title?.message}
          />
          <Input
            label={t('events.modal.locationLabel')}
            placeholder={t('events.modal.locationPlaceholder')}
            {...register('location')}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t('events.modal.startDate')}
              type="date"
              {...register('start_date', { required: t('events.modal.startDateRequired') })}
              error={errors.start_date?.message}
            />
            <Input
              label={t('events.modal.endDate')}
              type="date"
              {...register('end_date', { required: t('events.modal.endDateRequired') })}
              error={errors.end_date?.message}
            />
          </div>
          <Input
            label={t('events.modal.capacityLabel')}
            type="number"
            min={1}
            placeholder={t('events.modal.capacityPlaceholder')}
            {...register('capacity')}
          />
          <div>
            <label className="font-mono-label text-muted-foreground block mb-1.5">
              {t('events.modal.descriptionLabel')}
            </label>
            <textarea
              rows={3}
              placeholder={t('events.modal.descriptionPlaceholder')}
              className="w-full px-4 py-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none resize-none"
              {...register('description')}
            />
          </div>
          {!event && floorplanEnabled && templates.length > 0 && (
            <div>
              <label className="font-mono-label text-muted-foreground block mb-1.5">
                {t('events.modal.floorplanTemplateLabel')}
              </label>
              <select
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="w-full h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
              >
                <option value="">{t('events.modal.floorplanTemplateNone')}</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={String(tpl.id)} className="bg-muted">
                    {tpl.name} ({tpl.room_width_m}×{tpl.room_depth_m}m · {tpl.total_seats})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="font-mono-label text-muted-foreground block mb-1.5">
              {t('events.modal.coverLabel')}
            </label>
            {coverPreview && (
              <div className="w-full h-28 mb-2 border border-border overflow-hidden">
                <img src={coverPreview} alt="" className="w-full h-full object-cover" />
              </div>
            )}
            <input
              ref={coverFileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              onChange={handleCoverPick}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => coverFileRef.current?.click()}
            >
              <Plus size={12} /> {coverPreview ? t('events.modal.changeCover') : t('events.modal.chooseCover')}
            </Button>
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t('common.saving') : <><Plus size={14} /> {event ? t('common.save') : t('events.modal.createEvent')}</>}
            </Button>
            <Button variant="ghost" type="button" onClick={onClose}>{t('common.cancel')}</Button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── RSVP Date Modal ──────────────────────────────────────────────────────────

interface RsvpDatesForm {
  arrival_date: string
  departure_date: string
}

function RsvpDateModal({
  event,
  onClose,
  onConfirm,
}: {
  event: LanEvent
  onClose: () => void
  onConfirm: (dates: RsvpDatesForm) => Promise<void>
}) {
  const { t } = useTranslation()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RsvpDatesForm>({
    defaultValues: {
      arrival_date: event.my_arrival_date ?? event.start_date,
      departure_date: event.my_departure_date ?? event.end_date,
    },
  })

  const onSubmit = async (data: RsvpDatesForm) => {
    await onConfirm(data)
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-background/90 z-50 flex items-center justify-center p-4 sm:p-6">
      <div className="bg-card border border-border w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <p className="font-mono-label text-accent">
            {event.my_rsvp === 'in' ? t('events.rsvpModal.editDates') : t('events.rsvpModal.confirmDates')}
          </p>
          <button onClick={onClose}>
            <X size={16} className="text-muted-foreground hover:text-foreground" />
          </button>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4 overflow-y-auto">
          <p className="text-xs text-muted-foreground">
            {t('events.rsvpModal.pickDates', { start: formatDate(event.start_date), end: formatDate(event.end_date) })}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t('events.rsvpModal.arrivalDate')}
              type="date"
              min={event.start_date}
              max={event.end_date}
              {...register('arrival_date', { required: t('events.rsvpModal.arrivalRequired') })}
              error={errors.arrival_date?.message}
            />
            <Input
              label={t('events.rsvpModal.departureDate')}
              type="date"
              min={event.start_date}
              max={event.end_date}
              {...register('departure_date', { required: t('events.rsvpModal.departureRequired') })}
              error={errors.departure_date?.message}
            />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t('common.saving') : <><Check size={14} /> {t('common.confirm')}</>}
            </Button>
            <Button variant="ghost" type="button" onClick={onClose}>{t('common.cancel')}</Button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Invite Code Panel (admin) ───────────────────────────────────────────────────

function InviteCodePanel({ event }: { event: LanEvent }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const [invite, setInvite] = useState<EventInvite | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [showQR, setShowQR] = useState(false)
  const [copied, setCopied] = useState(false)

  const load = () => eventInvitesApi.get(event.id).then(setInvite)

  useEffect(() => { load() }, [event.id])

  const handleGenerate = async () => {
    setBusy(true)
    try {
      await eventInvitesApi.create(event.id)
      await load()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleRevoke = async () => {
    if (!(await confirm({ message: t('events.invitePanel.revokeConfirm'), destructive: true }))) return
    setBusy(true)
    try {
      await eventInvitesApi.revoke(event.id)
      await load()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = () => {
    if (!invite) return
    navigator.clipboard.writeText(invite.code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  if (invite === undefined) return null

  const registerUrl = invite ? `${window.location.origin}/register?code=${invite.code}` : ''

  return (
    <div className="border-t border-border pt-3 mt-3 flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Ticket size={12} strokeWidth={1.5} className="text-accent flex-shrink-0" />
        {invite ? (
          <>
            <span className="font-mono font-bold text-xs text-foreground tracking-widest bg-background border border-border px-2 py-0.5">
              {invite.code}
            </span>
            <span className="font-mono-label text-muted-foreground text-[10px]">
              {invite.seats_left === null
                ? t('events.invitePanel.unlimitedSeats')
                : t('events.invitePanel.seatsLeft', { count: invite.seats_left })}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
            >
              <Copy size={10} /> {copied ? t('common.copied') : t('common.copy')}
            </button>
            <button
              type="button"
              onClick={() => setShowQR(true)}
              className="flex items-center gap-1 font-mono-label text-[10px] px-2 py-1 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
            >
              <QrCode size={10} /> {t('events.invitePanel.qr')}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleGenerate}
            disabled={busy}
            className="font-mono-label text-accent hover:text-accent/80 text-[10px] underline disabled:opacity-50"
          >
            {busy ? t('events.invitePanel.generating') : t('events.invitePanel.generateCode')}
          </button>
        )}
      </div>

      {invite && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={busy}
            className="font-mono-label text-muted-foreground hover:text-accent text-[10px] transition-colors disabled:opacity-50"
          >
            {t('events.invitePanel.regenerate')}
          </button>
          <span className="text-border text-xs" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={handleRevoke}
            disabled={busy}
            className="font-mono-label text-muted-foreground hover:text-red-400 text-[10px] transition-colors disabled:opacity-50"
          >
            {t('events.invitePanel.revoke')}
          </button>
        </div>
      )}

      {showQR && invite && (
        <QRModal
          value={registerUrl}
          label={`${event.title} — ${invite.code}`}
          onClose={() => setShowQR(false)}
        />
      )}
    </div>
  )
}

// ── Event Card ────────────────────────────────────────────────────────────────

function EventCard({
  event,
  isAdmin,
  currentUserId,
  onEdit,
  onDelete,
  onRsvpJoin,
  onRsvpLeave,
  onCoverUpload,
  onCoverRotate,
  onAttendanceChanged,
}: {
  event: LanEvent
  isAdmin: boolean
  currentUserId?: number
  onEdit: () => void
  onDelete: () => void
  onRsvpJoin: (dates: RsvpDatesForm) => Promise<void>
  onRsvpLeave: () => Promise<void>
  onCoverUpload: (file: File) => Promise<void>
  onCoverRotate: () => Promise<void>
  onAttendanceChanged: () => void
}) {
  const { t } = useTranslation()
  const { confirm } = useConfirm()
  const { gearEnabled } = useAppConfig()
  const upcoming = isUpcoming(event.end_date)
  const days = eventDays(event.start_date, event.end_date)
  const [gear, setGear] = useState<{ pledged: number; needed: number } | null>(null)
  const [toggling, setToggling] = useState(false)

  // Lightweight gear summary for the card — only for upcoming events, and with
  // its own catch so a disabled/empty gear feature never affects the card.
  useEffect(() => {
    if (!gearEnabled || !upcoming) { setGear(null); return }
    gearApi.getForEvent(event.id)
      .then((g) => setGear({ pledged: g.pledged_count, needed: g.open_request_count }))
      .catch(() => setGear(null))
  }, [gearEnabled, upcoming, event.id])
  const [showDateModal, setShowDateModal] = useState(false)
  const [coverUploading, setCoverUploading] = useState(false)
  const [coverRotating, setCoverRotating] = useState(false)
  const coverFileRef = useRef<HTMLInputElement>(null)

  const handleCoverChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setCoverUploading(true)
    try {
      await onCoverUpload(file)
    } finally {
      setCoverUploading(false)
      if (coverFileRef.current) coverFileRef.current.value = ''
    }
  }

  const handleCoverRotate = async () => {
    setCoverRotating(true)
    try {
      await onCoverRotate()
    } finally {
      setCoverRotating(false)
    }
  }

  const handlePillClick = async () => {
    if (event.my_rsvp === 'in') {
      const ok = await confirm({
        title: t('events.card.leaveTitle'),
        message: t('events.card.leaveConfirm', { title: event.title }),
        confirmLabel: t('events.card.leaveYes'),
        cancelLabel: t('events.card.leaveNo'),
        destructive: true,
      })
      if (!ok) return
      setToggling(true)
      try {
        await onRsvpLeave()
      } finally {
        setToggling(false)
      }
    } else {
      setShowDateModal(true)
    }
  }

  const handleJoinConfirm = async (dates: RsvpDatesForm) => {
    setToggling(true)
    try {
      await onRsvpJoin(dates)
    } finally {
      setToggling(false)
    }
  }

  const isFull = event.capacity != null && event.rsvp_count >= event.capacity && event.my_rsvp !== 'in'
  const canManageCover = isAdmin || event.created_by === currentUserId

  const hasCustomStay =
    event.my_rsvp === 'in'
    && !!event.my_arrival_date
    && !!event.my_departure_date
    && (event.my_arrival_date !== event.start_date || event.my_departure_date !== event.end_date)

  return (
    <div
      className={`border bg-card group relative transition-all duration-150 ${
        upcoming
          ? 'border-accent/40 bg-accent/5 hover:border-accent hover:shadow-[0_0_14px_rgba(255,61,0,0.2)] transition-[border-color,box-shadow] duration-200'
          : 'border-border hover:border-accent/80 hover:shadow-[0_0_12px_rgba(255,61,0,0.16)] transition-[border-color,box-shadow] duration-200'
      }`}
    >
      {/* Hidden cover input (shared by cover overlay button or header button when no cover yet) */}
      {canManageCover && (
        <input
          ref={coverFileRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          aria-label={t('events.card.uploadCover')}
          className="hidden"
          onChange={handleCoverChange}
        />
      )}

      {/* Cover image with overlaid status + countdown and cover controls */}
      {event.cover_image_url && (
        <div className="relative w-full h-36 sm:h-44 overflow-hidden border-b border-border bg-muted">
          <Link to={`/events/${event.id}`} className="block w-full h-full">
            <img
              src={event.cover_image_url}
              alt={event.title}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-background/15 to-background/40 pointer-events-none" />
          </Link>

          <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center gap-1.5 pointer-events-none">
            <Badge variant={upcoming ? 'accent' : 'muted'}>
              {upcoming ? t('events.card.upcoming') : t('events.card.past')}
            </Badge>
            {isFull && <Badge variant="danger">{t('events.card.full')}</Badge>}
            {upcoming && (
              <span className="bg-background/85 backdrop-blur-sm border border-border px-2 py-0.5">
                <EventCountdown startDate={event.start_date} />
              </span>
            )}
          </div>

          {canManageCover && (
            <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1 transition-opacity focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
              <button
                type="button"
                onClick={() => coverFileRef.current?.click()}
                disabled={coverUploading}
                title={t('events.card.uploadCover')}
                aria-label={t('events.card.uploadCover')}
                className="p-2 bg-background/85 backdrop-blur-sm border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors disabled:opacity-50"
              >
                <ImagePlus size={13} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={handleCoverRotate}
                disabled={coverRotating}
                title={t('events.card.rotateCover')}
                aria-label={t('events.card.rotateCover')}
                className="p-2 bg-background/85 backdrop-blur-sm border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors disabled:opacity-50"
              >
                <RotateCw size={13} strokeWidth={1.5} />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="p-5 sm:p-6">
        {/* Header: full-width title on mobile, side-by-side on sm+ */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
          <Link to={`/events/${event.id}`} className="flex items-start gap-3 min-w-0 sm:flex-1 group/header">
            <div
              className={`w-10 h-10 flex items-center justify-center border flex-shrink-0 ${
                upcoming ? 'border-accent text-accent' : 'border-border text-muted-foreground'
              }`}
            >
              <CalendarDays size={18} strokeWidth={1.5} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-black text-xl tracking-tight text-foreground leading-tight break-words group-hover/header:text-accent transition-colors">
                {event.title}
              </h3>
              {!event.cover_image_url && (
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <Badge variant={upcoming ? 'accent' : 'muted'}>
                    {upcoming ? t('events.card.upcoming') : t('events.card.past')}
                  </Badge>
                  {isFull && <Badge variant="danger">{t('events.card.full')}</Badge>}
                  {upcoming && <EventCountdown startDate={event.start_date} />}
                </div>
              )}
              {event.description && (
                <p className="text-sm text-muted-foreground leading-snug mt-1.5 line-clamp-2">
                  {event.description}
                </p>
              )}
            </div>
          </Link>

          <div className="flex items-center justify-between sm:justify-end gap-2 flex-shrink-0 pt-1 sm:pt-0">
            <Link
              to={`/events/${event.id}`}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-mono-label text-[11px] border border-border text-foreground hover:border-accent hover:text-accent transition-colors whitespace-nowrap"
            >
              {t('events.card.openEvent')} <ArrowRight size={12} strokeWidth={1.5} />
            </Link>

            {(isAdmin || (canManageCover && !event.cover_image_url)) && (
              <div className="flex items-center gap-0.5 ml-1">
                {canManageCover && !event.cover_image_url && (
                  <button
                    type="button"
                    onClick={() => coverFileRef.current?.click()}
                    disabled={coverUploading}
                    title={t('events.card.uploadCover')}
                    aria-label={t('events.card.uploadCover')}
                    className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    <ImagePlus size={13} strokeWidth={1.5} />
                  </button>
                )}
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={onEdit}
                      title={t('common.edit')}
                      aria-label={t('common.edit')}
                      className="p-2 text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <Pencil size={13} strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={onDelete}
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                      className="p-2 text-muted-foreground hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={13} strokeWidth={1.5} />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Key facts strip: dates, location, attendees, gear */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 border-y border-border/80 text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Clock size={12} strokeWidth={1.5} className="text-accent flex-shrink-0" />
            <span className="font-mono-label text-foreground">
              {formatDate(event.start_date)}
              {event.start_date !== event.end_date && <> → {formatDate(event.end_date)}</>}
            </span>
            <span className="font-mono-label text-accent text-[10px] whitespace-nowrap">
              · {t('events.card.days', { count: days })}
            </span>
          </div>

          {event.location && (
            <div className="flex items-center gap-1.5">
              <MapPin size={12} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
              <span className="font-mono-label text-muted-foreground">{event.location}</span>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <Users size={12} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
            <span className="font-mono-label text-muted-foreground">
              {event.rsvp_count}{event.capacity ? `/${event.capacity}` : ''} {t('events.card.going')}
            </span>
          </div>

          {gear && (gear.pledged > 0 || gear.needed > 0) && (
            <div className="flex items-center gap-1.5">
              <Package size={12} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
              <span className="font-mono-label text-muted-foreground">
                {t('gear.cardBringing', { count: gear.pledged })}
                {gear.needed > 0 && <span className="text-accent"> · {t('gear.cardNeeded', { count: gear.needed })}</span>}
              </span>
            </div>
          )}
        </div>

        {/* Dedicated RSVP & stay strip (upcoming events) */}
        {upcoming && (
          <div className="mt-4 px-3.5 py-2.5 bg-background/60 border border-border flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {event.attendance_locked ? (
                <span
                  className="flex items-center gap-1.5 font-mono-label text-muted-foreground text-[11px]"
                  title={t('events.card.lockedHint')}
                >
                  <Lock size={11} /> {t('events.card.locked')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handlePillClick}
                  disabled={toggling || isFull}
                  className={`flex items-center gap-1.5 px-3 py-1.5 font-mono-label text-xs whitespace-nowrap border transition-colors duration-150 disabled:opacity-50 ${
                    event.my_rsvp === 'in'
                      ? 'border-green-500 text-green-400 bg-green-500/10'
                      : 'border-accent text-accent hover:bg-accent hover:text-accent-foreground'
                  }`}
                >
                  {event.my_rsvp === 'in' ? (
                    <><CheckCircle2 size={11} /> {t('events.card.imIn')}</>
                  ) : (
                    <><Circle size={11} /> {t('events.card.join')}</>
                  )}
                </button>
              )}

              {event.my_rsvp === 'in' && event.my_arrival_date && event.my_departure_date && (
                <span className={`font-mono-label text-[10px] ${hasCustomStay ? 'text-accent' : 'text-green-400'}`}>
                  {t('events.card.yourStay')} {formatDate(event.my_arrival_date)} → {formatDate(event.my_departure_date)}
                </span>
              )}
            </div>

            {!event.attendance_locked && event.my_rsvp === 'in' && (
              <button
                type="button"
                onClick={() => setShowDateModal(true)}
                className="font-mono-label text-muted-foreground hover:text-accent text-[10px] underline whitespace-nowrap"
              >
                {t('events.card.editDates')}
              </button>
            )}
          </div>
        )}

        <AttendeeRoster
          event={event}
          isAdmin={isAdmin}
          currentUserId={currentUserId}
          onAttendanceChanged={onAttendanceChanged}
        />

        {isAdmin && <InviteCodePanel event={event} />}
      </div>

      {showDateModal && (
        <RsvpDateModal
          event={event}
          onClose={() => setShowDateModal(false)}
          onConfirm={handleJoinConfirm}
        />
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function Events() {
  const { user } = useAuth()
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const { refreshUpcomingEvent } = useUpcomingEvent()
  const isAdmin = user?.role === 'admin'
  const [events, setEvents] = useState<LanEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [editingEvent, setEditingEvent] = useState<LanEvent | undefined>(undefined)

  const load = async () => {
    try {
      const data = await eventsApi.getAll()
      setEvents(data)
      setError(null)
    } catch {
      setError(t('events.loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  // A failed action says why (F-2 of the 2026-10-20 review); a 409 on the
  // RSVP is the first-day lock, worded as on the card.
  const failed = (e: unknown) =>
    push(isApiStatus(e, 409) ? t('events.card.lockedHint') : apiErrorMessage(e, t), 'error')

  // Not `failed`: a 409 here is the server refusing the delete (cards handed
  // out, transfers recorded) and its reason is the message.
  const handleDelete = async (event: LanEvent) => {
    if (!(await confirm({ message: t('events.deleteConfirm', { title: event.title }), destructive: true }))) return
    try {
      await eventsApi.delete(event.id)
      await load()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // The Navbar's chat icon and the Hub's chat follow the RSVP through
  // UpcomingEventContext — refreshed here, or they only caught up on a reload
  // (F-7 of the 2026-10-20 review).
  const handleRsvpJoin = async (event: LanEvent, dates: RsvpDatesForm) => {
    try {
      await eventsApi.rsvpIn(event.id, dates)
      await load()
      void refreshUpcomingEvent()
    } catch (e) {
      failed(e)
    }
  }

  const handleRsvpLeave = async (event: LanEvent) => {
    try {
      await eventsApi.rsvpOut(event.id)
      await load()
      void refreshUpcomingEvent()
    } catch (e) {
      failed(e)
    }
  }

  const handleCoverUpload = async (event: LanEvent, file: File) => {
    try {
      await eventsApi.uploadCover(event.id, file)
      await load()
    } catch (e) {
      failed(e)
    }
  }

  const handleCoverRotate = async (event: LanEvent) => {
    try {
      await eventsApi.rotateCover(event.id)
      await load()
    } catch (e) {
      failed(e)
    }
  }

  const upcoming = events.filter((e) => isUpcoming(e.end_date))
  const past = events.filter((e) => !isUpcoming(e.end_date)).reverse()

  return (
    <main className="max-w-6xl 2xl:max-w-[1440px] 3xl:max-w-[1600px] 4xl:max-w-[2240px] 5xl:max-w-[2880px] mx-auto px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-6 mb-12">
        <div>
          <div className="font-mono-label text-accent mb-3">{t('events.tagline')}</div>
          <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
            {t('events.heroLine1')}
            <br />
            <span className="lpm-shimmer">{t('events.heroLine2')}</span>
          </h1>
        </div>
        {isAdmin && (
          <Button onClick={() => { setEditingEvent(undefined); setShowModal(true) }}>
            <Plus size={14} /> {t('events.addEventButton')}
          </Button>
        )}
      </div>

      {loading ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-36 bg-muted animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="border border-red-500/40 bg-red-500/10 p-16 text-center">
          <AlertTriangle size={32} strokeWidth={1} className="text-red-400 mx-auto mb-4" />
          <p className="font-mono-label text-red-200 mb-4">{error}</p>
          <Button onClick={() => { setLoading(true); load() }}>{t('common.retry')}</Button>
        </div>
      ) : events.length === 0 ? (
        <div className="border border-border p-16 text-center">
          <CalendarDays size={32} strokeWidth={1} className="text-muted-foreground mx-auto mb-4" />
          <p className="font-mono-label text-muted-foreground mb-1">{t('events.noEventsScheduled')}</p>
          {isAdmin && (
            <p className="text-sm text-muted-foreground">
              {t('events.addEventHint')}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-10">
          {upcoming.length > 0 && (
            <section>
              <p className="font-mono-label text-accent mb-4">
                {t('events.upcomingSection', { count: upcoming.length })}
              </p>
              <div className="space-y-4">
                {upcoming.map((e) => (
                  <EventCard
                    key={e.id}
                    event={e}
                    isAdmin={isAdmin}
                    currentUserId={user?.id}
                    onEdit={() => { setEditingEvent(e); setShowModal(true) }}
                    onDelete={() => handleDelete(e)}
                    onRsvpJoin={(dates) => handleRsvpJoin(e, dates)}
                    onRsvpLeave={() => handleRsvpLeave(e)}
                    onCoverUpload={(file) => handleCoverUpload(e, file)}
                    onCoverRotate={() => handleCoverRotate(e)}
                    onAttendanceChanged={load}
                  />
                ))}
              </div>
            </section>
          )}

          {past.length > 0 && (
            <section>
              <p className="font-mono-label text-muted-foreground mb-4">
                {t('events.pastSection', { count: past.length })}
              </p>
              <div className="space-y-4">
                {past.map((e) => (
                  <EventCard
                    key={e.id}
                    event={e}
                    isAdmin={isAdmin}
                    currentUserId={user?.id}
                    onEdit={() => { setEditingEvent(e); setShowModal(true) }}
                    onDelete={() => handleDelete(e)}
                    onRsvpJoin={(dates) => handleRsvpJoin(e, dates)}
                    onRsvpLeave={() => handleRsvpLeave(e)}
                    onCoverUpload={(file) => handleCoverUpload(e, file)}
                    onCoverRotate={() => handleCoverRotate(e)}
                    onAttendanceChanged={load}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {showModal && (
        <EventModal
          event={editingEvent}
          onClose={() => setShowModal(false)}
          onSave={load}
        />
      )}
    </main>
  )
}
