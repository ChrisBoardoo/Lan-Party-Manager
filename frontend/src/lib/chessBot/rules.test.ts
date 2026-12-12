import { describe, expect, it } from 'vitest'
import { Position, START_FEN, uciOf } from './rules'

// Ported from CrossWax's prototype tests (engine.test.cjs), with the endings
// changed to match the server (duels._outcome): repetition and fifty moves end
// the game by themselves.

function perft(pos: Position, depth: number): number {
  if (!depth) return 1
  let n = 0
  for (const m of pos.legalMoves()) {
    const snap = pos.make(m)
    n += perft(pos, depth - 1)
    pos.unmake(snap)
  }
  return n
}

describe('move generation (perft)', () => {
  it('starting position, depths 1 to 3', () => {
    const pos = new Position()
    expect([1, 2, 3].map((d) => perft(pos, d))).toEqual([20, 400, 8902])
  })

  it('Kiwipete: castling, pins, promotions, en passant', () => {
    const pos = new Position('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1')
    expect([1, 2, 3].map((d) => perft(pos, d))).toEqual([48, 2039, 97862])
  })

  it('an ending with en-passant captures', () => {
    expect(perft(new Position('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 4)).toBe(43238)
  })

  it('promotions with captures and checks (position 4)', () => {
    const pos = new Position('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1')
    expect([1, 2, 3].map((d) => perft(pos, d))).toEqual([6, 264, 9467])
  })

  it('leaves the position as it found it', () => {
    const pos = new Position()
    perft(pos, 3)
    expect(pos.fen()).toBe(START_FEN)
  })
})

describe('playing moves', () => {
  it("fool's mate, in SAN, then undone to the start", () => {
    const pos = new Position()
    for (const m of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) expect(pos.play(m)).not.toBeNull()
    expect(pos.played.map((p) => p.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#'])
    expect(pos.status()).toMatchObject({ over: true, reason: 'checkmate', winner: -1 })
    while (pos.undo());
    expect(pos.fen()).toBe(START_FEN)
    expect(pos.keys).toHaveLength(1)
  })

  it('refuses an illegal move', () => {
    const pos = new Position()
    expect(pos.play('e2e5')).toBeNull()
    expect(pos.played).toHaveLength(0)
  })

  it('offers four promotions', () => {
    const pos = new Position('7k/P7/8/8/8/8/8/7K w - - 0 1')
    expect(pos.legalMoves().filter((m) => m.promotion)).toHaveLength(4)
    expect(pos.play('a7a8n')?.san).toBe('a8=N')
    expect(pos.board[112]).toBe(2)
  })

  it('forbids an en-passant capture that exposes the king', () => {
    const pos = new Position('k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1')
    expect(pos.legalMoves().some((m) => m.ep)).toBe(false)
    expect(pos.key().endsWith(' -')).toBe(true)
  })

  it('forbids castling through check', () => {
    const pos = new Position('k4r2/8/8/8/8/8/8/4K2R w K - 0 1')
    expect(pos.legalMoves().some((m) => m.castle)).toBe(false)
  })

  it('castles queenside and restores the rights on undo', () => {
    const pos = new Position('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
    const fen = pos.fen()
    expect(pos.play('e1c1')?.san).toBe('O-O-O')
    expect(pos.board[3]).toBe(4)
    expect(pos.board[0]).toBe(0)
    pos.undo()
    expect(pos.fen()).toBe(fen)
  })

  it('disambiguates two knights that reach the same square', () => {
    const pos = new Position('7k/8/8/8/8/8/8/1N3N1K w - - 0 1')
    expect(pos.play('b1d2')?.san).toBe('Nbd2')
  })

  it('every legal move round-trips through its UCI', () => {
    const pos = new Position('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1')
    for (const m of pos.legalMoves()) {
      expect(pos.play(uciOf(m))).not.toBeNull()
      pos.undo()
    }
  })
})

describe('endings, as the server sees them', () => {
  it('threefold repetition ends the game', () => {
    const pos = new Position()
    for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8']) pos.play(m)
    expect(pos.status().over).toBe(false)
    for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8']) pos.play(m)
    expect(pos.status()).toMatchObject({ over: true, reason: 'repetition', winner: 0 })
  })

  it('stalemate', () => {
    expect(new Position('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status()).toMatchObject({ over: true, reason: 'stalemate' })
  })

  it('insufficient material, as python-chess counts it', () => {
    expect(new Position('7k/8/8/8/8/8/8/K7 w - - 0 1').insufficient()).toBe(true)
    expect(new Position('7k/8/8/8/8/8/8/KN6 w - - 0 1').insufficient()).toBe(true)
    expect(new Position('7k/8/8/8/8/8/8/KNN5 w - - 0 1').insufficient()).toBe(false)
    expect(new Position('6bk/8/8/8/8/8/8/KB6 w - - 0 1').insufficient()).toBe(true)
    expect(new Position('5b1k/8/8/8/8/8/8/KB6 w - - 0 1').insufficient()).toBe(false)
  })

  it('fifty moves end the game', () => {
    expect(new Position('7k/8/8/8/8/8/8/KR6 w - - 99 51').status().over).toBe(false)
    expect(new Position('7k/8/8/8/8/8/8/KR6 w - - 100 51').status()).toMatchObject({ over: true, reason: 'fifty_moves' })
  })

  it('a game in progress reports check', () => {
    const pos = new Position()
    for (const m of ['e2e4', 'f7f6', 'd1h5']) pos.play(m)
    expect(pos.status()).toEqual({ over: false, check: true })
  })
})

describe('hash', () => {
  it('is the same for the same position reached two ways', () => {
    const a = new Position()
    for (const m of ['g1f3', 'g8f6', 'b1c3']) a.play(m)
    const b = new Position()
    for (const m of ['b1c3', 'g8f6', 'g1f3']) b.play(m)
    expect(a.hash()).toBe(b.hash())
    expect(a.hash()).not.toBe(new Position().hash())
  })

  it('lists the earlier positions', () => {
    const pos = new Position()
    const start = pos.hash()
    pos.play('e2e4')
    expect(pos.pastHashes()).toEqual([start])
  })
})
