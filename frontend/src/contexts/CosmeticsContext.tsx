import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { cosmeticsApi } from '../lib/api'
import type { CosmeticStyle } from '../types'
import { useAuth } from './AuthContext'
import { useAppConfig } from './AppConfigContext'

// What every member wears — avatar frame, effect on the name (backend
// cosmetics.py, GET /cosmetics/crew). One small map for the whole tab: the
// screens that draw avatars look a member up by id instead of every endpoint
// carrying it. Read at login and when the feature is switched, then every few
// minutes (someone else's new frame shows up without a reload) and after my
// own purchase or change (refresh()).
const REFRESH_MS = 5 * 60_000

interface CosmeticsValue {
  /** Frames are on and I'm logged in: lists can keep a frame's room for everyone. */
  active: boolean
  styleOf: (userId: number | null | undefined) => CosmeticStyle | null
  refresh: () => void
}

const CosmeticsContext = createContext<CosmeticsValue>({ active: false, styleOf: () => null, refresh: () => {} })

export function CosmeticsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { avatarFramesEnabled } = useAppConfig()
  const [styles, setStyles] = useState<Record<string, CosmeticStyle>>({})
  const active = !!user && avatarFramesEnabled

  const refresh = useCallback(() => {
    if (!active) {
      setStyles({})
      return
    }
    // Decoration only: if the read fails, avatars show without a frame — no
    // error to show, and the next refresh tries again.
    cosmeticsApi.crew().then(setStyles).catch(() => setStyles({}))
  }, [active])

  useEffect(() => {
    refresh()
    if (!active) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh, active])

  const styleOf = useCallback(
    (userId: number | null | undefined) => (userId == null ? null : styles[String(userId)] ?? null),
    [styles],
  )

  return <CosmeticsContext.Provider value={{ active, styleOf, refresh }}>{children}</CosmeticsContext.Provider>
}

export const useCosmetics = () => useContext(CosmeticsContext)
