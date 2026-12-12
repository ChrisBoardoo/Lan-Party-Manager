// Chess rules for games against the computer, played in the browser.
//
// A port of the engine CrossWax wrote for his "Club Diamant" prototype (0x88
// board, 2026-11-26). Duels between members have the server as referee
// (backend duels.py, python-chess); a game against the computer runs here,
// and the server replays it once it is over. status() therefore ends a game
// exactly where duels._outcome does: mate, stalemate, insufficient material,
// threefold repetition and fifty moves end it by themselves, nothing is
// "claimed".

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
/** Same cap as duels.MAX_PLY: past it the game is a draw. */
export const MAX_PLY = 1000

const LETTER = ' PNBRQK'
/** Piece values in centipawns, by piece code (1 pawn … 6 king). */
export const VALUE = [0, 100, 320, 335, 500, 900, 20000]
const DIRS: Record<number, number[]> = {
  2: [33, 31, 18, 14, -33, -31, -18, -14],
  3: [17, 15, -17, -15],
  4: [16, -16, 1, -1],
  5: [17, 15, -17, -15, 16, -16, 1, -1],
  6: [17, 15, -17, -15, 16, -16, 1, -1],
}

/** 0x88 square → "e4". */
export const squareName = (s: number): string => 'abcdefgh'[s & 7] + ((s >> 4) + 1)
/** "e4" → 0x88 square. */
export const squareOf = (name: string): number => (Number(name[1]) - 1) * 16 + 'abcdefgh'.indexOf(name[0])

export interface Move {
  from: number
  to: number
  /** Signed piece code: positive for white, negative for black. */
  piece: number
  captured: number
  promotion?: number
  double?: boolean
  ep?: boolean
  castle?: boolean
}

export const uciOf = (m: Move): string =>
  squareName(m.from) + squareName(m.to) + (m.promotion ? LETTER[m.promotion].toLowerCase() : '')

export interface Snapshot {
  board: Int8Array
  side: number
  rights: number
  ep: number
  half: number
  full: number
}

export type EndReason =
  | 'checkmate' | 'stalemate' | 'insufficient_material' | 'repetition' | 'fifty_moves' | 'move_limit'

export interface Status {
  over: boolean
  reason?: EndReason
  /** 1 white won, -1 black won, 0 draw. */
  winner?: 1 | -1 | 0
  check: boolean
}

export interface Played {
  uci: string
  san: string
}

// Zobrist keys for the search's transposition table and repetition checks.
// Two 32-bit halves, from a fixed seed: the same position always gets the same
// number, in every browser.
const ZOBRIST = (() => {
  let seed = 0x2f6b9d31
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (t ^ (t >>> 14)) >>> 0
  }
  const table = (n: number) => Uint32Array.from({ length: n }, next)
  return { hi: table(13 * 128 + 1 + 16 + 8), lo: table(13 * 128 + 1 + 16 + 8) }
})()
const Z_SIDE = 13 * 128
const Z_RIGHTS = Z_SIDE + 1
const Z_EP = Z_RIGHTS + 16

type State = Pick<Snapshot, 'board' | 'side' | 'rights' | 'ep'>

function hashState(st: State): number {
  let hi = 0
  let lo = 0
  const b = st.board
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) {
      s += 7
      continue
    }
    const p = b[s]
    if (p) {
      const i = (p + 6) * 128 + s
      hi ^= ZOBRIST.hi[i]
      lo ^= ZOBRIST.lo[i]
    }
  }
  if (st.side === -1) {
    hi ^= ZOBRIST.hi[Z_SIDE]
    lo ^= ZOBRIST.lo[Z_SIDE]
  }
  hi ^= ZOBRIST.hi[Z_RIGHTS + st.rights]
  lo ^= ZOBRIST.lo[Z_RIGHTS + st.rights]
  if (st.ep >= 0) {
    hi ^= ZOBRIST.hi[Z_EP + (st.ep & 7)]
    lo ^= ZOBRIST.lo[Z_EP + (st.ep & 7)]
  }
  return (hi >>> 0) * 0x100000 + (lo >>> 12)
}

export class Position {
  board: Int8Array = new Int8Array(128)
  /** 1 = white to move, -1 = black. */
  side = 1
  /** Castling rights: 1 K, 2 Q, 4 k, 8 q. */
  rights = 0
  ep = -1
  half = 0
  full = 1
  /** Moves played since load(), in order. */
  readonly played: Played[] = []
  /** Repetition key of every position since load(), the current one last. */
  readonly keys: string[] = []
  private readonly snaps: Snapshot[] = []

  constructor(fen: string = START_FEN) {
    this.load(fen)
  }

  load(fen: string): void {
    const f = fen.trim().split(/\s+/)
    if (f.length < 4) throw new Error('invalid FEN')
    this.board = new Int8Array(128)
    let r = 7
    let c = 0
    for (const ch of f[0]) {
      if (ch === '/') {
        r--
        c = 0
      } else if (/\d/.test(ch)) {
        c += Number(ch)
      } else {
        const p = LETTER.indexOf(ch.toUpperCase())
        if (p < 1 || r < 0 || c > 7) throw new Error('invalid FEN')
        this.board[r * 16 + c++] = ch === ch.toUpperCase() ? p : -p
      }
    }
    this.side = f[1] === 'b' ? -1 : 1
    this.rights = 0
    ;['K', 'Q', 'k', 'q'].forEach((x, i) => {
      if (f[2].includes(x)) this.rights |= 1 << i
    })
    this.ep = f[3] === '-' ? -1 : squareOf(f[3])
    this.half = Number(f[4] || 0)
    this.full = Number(f[5] || 1)
    this.played.length = 0
    this.snaps.length = 0
    this.keys.length = 0
    this.keys.push(this.key())
  }

  fen(): string {
    const rows: string[] = []
    for (let r = 7; r >= 0; r--) {
      let row = ''
      let n = 0
      for (let c = 0; c < 8; c++) {
        const p = this.board[r * 16 + c]
        if (!p) {
          n++
        } else {
          if (n) row += n
          n = 0
          row += p > 0 ? LETTER[p] : LETTER[-p].toLowerCase()
        }
      }
      if (n) row += n
      rows.push(row)
    }
    const rights = ['K', 'Q', 'k', 'q'].filter((_, i) => this.rights & (1 << i)).join('') || '-'
    return `${rows.join('/')} ${this.side === 1 ? 'w' : 'b'} ${rights} ${this.ep < 0 ? '-' : squareName(this.ep)} ${this.half} ${this.full}`
  }

  /** Is square s attacked by side `by`? */
  attacked(s: number, by: number): boolean {
    const b = this.board
    for (const d of [by * 16 - 1, by * 16 + 1]) {
      const t = s - d
      if (!(t & 0x88) && b[t] === by) return true
    }
    for (const d of DIRS[2]) {
      const t = s + d
      if (!(t & 0x88) && b[t] === by * 2) return true
    }
    for (const d of DIRS[5]) {
      let t = s + d
      let n = 1
      while (!(t & 0x88)) {
        const p = b[t]
        if (p) {
          if (Math.sign(p) === by) {
            const a = Math.abs(p)
            const straight = Math.abs(d) === 1 || Math.abs(d) === 16
            if (a === 5 || (a === 6 && n === 1) || (a === 3 && !straight) || (a === 4 && straight)) return true
          }
          break
        }
        t += d
        n++
      }
    }
    return false
  }

  inCheck(side: number = this.side): boolean {
    return this.attacked(this.board.indexOf(side * 6), -side)
  }

  /** Moves that follow the pieces' rules, before checking the king's safety. */
  pseudo(): Move[] {
    const out: Move[] = []
    const b = this.board
    const side = this.side
    const add = (from: number, to: number, extra: Partial<Move> = {}) => {
      if (Math.abs(b[to]) === 6) return
      const m: Move = { from, to, piece: b[from], captured: b[to], ...extra }
      if (Math.abs(m.piece) === 1 && (to >> 4 === 0 || to >> 4 === 7)) {
        for (const p of [5, 4, 3, 2]) out.push({ ...m, promotion: p })
      } else {
        out.push(m)
      }
    }
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) {
        s += 7
        continue
      }
      const p = b[s]
      if (Math.sign(p) !== side) continue
      const a = Math.abs(p)
      if (a === 1) {
        const step = side * 16
        const t = s + step
        if (!(t & 0x88) && !b[t]) {
          add(s, t)
          if (s >> 4 === (side === 1 ? 1 : 6) && !b[t + step]) add(s, t + step, { double: true })
        }
        for (const d of [step - 1, step + 1]) {
          const t2 = s + d
          if (t2 & 0x88) continue
          if (b[t2] && Math.sign(b[t2]) === -side) add(s, t2)
          else if (t2 === this.ep && !b[t2] && b[t2 - step] === -side) add(s, t2, { ep: true, captured: -side })
        }
      } else {
        for (const d of DIRS[a]) {
          let t = s + d
          while (!(t & 0x88)) {
            if (Math.sign(b[t]) === side) break
            add(s, t)
            if (b[t] || a === 2 || a === 6) break
            t += d
          }
        }
        if (a === 6) {
          const home = side === 1 ? 0 : 112
          const bit = side === 1 ? 1 : 4
          if (s === home + 4 && !this.inCheck()) {
            if ((this.rights & bit) && b[home + 7] === side * 4 && !b[home + 5] && !b[home + 6]
              && !this.attacked(home + 5, -side) && !this.attacked(home + 6, -side)) {
              add(s, home + 6, { castle: true })
            }
            if ((this.rights & (bit * 2)) && b[home] === side * 4 && !b[home + 1] && !b[home + 2] && !b[home + 3]
              && !this.attacked(home + 3, -side) && !this.attacked(home + 2, -side)) {
              add(s, home + 2, { castle: true })
            }
          }
        }
      }
    }
    return out
  }

  make(m: Move): Snapshot {
    const snap: Snapshot = {
      board: this.board.slice(), side: this.side, rights: this.rights, ep: this.ep, half: this.half, full: this.full,
    }
    const b = this.board
    const side = this.side
    b[m.from] = 0
    b[m.to] = m.promotion ? side * m.promotion : m.piece
    if (m.ep) b[m.to - side * 16] = 0
    if (m.castle) {
      const right = m.to > m.from
      const rf = (m.from & 112) + (right ? 7 : 0)
      const rt = m.from + (right ? 1 : -1)
      b[rt] = b[rf]
      b[rf] = 0
    }
    if (Math.abs(m.piece) === 6) this.rights &= side === 1 ? 12 : 3
    for (const [s, bit] of [[0, 2], [7, 1], [112, 8], [119, 4]]) {
      if (m.from === s || m.to === s) this.rights &= ~bit
    }
    this.ep = m.double ? (m.from + m.to) / 2 : -1
    this.half = Math.abs(m.piece) === 1 || m.captured ? 0 : this.half + 1
    if (side === -1) this.full++
    this.side = -side
    return snap
  }

  unmake(s: Snapshot): void {
    this.board = s.board
    this.side = s.side
    this.rights = s.rights
    this.ep = s.ep
    this.half = s.half
    this.full = s.full
  }

  legalMoves(): Move[] {
    const side = this.side
    return this.pseudo().filter((m) => {
      const s = this.make(m)
      const ok = !this.inCheck(side)
      this.unmake(s)
      return ok
    })
  }

  /** The position for repetition purposes: pieces, side, rights, and the
   *  en-passant square only when a capture there is legal (as python-chess). */
  key(): string {
    const f = this.fen().split(' ')
    if (this.ep >= 0 && !this.legalMoves().some((m) => m.ep)) f[3] = '-'
    return f.slice(0, 4).join(' ')
  }

  /** A 52-bit Zobrist number for the search (not for the game's status). */
  hash(): number {
    return hashState(this)
  }

  /** The Zobrist number of every earlier position since load(), oldest first. */
  pastHashes(): number[] {
    return this.snaps.map(hashState)
  }

  /** Plays a UCI move if it is legal; returns it with its SAN, else null. */
  play(uci: string): Played | null {
    const legal = this.legalMoves()
    const m = legal.find((x) => uciOf(x) === uci)
    if (!m) return null
    let san: string
    if (m.castle) {
      san = m.to > m.from ? 'O-O' : 'O-O-O'
    } else {
      const a = Math.abs(m.piece)
      san = ''
      if (a !== 1) {
        san = LETTER[a]
        const others = legal.filter((x) => x.from !== m.from && x.to === m.to && x.piece === m.piece)
        if (others.length) {
          const from = squareName(m.from)
          if (others.every((x) => (x.from & 7) !== (m.from & 7))) san += from[0]
          else if (others.every((x) => x.from >> 4 !== m.from >> 4)) san += from[1]
          else san += from
        }
      } else if (m.captured) {
        san = squareName(m.from)[0]
      }
      san += (m.captured ? 'x' : '') + squareName(m.to) + (m.promotion ? '=' + LETTER[m.promotion] : '')
    }
    this.snaps.push(this.make(m))
    if (this.inCheck()) san += this.legalMoves().length ? '+' : '#'
    const played = { uci, san }
    this.played.push(played)
    this.keys.push(this.key())
    return played
  }

  undo(): Played | null {
    const snap = this.snaps.pop()
    if (!snap) return null
    this.unmake(snap)
    this.keys.pop()
    return this.played.pop() ?? null
  }

  repetitions(): number {
    const k = this.keys[this.keys.length - 1]
    return this.keys.filter((x) => x === k).length
  }

  /** Same rule as python-chess's is_insufficient_material. */
  insufficient(): boolean {
    const pieces: { p: number; s: number }[] = []
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) {
        s += 7
        continue
      }
      const p = this.board[s]
      if (p && Math.abs(p) !== 6) pieces.push({ p: Math.abs(p), s })
    }
    if (!pieces.length) return true
    if (pieces.length === 1 && pieces[0].p <= 3) return true
    const colour = (s: number) => ((s >> 4) + (s & 7)) % 2
    return pieces.every((x) => x.p === 3) && pieces.every((x) => colour(x.s) === colour(pieces[0].s))
  }

  /** Where the game stands, in the order duels._outcome checks it. */
  status(): Status {
    const check = this.inCheck()
    if (!this.legalMoves().length) {
      return check
        ? { over: true, reason: 'checkmate', winner: this.side === 1 ? -1 : 1, check }
        : { over: true, reason: 'stalemate', winner: 0, check }
    }
    if (this.insufficient()) return { over: true, reason: 'insufficient_material', winner: 0, check }
    if (this.repetitions() >= 3) return { over: true, reason: 'repetition', winner: 0, check }
    if (this.half >= 100) return { over: true, reason: 'fifty_moves', winner: 0, check }
    if (this.played.length >= MAX_PLY) return { over: true, reason: 'move_limit', winner: 0, check }
    return { over: false, check }
  }
}
