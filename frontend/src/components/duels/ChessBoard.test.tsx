import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../../i18n'
import ChessBoard from './ChessBoard'
import { START_FEN } from '../../lib/chess'

const sound = vi.hoisted(() => ({ playChessMove: vi.fn() }))
vi.mock('../../lib/chessSound', () => sound)

// jsdom has no PointerEvent: without one, fireEvent.pointer* sends a plain
// Event and the coordinates of a drag are lost.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent {
    pointerId: number
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
    }
  }
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent
}

// The board plays what the server lists and nothing else: it has no rule of
// chess of its own (backend duels.py is the referee).

const square = (name: string) => document.querySelector<HTMLButtonElement>(`button[data-square="${name}"]`)!

describe('ChessBoard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('draws the position with a label on every square', () => {
    render(<ChessBoard fen={START_FEN} orientation="white" />)
    expect(screen.getAllByRole('button')).toHaveLength(64)
    expect(square('e1')).toHaveAccessibleName('e1, white king')
    expect(square('e4')).toHaveAccessibleName('e4, empty')
    expect(document.querySelectorAll('img')).toHaveLength(32)
    // White at the bottom: a8 is drawn first.
    expect(screen.getAllByRole('button')[0]).toBe(square('a8'))
  })

  it('turns round for Black', () => {
    render(<ChessBoard fen={START_FEN} orientation="black" />)
    expect(screen.getAllByRole('button')[0]).toBe(square('h1'))
  })

  it('plays a move in two touches: the piece, then one of its squares', async () => {
    const onMove = vi.fn()
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e3', 'e2e4', 'g1f3']} onMove={onMove} turn="white" />)
    await userEvent.click(square('e2'))
    expect(square('e2')).toHaveAttribute('aria-pressed', 'true')
    expect(square('e4')).toHaveAccessibleName('e4, empty, possible move')
    expect(square('f3')).toHaveAccessibleName('f3, empty') // not a move of this pawn
    await userEvent.click(square('e4'))
    expect(onMove.mock.calls).toEqual([['e2e4']])
  })

  it('ignores a square the server did not list', async () => {
    const onMove = vi.fn()
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e4']} onMove={onMove} turn="white" />)
    await userEvent.click(square('d2')) // no legal move from here
    expect(square('d2')).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(square('e2'))
    await userEvent.click(square('e5')) // not a destination: the selection drops
    expect(onMove).not.toHaveBeenCalled()
    expect(square('e2')).toHaveAttribute('aria-pressed', 'false')
  })

  it('is a board to look at without legal moves, or while a move is on its way', async () => {
    const onMove = vi.fn()
    const { rerender } = render(<ChessBoard fen={START_FEN} orientation="white" onMove={onMove} />)
    await userEvent.click(square('e2'))
    expect(square('e2')).toHaveAttribute('aria-pressed', 'false')
    rerender(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e4']} onMove={onMove} busy />)
    await userEvent.click(square('e2'))
    await userEvent.click(square('e4'))
    expect(onMove).not.toHaveBeenCalled()
  })

  it('asks which piece when a pawn promotes', async () => {
    const onMove = vi.fn()
    render(
      <ChessBoard
        fen="8/P7/8/8/8/8/8/k6K w - - 0 1"
        orientation="white"
        legalMoves={['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n', 'h1g1']}
        onMove={onMove}
        turn="white"
      />,
    )
    await userEvent.click(square('a7'))
    await userEvent.click(square('a8'))
    expect(onMove).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Promote to' })
    expect(dialog).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Knight' }))
    expect(onMove.mock.calls).toEqual([['a7a8n']])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('moves between squares with the arrow keys and plays with Enter', async () => {
    const onMove = vi.fn()
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['a7a6']} onMove={onMove} turn="black" />)
    square('a8').focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(square('a7')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}') // the edge of the board: stays
    expect(square('a7')).toHaveFocus()
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}')
    expect(onMove.mock.calls).toEqual([['a7a6']])
    // One square in the tab order at a time.
    expect(document.querySelectorAll('button[data-square][tabindex="0"]')).toHaveLength(1)
  })

  it('drops the selection when the position changes', async () => {
    const { rerender } = render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e4']} onMove={vi.fn()} turn="white" />)
    await userEvent.click(square('e2'))
    expect(square('e2')).toHaveAttribute('aria-pressed', 'true')
    rerender(<ChessBoard fen="rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 2" orientation="white" legalMoves={['e2e4']} onMove={vi.fn()} turn="white" />)
    expect(square('e2')).toHaveAttribute('aria-pressed', 'false')
  })

  it('has no button as a small picture', () => {
    render(<ChessBoard mini fen={START_FEN} orientation="white" />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByRole('img', { name: 'Position of the game' })).toBeInTheDocument()
  })
})

// The pieces are a layer of their own above the squares; each keeps its
// element from one position to the next, so a move slides it.
const sprite = (at: string) => document.querySelector<HTMLElement>(`[data-at="${at}"]:not([data-leaving])`)
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

describe('ChessBoard: motion', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    sound.playChessMove.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('slides the piece that moved: the same element, on its new square', () => {
    const { rerender } = render(<ChessBoard fen={START_FEN} orientation="white" />)
    const pawn = sprite('e2')!
    expect(pawn.style.transform).toBe('translate(400%, 600%)')
    rerender(<ChessBoard fen={AFTER_E4} orientation="white" lastMove="e2e4" />)
    expect(sprite('e4')).toBe(pawn)
    expect(pawn.style.transform).toBe('translate(400%, 400%)')
    expect(sprite('e2')).toBeNull()
    expect(sound.playChessMove.mock.calls).toEqual([[false]])
  })

  it('draws the board turned round for Black', () => {
    render(<ChessBoard fen={START_FEN} orientation="black" />)
    expect(sprite('e2')!.style.transform).toBe('translate(300%, 100%)')
  })

  it('fades a taken piece out, then drops it', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ChessBoard fen="4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1" orientation="white" />)
    rerender(<ChessBoard fen="4k3/8/8/3P4/8/8/8/4K3 b - - 0 1" orientation="white" lastMove="e4d5" />)
    const leaving = document.querySelector<HTMLElement>('[data-at="d5"][data-leaving]')!
    expect(leaving).toHaveClass('opacity-0')
    expect(leaving.style.transform).toContain('scale(0.35)')
    expect(sound.playChessMove.mock.calls).toEqual([[true]])
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(document.querySelector('[data-leaving]')).toBeNull()
    expect(document.querySelectorAll('[data-at]')).toHaveLength(3)
  })

  it('shows our move at once, and takes it back if the server refuses it', async () => {
    const onMove = vi.fn()
    const props = { fen: START_FEN, orientation: 'white' as const, legalMoves: ['e2e4'], onMove, turn: 'white' as const }
    const { rerender } = render(<ChessBoard {...props} />)
    const pawn = sprite('e2')!
    await userEvent.click(square('e2'))
    await userEvent.click(square('e4'))
    expect(onMove.mock.calls).toEqual([['e2e4']])
    expect(sprite('e4')).toBe(pawn)
    rerender(<ChessBoard {...props} busy />)
    expect(sprite('e4')).toBe(pawn)
    rerender(<ChessBoard {...props} busy={false} />) // refused: no new position came
    expect(sprite('e2')).toBe(pawn)
  })

  it('does not slide or sound twice when the server confirms our move', async () => {
    const onMove = vi.fn()
    const props = { orientation: 'white' as const, onMove, turn: 'white' as const }
    const { rerender } = render(<ChessBoard {...props} fen={START_FEN} legalMoves={['e2e4']} />)
    await userEvent.click(square('e2'))
    await userEvent.click(square('e4'))
    rerender(<ChessBoard {...props} fen={START_FEN} legalMoves={['e2e4']} busy />)
    const pawn = sprite('e4')!
    rerender(<ChessBoard {...props} fen={AFTER_E4} legalMoves={[]} lastMove="e2e4" busy={false} />)
    expect(sprite('e4')).toBe(pawn)
    expect(sound.playChessMove).toHaveBeenCalledTimes(1)
  })

  it('plays a piece dragged onto one of its squares, and skips the click after', () => {
    const onMove = vi.fn()
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e3', 'e2e4']} onMove={onMove} turn="white" />)
    const board = document.querySelector<HTMLElement>('[data-board]')!
    // 800 px, 100 a square: e2 is centred on (450, 650), e4 on (450, 450).
    board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.pointerDown(square('e2'), { button: 0, pointerId: 1, clientX: 450, clientY: 650 })
    fireEvent.pointerMove(board, { pointerId: 1, clientX: 450, clientY: 540 })
    expect(sprite('e2')!.style.transform).toBe('translate(400px, 490px) scale(1.12)')
    expect(square('e4')).toHaveAccessibleName('e4, empty, possible move')
    fireEvent.pointerUp(board, { pointerId: 1, clientX: 452, clientY: 455 })
    expect(onMove.mock.calls).toEqual([['e2e4']])
    fireEvent.click(square('e4'))
    expect(onMove).toHaveBeenCalledTimes(1)
  })

  it('puts a dragged piece back when it is let go off its squares', () => {
    const onMove = vi.fn()
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e4']} onMove={onMove} turn="white" />)
    const board = document.querySelector<HTMLElement>('[data-board]')!
    board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.pointerDown(square('e2'), { button: 0, pointerId: 1, clientX: 450, clientY: 650 })
    fireEvent.pointerMove(board, { pointerId: 1, clientX: 150, clientY: 150 })
    fireEvent.pointerUp(board, { pointerId: 1, clientX: 150, clientY: 150 })
    expect(onMove).not.toHaveBeenCalled()
    expect(sprite('e2')!.style.transform).toBe('translate(400%, 600%)')
  })

  it('lets a finger drag our pieces, and scroll the page from anywhere else', () => {
    render(<ChessBoard fen={START_FEN} orientation="white" legalMoves={['e2e4', 'g1f3']} onMove={vi.fn()} turn="white" />)
    expect(square('e2')).toHaveClass('touch-none')
    expect(square('g1')).toHaveClass('touch-none')
    expect(square('e4')).toHaveClass('touch-manipulation')
    expect(square('e7')).toHaveClass('touch-manipulation')
  })
})
