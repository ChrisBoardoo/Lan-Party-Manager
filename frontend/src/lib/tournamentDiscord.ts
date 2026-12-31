import type { RoundRobinStanding, Team, Tournament, User } from '../types'
import { sortTeamMembers } from './hallOfFame'

export interface DiscordSummaryLabels {
  formatLabel: string
  ptsUnit: string
  firstPlaceShort: string
  wShort: string
  dShort: string
  lShort: string
}

interface PodiumLine {
  rank: number
  team: Team
  detail?: string
}

function teamMembersInline(
  team: Team,
  usersById?: ReadonlyMap<number, Pick<User, 'id' | 'username' | 'avatar_url'>>,
): string {
  const sorted = sortTeamMembers(team.members, usersById)
  if (sorted.length === 0) return ''
  // In solo tournaments where team_name matches the sole player, skip redundant parens.
  if (sorted.length === 1 && sorted[0].displayName.toLowerCase() === team.team_name.trim().toLowerCase()) {
    return ''
  }
  return ` (${sorted.map((m) => m.displayName).join(', ')})`
}

function rankMedal(rank: number): string {
  if (rank === 1) return '🥇'
  if (rank === 2) return '🥈'
  if (rank === 3) return '🥉'
  return `#${rank}`
}

function computeBracketPodium(tournament: Tournament): PodiumLine[] {
  const byId = new Map(tournament.teams.map((tm) => [tm.id, tm]))
  const done = tournament.matches.filter((m) => m.status === 'completed' && m.winner_id != null)
  if (done.length === 0) return []

  // Final match: prefer grand_final_reset -> grand_final -> highest round knockout/final match.
  const gfReset = done.find((m) => m.stage === 'grand_final_reset')
  const gf = done.find((m) => m.stage === 'grand_final')
  const nonThird = done.filter((m) => m.stage !== 'third_place' && m.stage !== 'loser' && m.stage !== 'group')
  const finalMatch =
    gfReset
    ?? gf
    ?? [...nonThird].sort((a, b) => b.round_number - a.round_number || b.match_number - a.match_number)[0]

  if (!finalMatch || finalMatch.winner_id == null) return []

  const lines: PodiumLine[] = []
  const placed = new Set<number>()
  const pushTeam = (rank: number, teamId: number | null) => {
    if (teamId == null || placed.has(teamId)) return
    const tm = byId.get(teamId)
    if (!tm) return
    placed.add(teamId)
    lines.push({ rank, team: tm })
  }

  const loserOf = (m: typeof finalMatch) =>
    m.winner_id === m.team_a_id ? m.team_b_id : m.team_a_id

  pushTeam(1, finalMatch.winner_id)
  pushTeam(2, loserOf(finalMatch))

  // 3rd place: explicit third_place match winner, else loser-bracket final loser, else semifinal losers.
  const thirdMatch = done.find((m) => m.stage === 'third_place')
  if (thirdMatch?.winner_id != null) {
    pushTeam(3, thirdMatch.winner_id)
  } else if (tournament.bracket_type === 'double_elimination') {
    const lbFinal = [...done.filter((m) => m.stage === 'loser')].sort(
      (a, b) => b.round_number - a.round_number,
    )[0]
    if (lbFinal) pushTeam(3, loserOf(lbFinal))
  } else {
    const semis = nonThird.filter((m) => m.round_number === finalMatch.round_number - 1)
    for (const semi of semis) {
      pushTeam(3, loserOf(semi))
    }
  }

  return lines
}

function computeFfaPodium(tournament: Tournament, labels: DiscordSummaryLabels): PodiumLine[] {
  const results = tournament.ffa_results ?? []
  if (results.length === 0) return []
  const totals = new Map<number, { points: number; wins: number }>()
  for (const tm of tournament.teams) totals.set(tm.id, { points: 0, wins: 0 })
  for (const r of results) {
    const cur = totals.get(r.team_id) ?? { points: 0, wins: 0 }
    cur.points += r.points
    if (r.placement === 1) cur.wins += 1
    totals.set(r.team_id, cur)
  }
  const ranked = [...tournament.teams]
    .map((tm) => ({ team: tm, ...(totals.get(tm.id) ?? { points: 0, wins: 0 }) }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.team.id - b.team.id)

  return ranked.map((row, idx) => ({
    rank: idx + 1,
    team: row.team,
    detail:
      row.wins > 0
        ? `${row.points} ${labels.ptsUnit} · ${row.wins}${labels.firstPlaceShort}`
        : `${row.points} ${labels.ptsUnit}`,
  }))
}

function computeStandingsPodium(
  tournament: Tournament,
  standings: RoundRobinStanding[],
  labels: DiscordSummaryLabels,
): PodiumLine[] {
  const byId = new Map(tournament.teams.map((tm) => [tm.id, tm]))
  if (standings.length > 0) {
    return standings.map((row, idx) => {
      const team = byId.get(row.team_id) ?? {
        id: row.team_id,
        team_name: row.team_name,
        score: row.points,
        color: row.color,
        seed: row.seed,
        members: [],
      }
      const record =
        row.draws > 0
          ? `${row.wins}${labels.wShort}-${row.draws}${labels.dShort}-${row.losses}${labels.lShort}`
          : `${row.wins}${labels.wShort}-${row.losses}${labels.lShort}`
      return {
        rank: idx + 1,
        team,
        detail: `${record} · ${row.points} ${labels.ptsUnit}`,
      }
    })
  }

  // Fallback if standings haven't loaded yet: aggregate completed matches locally.
  const stats = new Map<number, { w: number; d: number; l: number; pts: number }>()
  for (const tm of tournament.teams) stats.set(tm.id, { w: 0, d: 0, l: 0, pts: 0 })
  for (const m of tournament.matches) {
    if (m.status !== 'completed' || m.team_a_id == null || m.team_b_id == null) continue
    const a = stats.get(m.team_a_id)
    const b = stats.get(m.team_b_id)
    if (!a || !b) continue
    if (m.winner_id == null) {
      a.d += 1
      b.d += 1
      a.pts += 1
      b.pts += 1
    } else if (m.winner_id === m.team_a_id) {
      a.w += 1
      a.pts += 3
      b.l += 1
    } else {
      b.w += 1
      b.pts += 3
      a.l += 1
    }
  }
  return [...tournament.teams]
    .map((tm) => ({ team: tm, ...(stats.get(tm.id) ?? { w: 0, d: 0, l: 0, pts: 0 }) }))
    .sort((a, b) => b.pts - a.pts || b.w - a.w || a.team.id - b.team.id)
    .map((row, idx) => ({
      rank: idx + 1,
      team: row.team,
      detail: `${row.w}${labels.wShort}-${row.l}${labels.lShort} · ${row.pts} ${labels.ptsUnit}`,
    }))
}

/**
 * Formats a clean, Discord-ready Markdown summary of a tournament's results
 * (podium / standings + alphabetically sorted team rosters) across all 6 formats.
 */
export function formatTournamentDiscordSummary(
  tournament: Tournament,
  standings: RoundRobinStanding[],
  labels: DiscordSummaryLabels,
  usersById?: ReadonlyMap<number, Pick<User, 'id' | 'username' | 'avatar_url'>>,
): string {
  const header = `🏆 **${tournament.game_name}** — ${labels.formatLabel}`
  let lines: PodiumLine[] = []

  if (tournament.bracket_type === 'ffa_points') {
    lines = computeFfaPodium(tournament, labels)
  } else if (tournament.bracket_type === 'round_robin' || tournament.bracket_type === 'swiss') {
    lines = computeStandingsPodium(tournament, standings, labels)
  } else {
    lines = computeBracketPodium(tournament)
  }

  if (lines.length === 0) return header

  const body = lines.map((line) => {
    const members = teamMembersInline(line.team, usersById)
    const suffix = line.detail ? ` — ${line.detail}` : ''
    return `${rankMedal(line.rank)} **${line.team.team_name}**${members}${suffix}`
  })

  return [header, ...body].join('\n')
}
