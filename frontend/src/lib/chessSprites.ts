// The pieces of the duel board as things that last from one position to the
// next, so a move can slide a piece instead of redrawing it on its new square
// (ChessBoard.tsx). Each position arrives whole (a FEN from the server, or the
// move just played): this works out which piece went where.

import { squareIndex, type Board, type Piece } from './chess'

export interface Sprite {
  /** Stable across positions: the key the board draws it under. */
  id: number
  piece: Piece
  /** Its square, 0 = a8 … 63 = h1 (FEN order). */
  index: number
  /** Taken: it fades out where it stood, then goes. */
  leaving?: boolean
}

export interface Reconciled {
  sprites: Sprite[]
  /** Something moved: the board plays the sound. */
  moved: boolean
  /** The square of a piece just taken, for the little burst. */
  captured: number | null
}

const same = (a: Piece | null, b: Piece) => a !== null && a.color === b.color && a.type === b.type
const distance = (a: number, b: number) =>
  Math.max(Math.abs((a % 8) - (b % 8)), Math.abs(Math.floor(a / 8) - Math.floor(b / 8)))

/** The sprites of `board`, keeping the ids of `previous` wherever a piece can
 *  be followed. `move` (the last move, "e2e4") says who moved when the
 *  position alone can't: the pawn that promotes, the rook that castles. Any
 *  other change matches each new piece with the nearest one of its kind;
 *  what is left over leaves, and what has no match appears. `nextId` hands out
 *  ids for the pieces that appear. */
export function reconcile(previous: Sprite[], board: Board, move: string | null, nextId: () => number): Reconciled {
  const live = previous.filter((s) => !s.leaving)
  const used = new Set<number>()
  const placed = new Map<number, Sprite>()
  const put = (s: Sprite, index: number, piece: Piece) => {
    used.add(s.id)
    placed.set(index, { id: s.id, piece, index })
  }

  if (live.length > 0 && move && move.length >= 4) {
    const from = squareIndex(move.slice(0, 2))
    const to = squareIndex(move.slice(2, 4))
    const mover = live.find((s) => s.index === from)
    const landed = board[to]
    if (mover && landed && landed.color === mover.piece.color
      && (landed.type === mover.piece.type || (mover.piece.type === 'p' && move.length === 5))) {
      put(mover, to, landed)
      const fileStep = (to % 8) - (from % 8)
      if (mover.piece.type === 'k' && Math.abs(fileStep) === 2) {
        const rookFrom = fileStep > 0 ? from + 3 : from - 4
        const rookTo = from + Math.sign(fileStep)
        const rook = live.find((s) => s.index === rookFrom && s.piece.type === 'r')
        if (rook && same(board[rookTo], rook.piece)) put(rook, rookTo, rook.piece)
      }
    }
  }
  // What hasn't moved.
  for (const s of live) {
    if (!used.has(s.id) && !placed.has(s.index) && same(board[s.index], s.piece)) put(s, s.index, s.piece)
  }
  // What moved without a word: the nearest piece of its kind that is gone from its square.
  board.forEach((piece, index) => {
    if (!piece || placed.has(index)) return
    let best: Sprite | null = null
    for (const s of live) {
      if (used.has(s.id) || !same(piece, s.piece)) continue
      if (!best || distance(s.index, index) < distance(best.index, index)) best = s
    }
    if (best) put(best, index, piece)
    else placed.set(index, { id: nextId(), piece, index })
  })

  const leaving = live.filter((s) => !used.has(s.id)).map((s) => ({ ...s, leaving: true }))
  const moved = live.some((s) => used.has(s.id) && placed.get(s.index)?.id !== s.id)
  const mover = move ? board[squareIndex(move.slice(2, 4))] : null
  const taken = mover ? leaving.find((s) => s.piece.color !== mover.color) : undefined
  return {
    // Pieces still fading from an earlier move stay until the board drops them.
    sprites: [...previous.filter((s) => s.leaving), ...leaving, ...placed.values()],
    moved,
    captured: moved && taken ? taken.index : null,
  }
}
