import { describe, expect, it } from 'vitest'
import { START_FEN, parseFen, squareIndex } from './chess'
import { reconcile, type Sprite } from './chessSprites'

// A piece keeps its id from one position to the next, so the board can slide
// it: that is all the duel board's motion rests on.

const ids = () => {
  let n = 0
  return () => ++n
}
const start = (fen: string, nextId: () => number) => reconcile([], parseFen(fen), null, nextId).sprites
const on = (sprites: Sprite[], square: string) => sprites.find((s) => !s.leaving && s.index === squareIndex(square))

describe('reconcile', () => {
  it('gives every piece of a first position its own id, with nothing moving', () => {
    const r = reconcile([], parseFen(START_FEN), null, ids())
    expect(r.sprites).toHaveLength(32)
    expect(new Set(r.sprites.map((s) => s.id)).size).toBe(32)
    expect(r.moved).toBe(false)
    expect(r.captured).toBeNull()
  })

  it('follows the piece that moved', () => {
    const next = ids()
    const before = start(START_FEN, next)
    const pawn = on(before, 'e2')!
    const r = reconcile(before, parseFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'), 'e2e4', next)
    expect(on(r.sprites, 'e4')!.id).toBe(pawn.id)
    expect(on(r.sprites, 'e2')).toBeUndefined()
    expect(r.sprites).toHaveLength(32)
    expect(r.moved).toBe(true)
    // Every other piece kept its id on its square.
    expect(on(r.sprites, 'g1')!.id).toBe(on(before, 'g1')!.id)
  })

  it('lets a taken piece leave from its square, and says where', () => {
    const next = ids()
    const before = start('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', next)
    const taker = on(before, 'e4')!
    const victim = on(before, 'd5')!
    const r = reconcile(before, parseFen('4k3/8/8/3P4/8/8/8/4K3 b - - 0 1'), 'e4d5', next)
    expect(on(r.sprites, 'd5')!.id).toBe(taker.id)
    expect(r.sprites.find((s) => s.id === victim.id)).toMatchObject({ leaving: true, index: squareIndex('d5') })
    expect(r.captured).toBe(squareIndex('d5'))
  })

  it('slides the rook along when the king castles', () => {
    const next = ids()
    const before = start('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', next)
    const rook = on(before, 'h1')!
    const r = reconcile(before, parseFen('r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1'), 'e1g1', next)
    expect(on(r.sprites, 'f1')!.id).toBe(rook.id)
    expect(on(r.sprites, 'a1')!.id).toBe(on(before, 'a1')!.id)
    expect(r.captured).toBeNull()
  })

  it('takes the pawn beside on en passant', () => {
    const next = ids()
    const before = start('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', next)
    const r = reconcile(before, parseFen('4k3/8/3P4/8/8/8/8/4K3 b - - 0 1'), 'e5d6', next)
    expect(r.captured).toBe(squareIndex('d5'))
  })

  it('keeps the pawn that promotes, as its new piece', () => {
    const next = ids()
    const before = start('8/P7/8/8/8/8/8/k6K w - - 0 1', next)
    const pawn = on(before, 'a7')!
    const r = reconcile(before, parseFen('N7/8/8/8/8/8/8/k6K b - - 0 1'), 'a7a8n', next)
    expect(on(r.sprites, 'a8')).toMatchObject({ id: pawn.id, piece: { color: 'w', type: 'n' } })
    expect(r.sprites.some((s) => s.leaving)).toBe(false)
  })

  it('without the move, matches each piece with the nearest of its kind', () => {
    const next = ids()
    const before = start('4k3/8/8/8/8/8/8/N3K2N w - - 0 1', next)
    const right = on(before, 'h1')!
    const r = reconcile(before, parseFen('4k3/8/8/8/8/8/5N2/N3K3 b - - 1 1'), null, next)
    expect(on(r.sprites, 'f2')!.id).toBe(right.id)
    expect(r.moved).toBe(true)
  })

  it('keeps the pieces still fading from the move before', () => {
    const next = ids()
    const before = start('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', next)
    const first = reconcile(before, parseFen('4k3/8/8/3P4/8/8/8/4K3 b - - 0 1'), 'e4d5', next)
    const second = reconcile(first.sprites, parseFen('8/4k3/8/3P4/8/8/8/4K3 w - - 1 2'), 'e8e7', next)
    expect(second.sprites.filter((s) => s.leaving)).toHaveLength(1)
    expect(second.captured).toBeNull()
  })
})
