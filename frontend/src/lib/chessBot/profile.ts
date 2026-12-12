// How strong the computer plays at each Elo, and how it gets things wrong.
//
// A beginner doesn't play the best move with a little noise on top: they don't
// look at your reply at all, take a defended pawn with their queen, miss a
// knight that hangs. So at the bottom the bot often plays "hope chess" (it only
// looks at its own move), doesn't follow capture sequences to the end, and is
// sometimes distracted by a plausible move.
//
// One "strength" from 0 to 1 runs along CURVE. The calibration
// (md/16.scripts/chess_bot_calibration, ia_locale.md § 5) measures the Elo at
// points along it, then gives each level of the ladder the strength that lands
// on its number: LEVEL_STRENGTH.

export interface BotProfile {
  elo: number
  /** Plies searched when the bot looks at your replies. Fractional between
   *  two anchors: 2.5 searches 3 plies one move in two, so the strength
   *  climbs smoothly instead of jumping at each whole ply. */
  depth: number
  /** Chance, each move, that it looks at your replies at all (else depth 1). */
  attention: number
  /** How many captures it follows after the search (0: none, it stops dead).
   *  Fractional like depth. */
  quiescence: number
  /** Standard deviation added to each move's score, in centipawns. */
  noise: number
  /** Chance to play a plausible move (capture, check, development) instead of its best. */
  distraction: number
  /** Chance to spot a mate in one. */
  mateSight: number
  /** Search budget per move, in positions: the same strength on any device. */
  nodes: number
}

export const BOT_MIN = 400
export const BOT_MAX = 1600
export const BOT_STEP = 100
/** The first game is always against this one. */
export const BOT_START = 600

export const BOT_LEVELS: number[] = Array.from(
  { length: (BOT_MAX - BOT_MIN) / BOT_STEP + 1 },
  (_, i) => BOT_MIN + i * BOT_STEP,
)

type Shape = Omit<BotProfile, 'elo'>

/** From the weakest (strength 0) to the strongest (strength 1), evenly spaced. */
export const CURVE: Shape[] = [
  { depth: 2, attention: 0.15, quiescence: 0, noise: 260, distraction: 0.3, mateSight: 0.4, nodes: 20_000 },
  { depth: 2, attention: 0.35, quiescence: 0, noise: 200, distraction: 0.2, mateSight: 0.6, nodes: 25_000 },
  { depth: 2, attention: 0.55, quiescence: 1, noise: 150, distraction: 0.14, mateSight: 0.75, nodes: 30_000 },
  { depth: 2, attention: 0.75, quiescence: 2, noise: 100, distraction: 0.08, mateSight: 0.9, nodes: 50_000 },
  { depth: 3, attention: 0.9, quiescence: 3, noise: 60, distraction: 0.04, mateSight: 1, nodes: 80_000 },
  { depth: 4, attention: 1, quiescence: 5, noise: 25, distraction: 0.01, mateSight: 1, nodes: 150_000 },
  { depth: 5, attention: 1, quiescence: 8, noise: 8, distraction: 0, mateSight: 1, nodes: 300_000 },
]

/** Strength of each level of the ladder (calibration of 2026-12-04).
 *  700 games along CURVE (13 points, bot against bot), then its top against
 *  Stockfish 19 (UCI_Elo 1320 and 1500, 320 games): strength 1 performs at
 *  about 1640. Bot-against-bot gaps came out a third wider than against
 *  Stockfish, so they were shrunk by 0.74 before placing the levels. Then the
 *  levels played each other (700 games) and were re-placed from that: 400 to
 *  600 and 1500 to 1600 stayed, 700 to 1400 moved up.
 *  Method and numbers: md/2.features/duels/ia_locale.md § 10. */
export const LEVEL_STRENGTH: Record<number, number> = {
  400: 0.351,
  500: 0.437,
  600: 0.499,
  700: 0.58,
  800: 0.641,
  900: 0.68,
  1000: 0.723,
  1100: 0.762,
  1200: 0.793,
  1300: 0.82,
  1400: 0.858,
  1500: 0.912,
  1600: 0.975,
}

/** The profile at a strength between 0 and 1, interpolated along CURVE. */
export function profileAt(strength: number, elo = 0): BotProfile {
  const x = Math.min(1, Math.max(0, strength)) * (CURVE.length - 1)
  const i = Math.min(CURVE.length - 2, Math.floor(x))
  const a = CURVE[i]
  const b = CURVE[i + 1]
  const t = x - i
  const mix = (p: number, q: number) => p + (q - p) * t
  return {
    elo,
    depth: mix(a.depth, b.depth),
    attention: mix(a.attention, b.attention),
    quiescence: mix(a.quiescence, b.quiescence),
    noise: mix(a.noise, b.noise),
    distraction: mix(a.distraction, b.distraction),
    mateSight: mix(a.mateSight, b.mateSight),
    nodes: Math.round(mix(a.nodes, b.nodes)),
  }
}

/** The strength for an Elo: the ladder's calibrated values, interpolated in between. */
export function strengthFor(elo: number): number {
  const e = Math.min(BOT_MAX, Math.max(BOT_MIN, elo))
  const below = Math.floor((e - BOT_MIN) / BOT_STEP) * BOT_STEP + BOT_MIN
  const above = Math.min(BOT_MAX, below + BOT_STEP)
  if (above === below) return LEVEL_STRENGTH[below]
  const t = (e - below) / BOT_STEP
  return LEVEL_STRENGTH[below] + (LEVEL_STRENGTH[above] - LEVEL_STRENGTH[below]) * t
}

/** The profile for an Elo (clamped to the ladder). */
export function profileFor(elo: number): BotProfile {
  const e = Math.min(BOT_MAX, Math.max(BOT_MIN, elo))
  return profileAt(strengthFor(e), e)
}
