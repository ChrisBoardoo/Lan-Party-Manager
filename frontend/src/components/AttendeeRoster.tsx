import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConfirm } from '../contexts/ConfirmContext'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { formatDate } from '../lib/formatDate'
import { eventsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { LanEvent } from '../types'
import { ChevronDown, ChevronUp, Search, UserMinus, Users, X } from 'lucide-react'

// A date never splits across two lines ("06 DÉC." / "2026" in a phone-width
// card): its spaces become non-breaking, so only the arrow between two dates can wrap.
const unbroken = (date: string) => date.replace(/ /g, ' ')

export default function AttendeeRoster({
  event,
  isAdmin,
  currentUserId,
  onAttendanceChanged,
  defaultExpanded,
  compactLimit,
  hideToggleHeader = false,
}: {
  event: LanEvent
  isAdmin: boolean
  currentUserId?: number
  onAttendanceChanged: () => void
  defaultExpanded?: boolean
  /** When set (e.g. 11 on EventDetailPage), pins the viewer first + next N
   *  attendees and offers a "View all N" modal for larger LANs. */
  compactLimit?: number
  /** Omit the inner show/hide toggle when wrapped inside a CollapsibleCard. */
  hideToggleHeader?: boolean
}) {
  const { t } = useTranslation()
  const { confirm } = useConfirm()
  const [expanded, setExpanded] = useState(!!defaultExpanded || hideToggleHeader)
  const [modalOpen, setModalOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState('')

  useBodyScrollLock(modalOpen)

  useEffect(() => {
    if (!modalOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setModalOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modalOpen])

  // Pin current user first so they always see their own stay right at the top.
  const orderedAttendees = useMemo(() => {
    if (!currentUserId) return event.attendees
    const mine = event.attendees.filter((a) => a.user_id === currentUserId)
    const others = event.attendees.filter((a) => a.user_id !== currentUserId)
    return [...mine, ...others]
  }, [event.attendees, currentUserId])

  const visibleAttendees = compactLimit && compactLimit > 0
    ? orderedAttendees.slice(0, compactLimit)
    : orderedAttendees
  const hiddenCount = Math.max(0, orderedAttendees.length - visibleAttendees.length)
  const modalFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return orderedAttendees
    return orderedAttendees.filter((a) => a.username.toLowerCase().includes(q))
  }, [orderedAttendees, query])

  // Takes the member off this event only — their account stays active
  // (deactivating is on their profile). Same endpoint as the treasury's stay
  // editor: works before and after the attendance lock, logged, member notified.
  const removeAttendance = async (userId: number, username: string) => {
    if (!(await confirm({ message: t('events.roster.removeConfirm', { username, title: event.title }), destructive: true }))) return
    setBusyId(userId)
    setError('')
    try {
      await eventsApi.adjustRsvp(event.id, userId, { status: 'out' })
      onAttendanceChanged()
    } catch (e) {
      setError(t('events.roster.removeFailed', { detail: apiErrorMessage(e, t) }))
    } finally {
      setBusyId(null)
    }
  }

  if (event.attendees.length === 0) return null

  const renderRow = (a: LanEvent['attendees'][number]) => {
    const isMe = a.user_id === currentUserId
    return (
      <div
        key={a.user_id}
        className={`flex items-center gap-2 group/attendee ${isMe ? 'bg-accent/5 border border-accent/30 px-2 py-1.5 -mx-2' : ''}`}
      >
        <div className="w-6 h-6 bg-muted border border-border overflow-hidden flex-shrink-0">
          {a.avatar_url ? (
            <img src={a.avatar_url} alt={a.username} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <span className="text-[10px] font-black text-muted-foreground">
                {a.username[0].toUpperCase()}
              </span>
            </div>
          )}
        </div>
        {/* Name and dates share a line when they fit; otherwise the dates
            drop under the name. They used to stay put and squeeze the
            name instead, down to two letters on a phone. Wraps on this
            block's own width, so the Events grid's narrow cards get it too. */}
        <div className="min-w-0 flex-1 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-sm text-foreground truncate max-w-full inline-flex items-center gap-1.5">
            <span className={isMe ? 'font-bold text-foreground' : ''}>{a.username}</span>
            {isMe && (
              <span className="font-mono-label text-[9px] px-1 py-0.2 bg-accent/20 text-accent border border-accent/40">
                {t('events.roster.youTag')}
              </span>
            )}
          </span>
          {a.arrival_date && a.departure_date && (
            <span className="font-mono-label text-muted-foreground text-[10px]">
              {unbroken(formatDate(a.arrival_date))} → {unbroken(formatDate(a.departure_date))}
            </span>
          )}
        </div>
        {isAdmin && !isMe && (
          <button
            onClick={() => removeAttendance(a.user_id, a.username)}
            disabled={busyId !== null}
            title={t('events.roster.removeAttendance')}
            className="flex-shrink-0 p-1 text-muted-foreground hover:text-red-400 transition-opacity disabled:opacity-50 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/attendee:opacity-100"
          >
            <UserMinus size={12} strokeWidth={1.5} />
          </button>
        )}
        {isAdmin && isMe && <span aria-hidden className="w-5 flex-shrink-0" />}
      </div>
    )
  }

  return (
    <div className={hideToggleHeader ? 'pt-2' : 'border-t border-border pt-3 mt-3'}>
      {!hideToggleHeader && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1.5 font-mono-label text-muted-foreground hover:text-foreground text-[10px]"
        >
          {expanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
          {t(expanded ? 'events.roster.hideAttendees' : 'events.roster.showAttendees', { count: event.attendees.length })}
        </button>
      )}
      {(expanded || hideToggleHeader) && (
        <div className={hideToggleHeader ? 'space-y-2' : 'mt-3 space-y-2'}>
          {visibleAttendees.map(renderRow)}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => { setQuery(''); setModalOpen(true) }}
              className="mt-2 w-full py-2 px-3 border border-border bg-background hover:border-accent text-xs font-mono-label text-accent flex items-center justify-center gap-2 transition-colors"
            >
              <Users size={12} /> {t('events.roster.viewFullList', { count: orderedAttendees.length })}
            </button>
          )}
          {error && <p className="font-mono-label text-[10px] text-red-400">{error}</p>}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-[70] bg-background/85 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={() => setModalOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('eventDetail.attendeesTitle')}
            className="w-full max-w-lg max-h-[82dvh] bg-card border border-accent/60 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-background/60">
              <p className="font-mono-label text-xs text-accent flex items-center gap-1.5">
                <Users size={13} /> {t('eventDetail.attendeesTitle')} ({orderedAttendees.length})
              </p>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1 text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>
            <div className="px-4 py-2.5 border-b border-border flex items-center gap-2 bg-muted/30">
              <Search size={13} className="text-muted-foreground flex-shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('events.roster.searchPlaceholder')}
                className="flex-1 min-w-0 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {modalFiltered.length === 0 ? (
                <p className="font-mono-label text-xs text-muted-foreground text-center py-6">
                  {t('events.roster.noMatches')}
                </p>
              ) : (
                modalFiltered.map(renderRow)
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
