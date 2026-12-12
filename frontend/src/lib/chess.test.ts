import { describe, expect, it } from 'vitest'
import {
  START_FEN, applyMove, displayOrder, isLightSquare, kingIndex, lostPieces, movePairs, movesFrom, parseFen,
  remainingParts, squareIndex, squareName,
} from './chess'

// The board only draws what the server sends (backend duels.py is the
// referee): a FEN to read, legal moves to offer, pieces to count.

describe('parseFen', () => {
  it('reads the starting position, a8 first', () => {
    const board = parseFen(START_FEN)
    expect(board).toHaveLength(64)
    expect(board[0]).toEqual({ color: 'b', type: 'r' }) // a8
    expect(board[4]).toEqual({ color: 'b', type: 'k' }) // e8
    expect(board[60]).toEqual({ color: 'w', type: 'k' }) // e1
    expect(board[63]).toEqual({ color: 'w', type: 'r' }) // h1
    expect(board.slice(16, 48).every((s) => s === null)).toBe(true)
  })

  it('falls back to the starting position, and never returns a short board', () => {
    expect(parseFen(null)).toEqual(parseFen(START_FEN))
    expect(parseFen('8/8')).toHaveLength(64)
    expect(parseFen('rnbqkbnr/pppppppp/9/x7/8/8/8/8 w - - 0 1')).toHaveLength(64)
  })
})

describe('squares', () => {
  it('names them and finds them back', () => {
    expect(squareName(0)).toBe('a8')
    expect(squareName(63)).toBe('h1')
    expect(squareName(36)).toBe('e4')
    for (let i = 0; i < 64; i++) expect(squareIndex(squareName(i))).toBe(i)
  })

  it('knows a8 and h1 are light, a1 is dark', () => {
    expect(isLightSquare(squareIndex('a8'))).toBe(true)
    expect(isLightSquare(squareIndex('h1'))).toBe(true)
    expect(isLightSquare(squareIndex('a1'))).toBe(false)
  })

  it('turns the board round for Black', () => {
    expect(displayOrder('white')[0]).toBe(0)
    expect(displayOrder('black')[0]).toBe(63) // h1 in the top-left corner
    expect(displayOrder('black')).toHaveLength(64)
  })
})

describe('movesFrom', () => {
  it('groups the legal moves of a piece by destination', () => {
    const legal = ['e2e3', 'e2e4', 'g1f3', 'g1h3']
    expect([...movesFrom(legal, 'e2').keys()]).toEqual(['e3', 'e4'])
    expect(movesFrom(legal, 'a2').size).toBe(0)
  })

  it('keeps every promotion of the same step together', () => {
    const moves = movesFrom(['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n', 'a7b8q'], 'a7')
    expect(moves.get('a8')).toEqual(['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n'])
    expect(moves.get('b8')).toEqual(['a7b8q'])
  })
})

describe('kingIndex', () => {
  it('finds each king', () => {
    const board = parseFen('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1')
    expect(squareName(kingIndex(board, 'w'))).toBe('e1')
    expect(squareName(kingIndex(board, 'b'))).toBe('e8')
  })
})

describe('lostPieces', () => {
  it('is empty at the start', () => {
    expect(lostPieces(parseFen(START_FEN))).toEqual({ w: [], b: [] })
  })

  it('lists what is off the board, best first', () => {
    // Black lost the queen and two pawns, White a knight.
    const board = parseFen('rnb1kbnr/pppppp2/8/8/8/8/PPPPPPPP/R1BQKBNR w KQkq - 0 1')
    expect(lostPieces(board)).toEqual({ w: ['n'], b: ['q', 'p', 'p'] })
  })

  it('does not count a promoted pawn as lost', () => {
    // White has two queens and seven pawns, and is a rook short: one piece lost.
    const board = parseFen('4k3/8/8/8/8/8/PPPPPPP1/1NBQKBNQ w - - 0 1')
    expect(lostPieces(board).w).toEqual(['r', 'r'])
    const whole = parseFen('4k3/8/8/8/8/8/PPPPPPP1/RNBQKBNQ w - - 0 1')
    expect(lostPieces(whole).w).toEqual(['r'])
  })
})

describe('movePairs', () => {
  it('numbers the moves two by two', () => {
    expect(movePairs(['e4', 'e5', 'Nf3'])).toEqual([[1, 'e4', 'e5'], [2, 'Nf3', undefined]])
    expect(movePairs([])).toEqual([])
  })
})

describe('remainingParts', () => {
  it('splits a delay, and never goes negative', () => {
    expect(remainingParts((2 * 1440 + 4 * 60 + 5) * 60_000)).toEqual({ days: 2, hours: 4, minutes: 5 })
    expect(remainingParts(59_000)).toEqual({ days: 0, hours: 0, minutes: 0 })
    expect(remainingParts(-5_000)).toEqual({ days: 0, hours: 0, minutes: 0 })
  })
})

describe('applyMove', () => {
  const at = (fen: string, square: string) => parseFen(fen)[squareIndex(square)]
  const after = (fen: string, uci: string) => applyMove(parseFen(fen), uci)

  it('moves a piece and takes what stood on its square', () => {
    const board = after('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', 'e4d5')
    expect(board[squareIndex('d5')]).toEqual({ color: 'w', type: 'p' })
    expect(board[squareIndex('e4')]).toBeNull()
    expect(board.filter(Boolean)).toHaveLength(3)
  })

  it('brings the rook across when the king castles, on either side', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'
    const short = after(fen, 'e1g1')
    expect(short[squareIndex('g1')]).toEqual({ color: 'w', type: 'k' })
    expect(short[squareIndex('f1')]).toEqual({ color: 'w', type: 'r' })
    expect(short[squareIndex('h1')]).toBeNull()
    const long = after(fen, 'e8c8')
    expect(long[squareIndex('d8')]).toEqual({ color: 'b', type: 'r' })
    expect(long[squareIndex('a8')]).toBeNull()
  })

  it('takes en passant, and promotes to the piece named', () => {
    const passant = after('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6')
    expect(passant[squareIndex('d6')]).toEqual({ color: 'w', type: 'p' })
    expect(passant[squareIndex('d5')]).toBeNull()
    const promoted = after('8/P7/8/8/8/8/8/k6K w - - 0 1', 'a7a8n')
    expect(promoted[squareIndex('a8')]).toEqual({ color: 'w', type: 'n' })
    expect(at('8/P7/8/8/8/8/8/k6K w - - 0 1', 'a7')).toEqual({ color: 'w', type: 'p' }) // not changed in place
  })

  it('leaves the board as it is for a square without a piece', () => {
    const board = parseFen(START_FEN)
    expect(applyMove(board, 'e4e5')).toBe(board)
  })
})
