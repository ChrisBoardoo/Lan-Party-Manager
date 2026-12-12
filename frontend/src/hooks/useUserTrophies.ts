import { useAppConfig } from '../contexts/AppConfigContext'
import { trophiesApi } from '../lib/api'
import type { UserTrophy } from '../types'
import { useLoad } from './useLoad'

/**
 * A member's revealed trophies, newest LAN first: what their showcase and the
 * trophy line under their name show. No request while trophies are switched
 * off (the route answers 404 to members then): an empty list instead. A failed
 * load is an `error` for LoadError, never an empty showcase.
 */
export function useUserTrophies(userId: number | undefined) {
  const { trophiesEnabled } = useAppConfig()
  return useLoad<UserTrophy[]>(
    () => (trophiesEnabled && userId ? trophiesApi.forUser(userId) : Promise.resolve([])),
    [userId, trophiesEnabled],
  )
}
