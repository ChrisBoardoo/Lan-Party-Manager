import {
  CSSProperties, KeyboardEvent, PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  applyMove, displayOrder, isLightSquare, kingIndex, movesFrom, parseFen, squareName,
  type Piece, type PieceType,
} from '../../lib/chess'
import { reconcile, type Sprite } from '../../lib/chessSprites'
import { playChessMove } from '../../lib/chessSound'
import type { DuelSide } from '../../types'

// The "Diamant" set, drawn for LPM by its maintainer (public/chess/diamant),
// on its own cream and sage board: each colour of piece carries a halo that
// keeps it clear on either square.
export const pieceSrc = (piece: Piece) => `/chess/diamant/${piece.color}${piece.type.toUpperCase()}.svg`
export const LIGHT_SQUARE = '#e7e0c9'
const DARK_SQUARE = '#89a18c'

const PROMOTIONS: PieceType[] = ['q', 'r', 'b', 'n']
/** A taken piece fades for this long, then goes (the slide itself is CSS). */
const TAKEN_MS = 280
const BURST_MS = 450
/** A press that travels further than this is a drag, not a touch. */
const DRAG_PX = 4
const SPARKS = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)

const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

interface Props {
  fen: string | null
  orientation: DuelSide
  /** What the server allows the viewer to play now; empty = a board to look at. */
  legalMoves?: string[]
  lastMove?: string | null
  /** The side to move, and whether its king is in check. */
  turn?: DuelSide | null
  inCheck?: boolean
  /** A move is on its way to the server. */
  busy?: boolean
  onMove?: (uci: string) => void
  /** A small picture of the position: no buttons, no coordinates, no motion. */
  mini?: boolean
}

/** A chessboard that draws a position and proposes the server's legal moves:
 *  touch a piece then one of its squares, or drag it there. It knows no rule
 *  of chess. Keyboard: arrows move between squares, Enter or Space picks; one
 *  square is in the tab order at a time.
 *
 *  The pieces live in their own layer above the squares and keep their
 *  identity from one position to the next (lib/chessSprites), so a move —
 *  ours, shown at once while the server records it, or the opponent's as it
 *  arrives — slides the piece across; a taken piece fades out. */
export default function ChessBoard(props: Props) {
  return props.mini ? <MiniBoard fen={props.fen} orientation={props.orientation} /> : <PlayBoard {...props} />
}

function MiniBoard({ fen, orientation }: { fen: string | null; orientation: DuelSide }) {
  const { t } = useTranslation()
  const board = useMemo(() => parseFen(fen), [fen])
  return (
    <div role="img" aria-label={t('duels.board.position')} className="grid grid-cols-8 w-full aspect-square border-2 border-[#2e463a] select-none">
      {displayOrder(orientation).map((index) => {
        const piece = board[index]
        return (
          <div
            key={index}
            className="relative aspect-square flex items-center justify-center"
            style={{ background: isLightSquare(index) ? LIGHT_SQUARE : DARK_SQUARE }}
          >
            {piece && <img src={pieceSrc(piece)} alt="" draggable={false} className="w-[88%] h-[88%] pointer-events-none" />}
          </div>
        )
      })}
    </div>
  )
}

function PlayBoard({ fen, orientation, legalMoves = [], lastMove, turn, inCheck, busy, onMove }: Props) {
  const { t } = useTranslation()
  const board = useMemo(() => parseFen(fen), [fen])
  const order = useMemo(() => displayOrder(orientation), [orientation])
  const [selected, setSelected] = useState<string | null>(null)
  const [promotion, setPromotion] = useState<string[] | null>(null)
  const [focusPos, setFocusPos] = useState(0)
  // Our move, drawn played while the server records it: cleared by the new
  // position, or when the request ends without one (refused: it slides back).
  const [pending, setPending] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)

  // A new position: whatever was selected belonged to the old one.
  useEffect(() => {
    setSelected(null)
    setPromotion(null)
    setPending(null)
  }, [fen])
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (wasBusy.current && !busy) setPending(null)
    wasBusy.current = busy
  }, [busy])

  const shown = useMemo(() => (pending ? applyMove(board, pending) : board), [board, pending])
  const shownLast = pending ?? lastMove ?? null

  // The pieces as sprites. Ids only grow; the timers die with the board.
  const ids = useRef(0)
  const nextId = () => ++ids.current
  const [sprites, setSprites] = useState<Sprite[]>(() => reconcile([], shown, null, nextId).sprites)
  const [bursts, setBursts] = useState<{ id: number; index: number }[]>([])
  const spriteEls = useRef(new Map<number, HTMLDivElement>())
  const timers = useRef(new Set<number>())
  useEffect(() => {
    const pendingTimers = timers.current
    return () => pendingTimers.forEach((id) => window.clearTimeout(id))
  }, [])
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id)
      fn()
    }, ms)
    timers.current.add(id)
  }

  const drawn = useRef(shown)
  const current = useRef(sprites)
  current.current = sprites
  useLayoutEffect(() => {
    if (drawn.current === shown) return
    drawn.current = shown
    const next = reconcile(current.current, shown, shownLast, nextId)
    setSprites(next.sprites)
    const gone = new Set(next.sprites.filter((s) => s.leaving).map((s) => s.id))
    if (gone.size > 0) later(() => setSprites((all) => all.filter((s) => !gone.has(s.id))), TAKEN_MS)
    if (next.moved) playChessMove(next.captured !== null)
    if (next.captured !== null && !reducedMotion()) {
      const burst = { id: nextId(), index: next.captured }
      setBursts((all) => [...all, burst])
      later(() => setBursts((all) => all.filter((b) => b.id !== burst.id)), BURST_MS)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per position; the rest is read through refs
  }, [shown])

  // The promotion choice takes the keyboard while it is open: focus on its
  // first piece, Escape to go back to the board.
  const firstChoice = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!promotion) return
    firstChoice.current?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setPromotion(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [promotion])

  const interactive = !busy && !pending && !!onMove && legalMoves.length > 0
  const movable = useMemo(() => new Set(legalMoves.map((m) => m.slice(0, 2))), [legalMoves])
  const targets = useMemo(
    () => (selected ? movesFrom(legalMoves, selected) : new Map<string, string[]>()),
    [legalMoves, selected],
  )
  const lastFrom = shownLast?.slice(0, 2)
  const lastTo = shownLast?.slice(2, 4)
  const checked = !pending && inCheck && turn ? squareName(kingIndex(board, turn === 'white' ? 'w' : 'b')) : null

  const posOf = (index: number) => (orientation === 'white' ? index : 63 - index)
  const placeAt = (index: number, leaving?: boolean) => {
    const pos = posOf(index)
    return `translate(${(pos % 8) * 100}%, ${Math.floor(pos / 8) * 100}%)${leaving ? ' scale(0.35)' : ''}`
  }

  const pieceName = (piece: Piece | null) =>
    piece ? t(`duels.piece.${piece.color}.${piece.type}`) : t('duels.board.empty')

  const play = (uci: string) => {
    setSelected(null)
    setPromotion(null)
    setPending(uci)
    onMove?.(uci)
  }
  const choose = (moves: string[]) => {
    if (moves.length > 1) setPromotion(moves)
    else play(moves[0])
  }

  const press = (square: string) => {
    if (!interactive) return
    const moves = targets.get(square)
    if (selected && moves) {
      choose(moves)
      return
    }
    setSelected(movable.has(square) && square !== selected ? square : null)
  }

  // Pointer input — mouse, finger, pen — is read on the board: a press and
  // release on one square is a touch (`press`), a press that travels drags
  // the piece under it, which follows the pointer and lands where it is let
  // go. The click that follows a release is then skipped; a click with no
  // pointer before it is the keyboard's (Enter, Space).
  const drag = useRef<{ square: string; id: number; x: number; y: number; moved: boolean } | null>(null)
  const pointerHandled = useRef(false)

  const squareAt = (x: number, y: number): string | null => {
    const r = boardRef.current?.getBoundingClientRect()
    if (!r || r.width === 0) return null
    const col = Math.floor(((x - r.left) / r.width) * 8)
    const row = Math.floor(((y - r.top) / r.height) * 8)
    if (col < 0 || col > 7 || row < 0 || row > 7) return null
    return squareName(order[row * 8 + col])
  }
  const spriteOn = (square: string) => sprites.find((s) => !s.leaving && squareName(s.index) === square)

  const release = (d: { square: string; id: number }) => {
    const el = spriteEls.current.get(d.id)
    if (!el) return
    el.style.transition = ''
    el.style.zIndex = ''
    const sprite = spriteOn(d.square)
    if (sprite) el.style.transform = placeAt(sprite.index)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointerHandled.current = false
    if (!interactive || e.button !== 0) return
    const square = (e.target as Element).closest<HTMLElement>('[data-square]')?.dataset.square
    if (!square) return
    drag.current = { square, id: spriteOn(square)?.id ?? -1, x: e.clientX, y: e.clientY, moved: false }
    if (movable.has(square)) {
      try {
        boardRef.current?.setPointerCapture?.(e.pointerId)
      } catch {
        // A pointer the browser no longer tracks: the drag still works while it stays over the board.
      }
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id < 0 || !movable.has(d.square)) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= DRAG_PX) return
    const el = spriteEls.current.get(d.id)
    const r = boardRef.current?.getBoundingClientRect()
    if (!el || !r) return
    if (!d.moved) {
      d.moved = true
      setSelected(d.square)
      el.style.transition = 'none'
      el.style.zIndex = '20'
    }
    const half = r.width / 16
    el.style.transform = `translate(${e.clientX - r.left - half}px, ${e.clientY - r.top - half}px) scale(1.12)`
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (boardRef.current?.hasPointerCapture?.(e.pointerId)) boardRef.current.releasePointerCapture(e.pointerId)
    pointerHandled.current = true
    if (!d.moved) {
      press(d.square)
      return
    }
    const to = squareAt(e.clientX, e.clientY)
    const moves = to ? movesFrom(legalMoves, d.square).get(to) : undefined
    if (moves && moves.length === 1) {
      // Not put back: the new position takes the piece from under the pointer to its square.
      const el = spriteEls.current.get(d.id)
      if (el) {
        el.style.transition = ''
        el.style.zIndex = ''
      }
      play(moves[0])
      return
    }
    release(d)
    if (moves) setPromotion(moves)
    else setSelected(null)
  }

  const onPointerCancel = () => {
    const d = drag.current
    drag.current = null
    if (d?.moved) release(d)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, pos: number) => {
    pointerHandled.current = false
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[e.key]
    if (step === undefined) {
      if (e.key === 'Escape') setSelected(null)
      return
    }
    e.preventDefault()
    const next = pos + step
    // Left and right stay on their rank.
    if (next < 0 || next > 63 || (Math.abs(step) === 1 && Math.floor(next / 8) !== Math.floor(pos / 8))) return
    setFocusPos(next)
    gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-square]')[next]?.focus()
  }

  const squares = order.map((index, pos) => {
    const square = squareName(index)
    const piece = shown[index]
    const light = isLightSquare(index)
    const isTarget = targets.has(square)
    const tint =
      checked === square ? 'bg-[#c16b60]/90'
        : selected === square ? 'bg-[#ff7e24]/40 shadow-[inset_0_0_0_3px_rgba(255,126,36,0.67)]'
          : lastFrom === square || lastTo === square ? 'bg-[#ebd65e]/40'
            : ''
    const coordinate = light ? 'text-[#354d41]' : 'text-[#e1e6ce]'
    const label = t('duels.board.square', { square, piece: pieceName(piece) })
    // A finger on one of our pieces drags it; anywhere else it scrolls the page.
    const grab = interactive && movable.has(square)
    return (
      <button
        key={square}
        type="button"
        data-square={square}
        aria-label={isTarget ? t('duels.board.target', { label }) : label}
        aria-pressed={selected === square}
        aria-disabled={!interactive}
        tabIndex={pos === focusPos ? 0 : -1}
        onFocus={() => setFocusPos(pos)}
        onClick={() => {
          if (pointerHandled.current) {
            pointerHandled.current = false
            return
          }
          press(square)
        }}
        onKeyDown={(e) => onKeyDown(e, pos)}
        style={{ background: light ? LIGHT_SQUARE : DARK_SQUARE }}
        className={`relative aspect-square flex items-center justify-center ${grab ? 'touch-none cursor-grab' : 'touch-manipulation'} ${interactive ? 'cursor-pointer' : 'cursor-default'} focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-accent focus-visible:z-10`}
      >
        {tint && <span aria-hidden="true" className={`absolute inset-0 ${tint}`} />}
        {pos % 8 === 0 && (
          <span aria-hidden="true" className={`absolute left-0.5 top-0.5 text-[9px] sm:text-[10px] font-mono font-bold leading-none ${coordinate}`}>
            {square[1]}
          </span>
        )}
        {pos >= 56 && (
          <span aria-hidden="true" className={`absolute right-0.5 bottom-0.5 text-[9px] sm:text-[10px] font-mono font-bold leading-none ${coordinate}`}>
            {square[0]}
          </span>
        )}
        {isTarget && (
          piece
            ? <span aria-hidden="true" className="absolute inset-[5%] rounded-full border-4 border-[#19231f]/30" />
            : <span aria-hidden="true" className="absolute w-[24%] h-[24%] rounded-full bg-[#19231f]/30" />
        )}
      </button>
    )
  })

  const promoting = promotion ? (turn === 'black' ? 'b' : 'w') : null
  return (
    <div className="relative w-full select-none">
      <div className="border-4 sm:border-[6px] border-[#2e463a] shadow-[0_9px_18px_-12px_rgba(20,46,36,0.63)]">
        <div
          ref={boardRef}
          data-board=""
          className="relative w-full aspect-square"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
        >
          <div
            ref={gridRef}
            role="group"
            aria-label={t('duels.board.label')}
            aria-describedby="duel-board-help"
            className="grid grid-cols-8 w-full h-full"
          >
            {squares}
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {sprites.map((s) => (
              <div
                key={s.id}
                ref={(el) => {
                  if (el) spriteEls.current.set(s.id, el)
                  else spriteEls.current.delete(s.id)
                }}
                data-at={squareName(s.index)}
                data-leaving={s.leaving ? '' : undefined}
                className={`absolute left-0 top-0 w-[12.5%] h-[12.5%] flex items-center justify-center z-[4] transition-[transform,opacity] duration-[240ms] ease-[cubic-bezier(.2,.75,.2,1)] motion-reduce:transition-none ${s.leaving ? 'opacity-0' : ''}`}
                style={{ transform: placeAt(s.index, s.leaving) }}
              >
                <img src={pieceSrc(s.piece)} alt="" draggable={false} className="w-[88%] h-[88%] drop-shadow-[0_3px_1px_rgba(0,0,0,0.2)]" />
              </div>
            ))}
            {bursts.map((b) => {
              const pos = posOf(b.index)
              return (
                <div key={b.id} className="absolute w-[12.5%] h-[12.5%] z-[5]" style={{ left: `${(pos % 8) * 12.5}%`, top: `${Math.floor(pos / 8) * 12.5}%` }}>
                  <span className="absolute inset-[6%] rounded-full border-[3px] border-[#ff6e32] animate-chess-burst" />
                  {SPARKS.map((a) => (
                    <span
                      key={a}
                      className="absolute left-1/2 top-1/2 -ml-[2.5px] -mt-[2.5px] w-[5px] h-[5px] rounded-full bg-[#ffbc79] animate-chess-spark"
                      style={{ '--x': `${Math.cos(a) * 35}px`, '--y': `${Math.sin(a) * 35}px` } as CSSProperties}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p id="duel-board-help" className="sr-only">{t('duels.board.help')}</p>
      {promotion && promoting && (
        <div
          role="dialog"
          aria-label={t('duels.board.promote')}
          className="absolute inset-0 z-30 bg-background/85 flex flex-col items-center justify-center gap-3"
        >
          <p className="font-mono-label text-foreground">{t('duels.board.promote')}</p>
          <div className="flex gap-2">
            {PROMOTIONS.map((type, i) => {
              const uci = promotion.find((m) => m[4] === type)
              if (!uci) return null
              return (
                <button
                  key={type}
                  type="button"
                  ref={i === 0 ? firstChoice : undefined}
                  aria-label={t(`duels.piece.name.${type}`)}
                  onClick={() => play(uci)}
                  style={{ background: LIGHT_SQUARE }}
                  className="w-14 h-14 sm:w-16 sm:h-16 border-2 border-border hover:border-accent focus-visible:outline-none focus-visible:border-accent flex items-center justify-center"
                >
                  <img src={pieceSrc({ color: promoting, type })} alt="" draggable={false} className="w-[88%] h-[88%]" />
                </button>
              )
            })}
          </div>
          <button type="button" onClick={() => setPromotion(null)} className="font-mono-label text-muted-foreground hover:text-foreground underline underline-offset-2">
            {t('common.cancel')}
          </button>
        </div>
      )}
    </div>
  )
}
