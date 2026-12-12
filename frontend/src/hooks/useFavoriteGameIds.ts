import { useEffect, useState } from 'react'
import { gamesApi } from '../lib/api'
import { useAppConfig } from '../contexts/AppConfigContext'

const NONE: ReadonlySet<number> = new Set()

/** The current member's favourite games (catalog ids), for the game picker to
 *  list first. Empty when the games feature is off (/games/me answers 404
 *  then) or the call fails: they're suggestions, the field still takes any
 *  name without them. */
export function useFavoriteGameIds(): ReadonlySet<number> {
  const { gamesEnabled } = useAppConfig()
  const [ids, setIds] = useState<ReadonlySet<number>>(NONE)

  useEffect(() => {
    if (!gamesEnabled) {
      setIds(NONE)
      return
    }
    let cancelled = false
    gamesApi
      .getMe()
      .then((me) => {
        if (!cancelled) setIds(new Set(me.library.filter((e) => e.is_favorite).map((e) => e.game_id)))
      })
      .catch(() => {
        if (!cancelled) setIds(NONE)
      })
    return () => {
      cancelled = true
    }
  }, [gamesEnabled])

  return ids
}
