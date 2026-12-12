// The computer's move: an alpha-beta search (from CrossWax's prototype),
// weakened on purpose according to a BotProfile (profile.ts).
//
// Each move, the bot:
// 1. spots a mate in one, if its profile lets it;
// 2. decides whether it looks at your replies at all ("attention"); if not, it
//    plays "hope chess": it judges its own move on the position right after it;
// 3. searches, following captures only as far as its profile allows;
// 4. adds noise to each move's score and plays the best one, or, now and then,
//    a plausible move instead ("distraction").
//
// Nothing here touches the DOM: it runs in a Web Worker (bot.worker.ts) and in
// Node for the calibration.

import { Position, VALUE, uciOf, type Move } from './rules'
import type { BotProfile } from './profile'

const MATE = 100_000
const INF = 1_000_000
/** The transposition table is cleared when it reaches this size. */
const TT_MAX = 50_000

export interface Choice {
  uci: string
  /** How the move was chosen (tests, calibration). */
  kind: 'only' | 'mate' | 'search' | 'distraction'
  /** Last fully searched depth. */
  depth: number
  nodes: number
  /** The move's score before noise, in centipawns, for the side that plays it. */
  score: number
}

export interface ChooseOptions {
  /** Defaults to Math.random; tests and the calibration pass a seeded one. */
  random?: () => number
  /** Date.now() past which the search stops and keeps its last full depth. */
  deadline?: number
}

interface Entry {
  depth: number
  value: number
  /** 0 exact, 1 lower bound, -1 upper bound. */
  flag: 0 | 1 | -1
  move: string
}

class Stop extends Error {}

/** Static evaluation, for the side to move (CrossWax's, plus a mop-up term). */
export function evaluate(pos: Position): number {
  const b = pos.board
  let value = 0
  let whiteKing = -1
  let blackKing = -1
  let whiteMaterial = 0
  let blackMaterial = 0
  let pieces = 0
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) {
      s += 7
      continue
    }
    const p = b[s]
    if (!p) continue
    const a = Math.abs(p)
    const side = p > 0 ? 1 : -1
    const r = side === 1 ? s >> 4 : 7 - (s >> 4)
    const f = s & 7
    const center = 3.5 - Math.abs(f - 3.5) + 3.5 - Math.abs(r - 3.5)
    const bonus = a === 1 ? r * 9 - Math.abs(f - 3.5) * 3
      : a === 2 ? center * 16
        : a === 3 ? center * 10
          : a === 4 ? r * 3
            : a === 5 ? center * 4
              : -(center * 8) + (r < 2 ? 20 : 0)
    value += side * (VALUE[a] + bonus)
    if (a === 6) {
      if (side === 1) whiteKing = s
      else blackKing = s
    } else {
      if (side === 1) whiteMaterial += VALUE[a]
      else blackMaterial += VALUE[a]
      if (a > 1) pieces++
    }
  }
  // Mop-up: well ahead with few pieces left, drive the other king to the edge
  // and bring ours closer, or the bot shuffles a won ending into a draw.
  const diff = whiteMaterial - blackMaterial
  if (Math.abs(diff) >= 400 && pieces <= 4 && whiteKing >= 0 && blackKing >= 0) {
    const strong = diff > 0 ? 1 : -1
    const weak = strong === 1 ? blackKing : whiteKing
    const own = strong === 1 ? whiteKing : blackKing
    const wf = weak & 7
    const wr = weak >> 4
    const edge = Math.max(3 - wf, wf - 4) + Math.max(3 - wr, wr - 4)
    const distance = Math.abs(wf - (own & 7)) + Math.abs(wr - (own >> 4))
    value += strong * (edge * 12 + (14 - distance) * 6)
  }
  return value * pos.side
}

function order(moves: Move[], first?: string): Move[] {
  const scored = moves.map((m) => ({
    m,
    s: (first !== undefined && uciOf(m) === first ? 1e9 : 0)
      + (m.captured ? VALUE[Math.abs(m.captured)] * 10 - VALUE[Math.abs(m.piece)] : 0)
      + (m.promotion ? VALUE[m.promotion] : 0),
  }))
  scored.sort((x, y) => y.s - x.s)
  return scored.map((x) => x.m)
}

class Search {
  nodes = 0
  path: number[] = []
  private readonly tt = new Map<number, Entry>()

  constructor(
    private readonly pos: Position,
    private readonly history: Set<number>,
    private readonly budget: number,
    private readonly deadline: number,
  ) {}

  private tick(): void {
    this.nodes++
    if (this.nodes > this.budget || ((this.nodes & 1023) === 0 && Date.now() > this.deadline)) throw new Stop()
  }

  negamax(depth: number, alpha: number, beta: number, ply: number, q: number): number {
    this.tick()
    const pos = this.pos
    const h = pos.hash()
    if (this.history.has(h) || this.path.includes(h) || pos.half >= 100) return 0
    if (depth <= 0) return this.quiesce(alpha, beta, ply, q)
    const entry = this.tt.get(h)
    if (entry && entry.depth >= depth) {
      if (entry.flag === 0) return entry.value
      if (entry.flag === 1 && entry.value >= beta) return entry.value
      if (entry.flag === -1 && entry.value <= alpha) return entry.value
    }
    const side = pos.side
    const start = alpha
    let best = -INF
    let bestMove = ''
    let legal = 0
    this.path.push(h)
    for (const m of order(pos.pseudo(), entry?.move)) {
      const snap = pos.make(m)
      if (pos.inCheck(side)) {
        pos.unmake(snap)
        continue
      }
      legal++
      let v: number
      try {
        v = -this.negamax(depth - 1, -beta, -alpha, ply + 1, q)
      } finally {
        pos.unmake(snap)
      }
      if (v > best) {
        best = v
        bestMove = uciOf(m)
      }
      if (v > alpha) alpha = v
      if (alpha >= beta) break
    }
    this.path.pop()
    if (!legal) return pos.inCheck() ? -MATE + ply : 0
    if (this.tt.size >= TT_MAX) this.tt.clear()
    this.tt.set(h, { depth, value: best, flag: best <= start ? -1 : best >= beta ? 1 : 0, move: bestMove })
    return best
  }

  /** Captures only, at most q of them; with q = 0 the position is judged as it stands. */
  quiesce(alpha: number, beta: number, ply: number, q: number): number {
    this.tick()
    const pos = this.pos
    const side = pos.side
    if (q > 0 && pos.inCheck()) {
      // In check, every evasion counts: this is where a mate shows up.
      let best = -INF
      let legal = 0
      for (const m of order(pos.pseudo())) {
        const snap = pos.make(m)
        if (pos.inCheck(side)) {
          pos.unmake(snap)
          continue
        }
        legal++
        let v: number
        try {
          v = -this.quiesce(-beta, -alpha, ply + 1, q - 1)
        } finally {
          pos.unmake(snap)
        }
        if (v > best) best = v
        if (v > alpha) alpha = v
        if (alpha >= beta) break
      }
      return legal ? best : -MATE + ply
    }
    const stand = evaluate(pos)
    if (q <= 0 || stand >= beta) return stand
    if (stand > alpha) alpha = stand
    let best = stand
    for (const m of order(pos.pseudo().filter((x) => x.captured || x.promotion))) {
      const snap = pos.make(m)
      if (pos.inCheck(side)) {
        pos.unmake(snap)
        continue
      }
      let v: number
      try {
        v = -this.quiesce(-beta, -alpha, ply + 1, q - 1)
      } finally {
        pos.unmake(snap)
      }
      if (v > best) best = v
      if (v > alpha) alpha = v
      if (alpha >= beta) break
    }
    return best
  }
}

function gaussian(random: () => number): number {
  const u = 1 - random()
  const v = random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** A move a human could play without thinking much: not a random one. */
function plausible(pos: Position, m: Move): boolean {
  if (m.captured || m.promotion || m.castle) return true
  const a = Math.abs(m.piece)
  const home = pos.side === 1 ? 0 : 7
  if ((a === 2 || a === 3) && m.from >> 4 === home) return true
  if (a === 1 && (m.from & 7) >= 2 && (m.from & 7) <= 5) return true
  const snap = pos.make(m)
  const check = pos.inCheck()
  pos.unmake(snap)
  return check
}

/** The bot's move in this position. The position is left as it was. */
export function chooseMove(pos: Position, profile: BotProfile, options: ChooseOptions = {}): Choice {
  const random = options.random ?? Math.random
  const deadline = options.deadline ?? Infinity
  const legal = pos.legalMoves()
  if (!legal.length) throw new Error('no legal move')
  if (legal.length === 1) return { uci: uciOf(legal[0]), kind: 'only', depth: 0, nodes: 0, score: 0 }

  // 1. A mate in one, if it sees it.
  if (random() < profile.mateSight) {
    for (const m of legal) {
      const snap = pos.make(m)
      const mate = pos.inCheck() && !pos.legalMoves().length
      pos.unmake(snap)
      if (mate) return { uci: uciOf(m), kind: 'mate', depth: 1, nodes: legal.length, score: MATE }
    }
  }

  // 2. Does it look at your replies this time?
  // A fractional depth or capture count rounds up with the matching chance.
  const whole = (v: number) => Math.floor(v) + (random() < v - Math.floor(v) ? 1 : 0)
  const attentive = random() < profile.attention
  const maxDepth = attentive ? whole(profile.depth) : 1
  const q = attentive ? whole(profile.quiescence) : 0

  // 3. Iterative deepening. Moves far below the best only get an upper bound:
  // the noise can't lift them to the top anyway.
  const root = pos.hash()
  const search = new Search(pos, new Set(pos.pastHashes()), profile.nodes, deadline)
  const window = Math.max(50, 3 * profile.noise)
  let moves = order(legal)
  let scores = new Map<Move, number>()
  let depth = 0
  for (let d = 1; d <= maxDepth; d++) {
    const current = new Map<Move, number>()
    let best = -INF
    try {
      for (const m of moves) {
        const snap = pos.make(m)
        search.path = [root]
        try {
          const floor = best === -INF ? -INF : best - window
          const v = -search.negamax(d - 1, -INF, -floor, 1, q)
          current.set(m, v)
          if (v > best) best = v
        } finally {
          pos.unmake(snap)
        }
      }
    } catch (e) {
      if (!(e instanceof Stop)) throw e
      break
    }
    scores = current
    depth = d
    moves = [...moves].sort((x, y) => (current.get(y) ?? -INF) - (current.get(x) ?? -INF))
  }
  if (!scores.size) {
    // Out of budget before a single full pass (never in practice): judge each
    // move on the position right after it.
    for (const m of legal) {
      const snap = pos.make(m)
      scores.set(m, -evaluate(pos))
      pos.unmake(snap)
    }
  }

  // 4. Noise, then its best move, or a distraction.
  const ranked = [...scores].map(([m, v]) => ({
    m,
    v,
    n: Math.abs(v) > MATE / 2 ? v : v + gaussian(random) * profile.noise,
  }))
  ranked.sort((x, y) => y.n - x.n)
  let pick = ranked[0]
  let kind: Choice['kind'] = 'search'
  if (random() < profile.distraction) {
    const options2 = ranked.slice(1).filter((x) => x.v > -MATE / 2 && plausible(pos, x.m))
    if (options2.length) {
      // Softmax on the noisy scores: a mistake that looks reasonable.
      const top = options2[0].n
      const weights = options2.map((x) => Math.exp((x.n - top) / 150))
      let r = random() * weights.reduce((sum, w) => sum + w, 0)
      pick = options2[options2.length - 1]
      for (let i = 0; i < options2.length; i++) {
        r -= weights[i]
        if (r <= 0) {
          pick = options2[i]
          break
        }
      }
      kind = 'distraction'
    }
  }
  return { uci: uciOf(pick.m), kind, depth, nodes: search.nodes, score: Math.round(pick.v) }
}
