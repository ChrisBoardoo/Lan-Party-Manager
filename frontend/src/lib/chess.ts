// Reading a chess position, for display only. The server is the referee
// (backend duels.py, python-chess): it sends the position as a FEN and the
// legal moves of the player to move, so nothing here knows the rules.

export type PieceColor = 'w' | 'b'
export type PieceType = 'k' | 'q' | 'r' | 'b' | 'n' | 'p'

export interface Piece {
  color: PieceColor
  type: PieceType
}

/** 64 squares in FEN order: a8 first, h1 last. */
export type Board = (Piece | null)[]

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

const FILES = 'abcdefgh'
const TYPES = 'kqrbnp'

export function parseFen(fen: string | null | undefined): Board {
  const board: Board = []
  for (const ch of (fen || START_FEN).split(' ')[0]) {
    if (ch === '/') continue
    if (ch >= '1' && ch <= '8') {
      for (let i = 0; i < Number(ch); i++) board.push(null)
    } else {
      const lower = ch.toLowerCase()
      // An unknown letter still takes its square, so the rest stays aligned.
      board.push(TYPES.includes(lower) ? { color: ch === lower ? 'b' : 'w', type: lower as PieceType } : null)
    }
  }
  while (board.length < 64) board.push(null)
  return board.slice(0, 64)
}

export const squareName = (index: number): string => `${FILES[index % 8]}${8 - Math.floor(index / 8)}`

export const squareIndex = (name: string): number => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0])

/** a8 is a light square. */
export const isLightSquare = (index: number): boolean => (Math.floor(index / 8) + (index % 8)) % 2 === 0

/** Board indices in the order they are drawn: White at the bottom, or the
 *  board turned round for Black. */
export function displayOrder(orientation: 'white' | 'black'): number[] {
  const order = Array.from({ length: 64 }, (_, i) => i)
  return orientation === 'white' ? order : order.reverse()
}

/** The legal moves that leave `from`, by destination. A destination holds
 *  several moves when the pawn promotes ("e7e8q", "e7e8n"…). */
export function movesFrom(legal: string[], from: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const uci of legal) {
    if (uci.slice(0, 2) !== from) continue
    const to = uci.slice(2, 4)
    out.set(to, [...(out.get(to) ?? []), uci])
  }
  return out
}

export function kingIndex(board: Board, color: PieceColor): number {
  return board.findIndex((p) => p !== null && p.type === 'k' && p.color === color)
}

/** The position after a move the server listed, to show it while the server
 *  records it. Mechanics only, no rule: the move is known to be legal. A king
 *  stepping two files castles (its rook comes across), a pawn stepping
 *  diagonally onto an empty square takes en passant, a fifth letter promotes. */
export function applyMove(board: Board, uci: string): Board {
  const from = squareIndex(uci.slice(0, 2))
  const to = squareIndex(uci.slice(2, 4))
  const piece = board[from]
  if (!piece || from < 0 || to < 0) return board
  const next = board.slice()
  const fileStep = (to % 8) - (from % 8)
  if (piece.type === 'k' && Math.abs(fileStep) === 2) {
    const rookFrom = fileStep > 0 ? from + 3 : from - 4
    next[from + Math.sign(fileStep)] = next[rookFrom]
    next[rookFrom] = null
  }
  if (piece.type === 'p' && fileStep !== 0 && !board[to]) {
    next[from + fileStep] = null // the pawn taken en passant sits beside the one taking
  }
  const promotion = uci[4] as PieceType | undefined
  next[to] = promotion && TYPES.includes(promotion) ? { color: piece.color, type: promotion } : piece
  next[from] = null
  return next
}

const INITIAL: Record<Exclude<PieceType, 'k'>, number> = { q: 1, r: 2, b: 2, n: 2, p: 8 }
const CAPTURE_ORDER: Exclude<PieceType, 'k'>[] = ['q', 'r', 'b', 'n', 'p']

/** The pieces of each colour that are off the board, best first. A promoted
 *  pawn isn't a lost one: a second queen accounts for one missing pawn. */
export function lostPieces(board: Board): Record<PieceColor, PieceType[]> {
  const out: Record<PieceColor, PieceType[]> = { w: [], b: [] }
  for (const color of ['w', 'b'] as PieceColor[]) {
    const count = (type: PieceType) => board.filter((p) => p !== null && p.color === color && p.type === type).length
    let promoted = 0
    for (const type of CAPTURE_ORDER) {
      if (type !== 'p') promoted += Math.max(0, count(type) - INITIAL[type])
    }
    for (const type of CAPTURE_ORDER) {
      const missing = type === 'p' ? INITIAL.p - count('p') - promoted : INITIAL[type] - count(type)
      for (let i = 0; i < Math.max(0, missing); i++) out[color].push(type)
    }
  }
  return out
}

/** Moves as numbered pairs for the move list: [1, "e4", "e5"], [2, "Nf3", undefined]. */
export function movePairs(sans: string[]): [number, string, string | undefined][] {
  const out: [number, string, string | undefined][] = []
  for (let i = 0; i < sans.length; i += 2) out.push([i / 2 + 1, sans[i], sans[i + 1]])
  return out
}

/** What is left of a delay, as the three numbers a label needs. */
export function remainingParts(ms: number): { days: number; hours: number; minutes: number } {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 }
}
