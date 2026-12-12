// The ladder of bots after a game (plan md/2.features/duels/ia_locale.md § 3):
// up after a win, down after a loss, the same bot again after a draw, and the
// first game against the server's starting bot. The levels come from the
// server (GET /api/duels/bot/me), so its bounds are the only ones.

import type { BotResult } from '../../types'

export type LadderKind = 'start' | 'up' | 'down' | 'again' | 'retry'

export interface LadderChoice {
  kind: LadderKind
  botElo: number
  /** The button the ladder suggests. */
  primary: boolean
}

/** What to offer after `last` (null: no game finished yet). */
export function ladderChoices(
  last: { bot_elo: number; result: BotResult | null } | null,
  levels: number[],
  start: number,
): LadderChoice[] {
  if (!last || last.result === null || !levels.includes(last.bot_elo)) {
    return [{ kind: 'start', botElo: levels.includes(start) ? start : levels[0], primary: true }]
  }
  const at = levels.indexOf(last.bot_elo)
  const up = levels[at + 1]
  const down = levels[at - 1]
  const same = last.bot_elo
  const choices: LadderChoice[] = []
  if (last.result === 'win') {
    if (up !== undefined) choices.push({ kind: 'up', botElo: up, primary: true })
    choices.push({ kind: 'again', botElo: same, primary: up === undefined })
  } else if (last.result === 'loss') {
    if (down !== undefined) choices.push({ kind: 'down', botElo: down, primary: true })
    choices.push({ kind: 'retry', botElo: same, primary: down === undefined })
  } else {
    choices.push({ kind: 'again', botElo: same, primary: true })
    if (up !== undefined) choices.push({ kind: 'up', botElo: up, primary: false })
    if (down !== undefined) choices.push({ kind: 'down', botElo: down, primary: false })
  }
  return choices
}

/** "+25" / "−15" / "±0": a change of Elo, with a real minus sign. */
export function signed(points: number): string {
  if (points > 0) return `+${points}`
  if (points < 0) return `−${-points}`
  return '±0'
}
