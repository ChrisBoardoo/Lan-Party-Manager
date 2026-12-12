// The game against the computer, kept on the device it is played on: a reload
// or a closed tab resumes it where it stopped (the server only learns the moves
// when the game ends). One game per member and per device, a few kilobytes at
// most (MAX_PLY moves of five characters).

import type { BotEnd, DuelSide } from '../../types'
import { MAX_PLY } from './rules'

export interface SavedBotGame {
  /** The server's game id (POST /api/duels/bot/start). */
  id: number
  botElo: number
  /** The member's colour. */
  color: DuelSide
  /** UCI moves from the starting position. */
  moves: string[]
  /** Set once the game is over on this device, until the server has the result. */
  end?: BotEnd
}

const ENDS: readonly string[] = [
  'checkmate', 'stalemate', 'insufficient_material', 'repetition', 'fifty_moves', 'move_limit', 'resignation',
]
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/

const key = (userId: number) => `lpm.chess.bot.${userId}`

/** The saved game, or null when there is none or it doesn't read as one. */
export function loadSavedGame(userId: number): SavedBotGame | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(key(userId))
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<SavedBotGame>
    if (
      !Number.isInteger(v.id) || !Number.isInteger(v.botElo)
      || (v.color !== 'white' && v.color !== 'black')
      || !Array.isArray(v.moves) || v.moves.length > MAX_PLY
      || !v.moves.every((m) => typeof m === 'string' && UCI.test(m))
      || (v.end !== undefined && !ENDS.includes(v.end))
    ) return null
    return { id: v.id!, botElo: v.botElo!, color: v.color, moves: v.moves, ...(v.end ? { end: v.end } : {}) }
  } catch {
    return null
  }
}

export function saveGame(userId: number, game: SavedBotGame): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify(game))
  } catch {
    // Private mode or a full storage: the game goes on, it just won't survive a reload.
  }
}

export function clearSavedGame(userId: number): void {
  try {
    localStorage.removeItem(key(userId))
  } catch {
    // Nothing kept, nothing to clear.
  }
}
