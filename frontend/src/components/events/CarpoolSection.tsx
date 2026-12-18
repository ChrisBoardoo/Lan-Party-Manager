import { useState } from 'react'
import { Car, Check, Monitor, Plus, Trash2, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { carpoolApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { useLoad } from '../../hooks/useLoad'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import CollapsibleCard from '../ui/CollapsibleCard'
import LoadError from '../ui/LoadError'
import Button from '../ui/Button'
import type { EventCarpool } from '../../types'

interface CarpoolSectionProps {
  eventId: number
}

/** Event Carpool & PC Trunk sharing CollapsibleCard (1.9.0-rc2 Jalon 2.4). */
export default function CarpoolSection({ eventId }: CarpoolSectionProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { data, setData, error, retry } = useLoad<EventCarpool[]>(
    () => carpoolApi.forEvent(eventId),
    [eventId],
  )

  const [showForm, setShowForm] = useState(false)
  const [origin, setOrigin] = useState('')
  const [departureTime, setDepartureTime] = useState('')
  const [passengerSeats, setPassengerSeats] = useState(3)
  const [trunkSlots, setTrunkSlots] = useState(2)
  const [note, setNote] = useState('')
  const [needsTrunkByRide, setNeedsTrunkByRide] = useState<Record<number, boolean>>({})
  const [busy, setBusy] = useState(false)

  const isAdmin = user?.role === 'admin'
  const rides = data ?? []

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!origin.trim() || !departureTime.trim() || busy) return
    setBusy(true)
    try {
      const next = await carpoolApi.create(eventId, {
        origin: origin.trim(),
        departure_time: departureTime.trim(),
        passenger_seats: passengerSeats,
        trunk_slots: trunkSlots,
        note: note.trim() || undefined,
      })
      setData(next)
      setOrigin('')
      setDepartureTime('')
      setNote('')
      setShowForm(false)
      push(t('carpool.createdToast'), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleJoin = async (ride: EventCarpool) => {
    if (busy) return
    setBusy(true)
    try {
      const wantsTrunk = needsTrunkByRide[ride.id] ?? ride.trunk_taken < ride.trunk_slots
      const next = await carpoolApi.join(ride.id, wantsTrunk)
      setData(next)
      push(t('carpool.joinedToast', { driver: ride.driver_username }), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleLeave = async (ride: EventCarpool) => {
    if (busy) return
    setBusy(true)
    try {
      setData(await carpoolApi.leave(ride.id))
      push(t('carpool.leftToast'), 'info')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (ride: EventCarpool) => {
    if (busy) return
    setBusy(true)
    try {
      setData(await carpoolApi.remove(ride.id))
      push(t('carpool.deletedToast'), 'info')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <CollapsibleCard
      storageKey={`event_${eventId}_carpool`}
      defaultOpen={rides.length > 0}
      icon={<Car size={12} strokeWidth={1.6} />}
      title={t('carpool.title')}
      summary={rides.length > 0 ? String(rides.length) : undefined}
      actions={
        <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
          <Plus size={12} /> {t('carpool.offerRide')}
        </Button>
      }
    >
      <div className="space-y-4 mt-3">
        {error && <LoadError message={error} onRetry={retry} />}

        {showForm && (
          <form onSubmit={handleCreate} className="border border-accent/40 bg-background p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                  {t('carpool.originLabel')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                  placeholder={t('carpool.originPlaceholder')}
                  className="w-full min-h-[36px] px-3 bg-input border border-border text-sm text-foreground focus:border-accent outline-none"
                />
              </div>
              <div>
                <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                  {t('carpool.departureLabel')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={departureTime}
                  onChange={(e) => setDepartureTime(e.target.value)}
                  placeholder={t('carpool.departurePlaceholder')}
                  className="w-full min-h-[36px] px-3 bg-input border border-border text-sm text-foreground focus:border-accent outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                  {t('carpool.seatsLabel')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={passengerSeats}
                  onChange={(e) => setPassengerSeats(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                  className="w-full min-h-[36px] px-3 bg-input border border-border text-sm font-mono text-foreground focus:border-accent outline-none"
                />
              </div>
              <div>
                <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                  {t('carpool.trunkLabel')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={trunkSlots}
                  onChange={(e) => setTrunkSlots(Math.max(0, Math.min(8, Number(e.target.value) || 0)))}
                  className="w-full min-h-[36px] px-3 bg-input border border-border text-sm font-mono text-foreground focus:border-accent outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-mono-label text-[10px] text-muted-foreground mb-1">
                  {t('carpool.noteLabel')}
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('carpool.notePlaceholder')}
                  className="w-full min-h-[36px] px-3 bg-input border border-border text-sm text-foreground focus:border-accent outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowForm(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? t('common.saving') : t('carpool.publishRide')}
              </Button>
            </div>
          </form>
        )}

        {rides.length === 0 && !showForm ? (
          <p className="text-xs text-muted-foreground py-2">{t('carpool.empty')}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {rides.map((ride) => {
              const seatsFull = ride.seats_taken >= ride.passenger_seats
              const trunkFull = ride.trunk_taken >= ride.trunk_slots
              const wantsTrunk = needsTrunkByRide[ride.id] ?? !trunkFull
              return (
                <div key={ride.id} className="border border-border bg-background/70 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono-label text-[10px] text-accent">{ride.driver_username}</p>
                        <h3 className="text-sm font-black text-foreground truncate">{ride.origin}</h3>
                        <p className="font-mono text-[11px] text-muted-foreground">{ride.departure_time}</p>
                      </div>
                      {(ride.is_driver || isAdmin) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => { void handleDelete(ride) }}
                          aria-label={t('common.delete')}
                          className="p-1.5 border border-border text-muted-foreground hover:text-red-400 hover:border-red-500/60 transition-colors"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>

                    {ride.note && <p className="text-xs text-muted-foreground">{ride.note}</p>}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 border font-mono text-[10px] ${
                        seatsFull ? 'border-accent/60 text-accent' : 'border-border text-foreground'
                      }`}>
                        <Users size={11} /> {ride.seats_taken}/{ride.passenger_seats} {t('carpool.seatsShort')}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 border font-mono text-[10px] ${
                        trunkFull ? 'border-amber-500/60 text-amber-400' : 'border-border text-foreground'
                      }`}>
                        <Monitor size={11} /> {ride.trunk_taken}/{ride.trunk_slots} {t('carpool.trunkShort')}
                      </span>
                    </div>

                    {ride.passengers.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {ride.passengers.map((p) => (
                          <span
                            key={p.user_id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-emerald-500/40 bg-emerald-500/10 font-mono-label text-[10px] text-emerald-300"
                          >
                            {p.username}
                            {p.needs_trunk && <Monitor size={9} />}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {!ride.is_driver && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                      {ride.joined ? (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => { void handleLeave(ride) }}>
                          {t('carpool.leaveRide')}
                        </Button>
                      ) : (
                        <>
                          {ride.trunk_slots > 0 && (
                            <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={wantsTrunk}
                                disabled={trunkFull}
                                onChange={(e) =>
                                  setNeedsTrunkByRide((prev) => ({ ...prev, [ride.id]: e.target.checked }))
                                }
                                className="accent-[var(--accent)]"
                              />
                              <span>{t('carpool.withPcRig')}</span>
                            </label>
                          )}
                          <Button
                            size="sm"
                            disabled={busy || seatsFull || (wantsTrunk && trunkFull)}
                            onClick={() => { void handleJoin(ride) }}
                          >
                            <Check size={12} /> {t('carpool.joinRide')}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </CollapsibleCard>
  )
}
