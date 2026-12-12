// The computer thinks here, off the page's thread: a search never freezes the
// board. One request at a time: the page sends the game's moves and the bot's
// Elo, the worker answers with the move. It keeps nothing between requests,
// and the page terminates it when the game screen closes.

import { Position } from './rules'
import { chooseMove, type Choice } from './engine'
import { profileFor } from './profile'

export interface BotRequest {
  /** Echoed back, so the page can drop an answer to a game it has left. */
  id: number
  /** UCI moves from the starting position. */
  moves: string[]
  elo: number
}

export type BotReply = { id: number; choice: Choice } | { id: number; error: string }

/** A safety net for slow phones; the node budget normally stops the search first. */
const MAX_THINK_MS = 2500

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<BotRequest>) => void) | null
  postMessage: (reply: BotReply) => void
}

scope.onmessage = (e) => {
  const { id, moves, elo } = e.data
  try {
    const pos = new Position()
    for (const uci of moves) {
      if (!pos.play(uci)) throw new Error(`illegal move ${uci}`)
    }
    scope.postMessage({ id, choice: chooseMove(pos, profileFor(elo), { deadline: Date.now() + MAX_THINK_MS }) })
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
