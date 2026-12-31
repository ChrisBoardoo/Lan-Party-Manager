import type { HallOfFameEntry, TeamMember, User } from '../types'

export type HallOfFameMedalTone = 'gold' | 'silver' | 'bronze' | 'muted'

export interface RankedHallOfFameEntry extends HallOfFameEntry {
  /** Standard competition rank (1, 1, 3…) based on tournament wins so co-champions share #1. */
  rank: number
  /** True for every player tied at the top with at least 1 tournament win. */
  isLeader: boolean
  /** Podium highlight color; players with 0 wins always render neutral (`muted`). */
  medalTone: HallOfFameMedalTone
}

export interface SortedTeamMember {
  id: number
  displayName: string
  userId: number | null
  avatarUrl: string | null
  isGuest: boolean
}

/**
 * Computes shared competition ranks for the Hall of Fame based on `wins`.
 * Teammates who won the same tournament(s) share rank 1 and both receive the
 * champion trophy icon instead of only `idx === 0`.
 */
export function rankHallOfFame(entries: HallOfFameEntry[]): RankedHallOfFameEntry[] {
  const result: RankedHallOfFameEntry[] = []
  let prevWins: number | null = null
  let currentRank = 0

  entries.forEach((entry, idx) => {
    if (prevWins === null || entry.wins !== prevWins) {
      currentRank = idx + 1
      prevWins = entry.wins
    }
    const hasWin = entry.wins > 0
    const isLeader = hasWin && currentRank === 1
    const medalTone: HallOfFameMedalTone = !hasWin
      ? 'muted'
      : currentRank === 1
        ? 'gold'
        : currentRank === 2
          ? 'silver'
          : currentRank === 3
            ? 'bronze'
            : 'muted'

    result.push({
      ...entry,
      rank: currentRank,
      isLeader,
      medalTone,
    })
  })

  return result
}

/**
 * Enriches team members with live crew usernames/avatars (when available) and
 * returns them sorted alphabetically (case- and accent-insensitive).
 */
export function sortTeamMembers(
  members: TeamMember[],
  usersById?: ReadonlyMap<number, Pick<User, 'id' | 'username' | 'avatar_url'>>,
): SortedTeamMember[] {
  return [...members]
    .map((m) => {
      const linked = m.user_id != null ? usersById?.get(m.user_id) : undefined
      return {
        id: m.id,
        displayName: linked?.username ?? m.player_name,
        userId: m.user_id,
        avatarUrl: linked?.avatar_url ?? null,
        isGuest: m.user_id == null,
      }
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base', numeric: true }))
}
