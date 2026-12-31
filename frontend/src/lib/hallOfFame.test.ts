import { describe, expect, it } from 'vitest'
import { rankHallOfFame, sortTeamMembers } from './hallOfFame'
import type { HallOfFameEntry, TeamMember, User } from '../types'

const hof = (id: number, username: string, wins: number, participations = 1): HallOfFameEntry => ({
  user_id: id,
  username,
  avatar_url: null,
  wins,
  participations,
})

describe('rankHallOfFame', () => {
  it('awards shared rank #1 and champion trophy to co-champions from a winning team', () => {
    const ranked = rankHallOfFame([
      hof(1, 'CrossWax', 1, 1),
      hof(2, 'Byndou', 1, 1),
      hof(3, 'HugeP', 0, 1),
      hof(4, 'Chakiboule', 0, 1),
    ])

    expect(ranked.map((r) => [r.username, r.rank, r.isLeader, r.medalTone])).toEqual([
      ['CrossWax', 1, true, 'gold'],
      ['Byndou', 1, true, 'gold'],
      ['HugeP', 3, false, 'muted'],
      ['Chakiboule', 3, false, 'muted'],
    ])
  })

  it('uses competition ranking (1, 1, 3) with bronze only when 3rd has wins', () => {
    const ranked = rankHallOfFame([
      hof(1, 'CrossWax', 3, 4),
      hof(2, 'Byndou', 3, 3),
      hof(3, 'HugeP', 1, 4),
      hof(4, 'Alfred', 0, 2),
    ])

    expect(ranked.map((r) => [r.rank, r.isLeader, r.medalTone])).toEqual([
      [1, true, 'gold'],
      [1, true, 'gold'],
      [3, false, 'bronze'],
      [4, false, 'muted'],
    ])
  })

  it('gives distinct gold, silver, bronze tones when top 3 are separated and have wins', () => {
    const ranked = rankHallOfFame([
      hof(1, 'A', 4),
      hof(2, 'B', 2),
      hof(3, 'C', 1),
      hof(4, 'D', 1),
    ])

    expect(ranked.map((r) => [r.rank, r.isLeader, r.medalTone])).toEqual([
      [1, true, 'gold'],
      [2, false, 'silver'],
      [3, false, 'bronze'],
      [3, false, 'bronze'],
    ])
  })

  it('never awards a trophy icon when nobody has won a tournament yet', () => {
    const ranked = rankHallOfFame([hof(1, 'A', 0, 2), hof(2, 'B', 0, 1)])
    expect(ranked.every((r) => !r.isLeader && r.medalTone === 'muted')).toBe(true)
  })
})

describe('sortTeamMembers', () => {
  it('sorts linked crew members and guests alphabetically (case- and accent-insensitive)', () => {
    const members: TeamMember[] = [
      { id: 1, player_name: 'CrossWax', user_id: 10 },
      { id: 2, player_name: 'byndou', user_id: 11 },
      { id: 3, player_name: 'Émile', user_id: null },
      { id: 4, player_name: 'Alfred', user_id: 12 },
    ]
    const usersById = new Map<number, Pick<User, 'id' | 'username' | 'avatar_url'>>([
      [10, { id: 10, username: 'CrossWax', avatar_url: '/u/10.webp' }],
      [11, { id: 11, username: 'Byndou', avatar_url: '/u/11.webp' }],
      [12, { id: 12, username: 'Alfred', avatar_url: null }],
    ])

    const sorted = sortTeamMembers(members, usersById)
    expect(sorted.map((m) => [m.displayName, m.isGuest, m.avatarUrl])).toEqual([
      ['Alfred', false, null],
      ['Byndou', false, '/u/11.webp'],
      ['CrossWax', false, '/u/10.webp'],
      ['Émile', true, null],
    ])
  })

  it('handles an empty roster cleanly', () => {
    expect(sortTeamMembers([])).toEqual([])
  })
})
