import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react'
import { eventsApi } from '../lib/api'
import { isUpcoming, daysUntil } from '../lib/eventDates'
import { useAuth } from './AuthContext'
import type { LanEvent } from '../types'

const UPCOMING_BANNER_MAX_DAYS = 30

interface UpcomingEventContextType {
  /** The soonest event within 30 days, or null — powers the Hub's countdown
   *  banner. */
  nextEvent: LanEvent | null
  refreshUpcomingEvent: () => Promise<void>
}

const UpcomingEventContext = createContext<UpcomingEventContextType | null>(null)

export function UpcomingEventProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [nextEvent, setNextEvent] = useState<LanEvent | null>(null)

  const refresh = useCallback(async () => {
    try {
      const events = await eventsApi.getAll()
      const upcoming = events
        .filter((e) => isUpcoming(e.end_date))
        .sort((a, b) => a.start_date.localeCompare(b.start_date))
      const soonest = upcoming[0]
      setNextEvent(soonest && daysUntil(soonest.start_date) <= UPCOMING_BANNER_MAX_DAYS ? soonest : null)
    } catch {
      // A hiccup here must never block the rest of the app — worst case, no
      // banner/icon shows until the next successful refresh.
      setNextEvent(null)
    }
  }, [])

  useEffect(() => {
    if (!user) { setNextEvent(null); return }
    refresh()
  }, [user, refresh])

  return (
    <UpcomingEventContext.Provider value={{ nextEvent, refreshUpcomingEvent: refresh }}>
      {children}
    </UpcomingEventContext.Provider>
  )
}

export const useUpcomingEvent = () => {
  const ctx = useContext(UpcomingEventContext)
  if (!ctx) throw new Error('useUpcomingEvent must be inside UpcomingEventProvider')
  return ctx
}
