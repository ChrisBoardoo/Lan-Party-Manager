import { describe, it, expect } from 'vitest'
import {
  buildLolCurves, buildTrackedCurves, eventsWithMatches, filterByEventScope,
} from './statsCurves'
import type { LanEvent, LolMatch, TrackedGameInfo, TrackingMatch } from '../types'

const events: LanEvent[] = [
  { id: 1, title: 'LAN 2026 #1', start_date: '2026-03-01', end_date: '2026-03-04' } as LanEvent,
  { id: 2, title: 'LAN 2026 #2', start_date: '2026-10-10', end_date: '2026-10-13' } as LanEvent,
]

const lolMatches: LolMatch[] = [
  {
    id: 10,
    event_id: 1,
    category: 'custom',
    game_mode: 'CLASSIC',
    duration_s: 1800,
    played_at: '2026-03-01T20:00:00',
    submitted_by: 'Alice',
    players: [
      { user_id: 1, username: 'Alice', riot_id: 'A#1', champion: 'Ahri', team_id: 100, win: true, kills: 10, deaths: 2, assists: 6, damage: 24000 },
      { user_id: 2, username: 'Bob', riot_id: 'B#1', champion: 'Garen', team_id: 200, win: false, kills: 2, deaths: 8, assists: 2, damage: 12000 },
    ],
  },
  {
    id: 11,
    event_id: 1,
    category: 'aram',
    game_mode: 'ARAM',
    duration_s: 1200,
    played_at: '2026-03-02T21:00:00',
    submitted_by: 'Alice',
    players: [
      { user_id: 1, username: 'Alice', riot_id: 'A#1', champion: 'Lux', team_id: 100, win: false, kills: 4, deaths: 4, assists: 8, damage: 16000 },
    ],
  },
  {
    id: 12,
    event_id: 2,
    category: 'custom',
    game_mode: 'CLASSIC',
    duration_s: 2100,
    played_at: '2026-10-11T19:00:00',
    submitted_by: 'Bob',
    players: [
      { user_id: 1, username: 'Alice', riot_id: 'A#1', champion: 'Jinx', team_id: 100, win: true, kills: 14, deaths: 2, assists: 6, damage: 38000 },
      { user_id: 2, username: 'Bob', riot_id: 'B#1', champion: 'Lee', team_id: 100, win: true, kills: 8, deaths: 2, assists: 10, damage: 20000 },
    ],
  },
]

describe('statsCurves — LoL', () => {
  it('computes cumulative winrate, boundaries across multiple LANs, and carries state when a player skips a match', () => {
    const ds = buildLolCurves({
      matches: lolMatches,
      events,
      selectedEventIds: [],
      category: null,
      metric: 'winRate',
      axisMode: 'timeline',
      valueMode: 'cumulative',
      locale: 'fr-FR',
      offLanLabel: 'Hors LAN',
      winShort: 'V',
      lossShort: 'D',
    })

    expect(ds.matchCount).toBe(3)
    expect(ds.referenceLine?.value).toBe(50)
    expect(ds.boundaries).toEqual([
      { index: 0, label: 'LAN 2026 #1' },
      { index: 2, label: 'LAN 2026 #2' },
    ])

    const alice = ds.series.find((s) => s.username === 'Alice')!
    expect(alice.points.map((p) => p.value)).toEqual([100, 50, (2 / 3) * 100])
    expect(alice.points.map((p) => p.calibrating)).toEqual([true, true, false])
    expect(alice.latestValue).toBeCloseTo(66.67, 1)
    // Match 1 (100%) and Match 2 (50%) are warm-up: peak only counts from Match 3 onward!
    expect(alice.peakValue).toBeCloseTo(66.67, 1)
    expect(ds.minPeakGames).toBe(3)

    const bob = ds.series.find((s) => s.username === 'Bob')!
    // Match 1: 0% (active), Match 2: skipped -> carries 0% (inactive), Match 3: 50% (active)
    expect(bob.points.map((p) => p.value)).toEqual([0, 0, 50])
    expect(bob.points.map((p) => p.active)).toEqual([true, false, true])
    // Only 2 matches played -> no stable peak yet
    expect(bob.peakValue).toBeNull()
  })

  it('computes KDA and per-match damage accurately and respects category + multi-event filters', () => {
    const kda = buildLolCurves({
      matches: lolMatches,
      events,
      selectedEventIds: [1, 2],
      category: 'custom',
      metric: 'kda',
      axisMode: 'timeline',
      valueMode: 'cumulative',
      locale: 'en-GB',
      offLanLabel: 'Off LAN',
      winShort: 'W',
      lossShort: 'L',
    })
    expect(kda.matchCount).toBe(2)
    const alice = kda.series.find((s) => s.username === 'Alice')!
    // Match 10: (10+6)/2 = 8.0 ; Match 12 cumulative: (24+12)/4 = 9.0
    expect(alice.points.map((p) => p.value)).toEqual([8, 9])

    const dmgPerMatch = buildLolCurves({
      matches: lolMatches,
      events,
      selectedEventIds: [1],
      category: null,
      metric: 'damage',
      axisMode: 'timeline',
      valueMode: 'perMatch',
      locale: 'en-GB',
      offLanLabel: 'Off LAN',
      winShort: 'W',
      lossShort: 'L',
    })
    const bob = dmgPerMatch.series.find((s) => s.username === 'Bob')!
    expect(bob.points.map((p) => p.value)).toEqual([12000, null])
  })

  it('compares LANs side by side in byEvent mode', () => {
    const byLan = buildLolCurves({
      matches: lolMatches,
      events,
      selectedEventIds: [],
      category: null,
      metric: 'damage',
      axisMode: 'byEvent',
      valueMode: 'cumulative',
      locale: 'fr-FR',
      offLanLabel: 'Hors LAN',
      winShort: 'V',
      lossShort: 'D',
    })
    expect(byLan.labels).toEqual(['LAN 2026 #1', 'LAN 2026 #2'])
    const alice = byLan.series.find((s) => s.username === 'Alice')!
    expect(alice.points.map((p) => p.value)).toEqual([20000, 38000])
  })

  it('lists only events that actually have matches and filters scope cleanly', () => {
    expect(eventsWithMatches(lolMatches, events).map((e) => e.id)).toEqual([1, 2])
    expect(filterByEventScope(lolMatches, [2])).toHaveLength(1)
  })
})

describe('statsCurves — Tracked games', () => {
  const cs2: TrackedGameInfo = {
    key: 'cs2',
    name: 'Counter-Strike 2',
    enabled: true,
    identity: 'steam',
    regions: [],
    categories: [],
    sort: 'win_rate',
    catalog_game_id: 9,
    stats: [
      { key: 'kills', kind: 'int', total: true, record: true },
      { key: 'damage', kind: 'int', total: false, record: true },
    ],
  }

  const tracked: TrackingMatch[] = [
    {
      id: 1,
      event_id: 1,
      category: null,
      mode: 'competitive',
      map: 'de_dust2',
      duration_s: 2400,
      private: false,
      played_at: '2026-03-01T18:00:00',
      submitted_by: 'Alice',
      players: [
        { user_id: 1, username: 'Alice', player_name: 'Alice', team: 1, result: 'win', stats: { kills: 22, damage: 2600 }, pick: null, pick_info: null },
      ],
    },
    {
      id: 2,
      event_id: 2,
      category: null,
      mode: 'competitive',
      map: 'de_mirage',
      duration_s: 2100,
      private: false,
      played_at: '2026-10-11T18:00:00',
      submitted_by: 'Alice',
      players: [
        { user_id: 1, username: 'Alice', player_name: 'Alice', team: 1, result: 'loss', stats: { kills: 14, damage: 1800 }, pick: null, pick_info: null },
      ],
    },
  ]

  it('builds winrate, cumulative games and custom numeric stat curves for any tracked game', () => {
    const wr = buildTrackedCurves({
      game: cs2,
      matches: tracked,
      events,
      selectedEventIds: [],
      metric: 'winRate',
      axisMode: 'timeline',
      valueMode: 'cumulative',
      locale: 'fr-FR',
      offLanLabel: 'Hors LAN',
      winShort: 'V',
      lossShort: 'D',
    })
    expect(wr.series[0].points.map((p) => p.value)).toEqual([100, 50])

    const dmg = buildTrackedCurves({
      game: cs2,
      matches: tracked,
      events,
      selectedEventIds: [],
      metric: 'damage',
      axisMode: 'timeline',
      valueMode: 'cumulative',
      locale: 'fr-FR',
      offLanLabel: 'Hors LAN',
      winShort: 'V',
      lossShort: 'D',
    })
    expect(dmg.series[0].points.map((p) => p.value)).toEqual([2600, 2200])
  })
})
