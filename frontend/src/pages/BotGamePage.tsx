import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Cpu } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useLoad } from '../hooks/useLoad'
import { botApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { lostPieces, parseFen } from '../lib/chess'
import { createBotClient, type BotClient } from '../lib/chessBot/client'
import { ladderChoices, signed, type LadderChoice } from '../lib/chessBot/ladder'
import { Position, START_FEN, uciOf } from '../lib/chessBot/rules'
import { clearSavedGame, loadSavedGame, saveGame, type SavedBotGame } from '../lib/chessBot/savedGame'
import type { BotFinishResult, BotLevel, BotMe, BotResult, DuelSide, User } from '../types'
import ChessBoard from '../components/duels/ChessBoard'
import { MemberAvatar } from '../components/duels/DuelsBlock'
import { MoveList, PlayerStrip, SoundSwitch } from '../components/duels/GameParts'
import Button from '../components/ui/Button'
import LoadError from '../components/ui/LoadError'

// The bot answers at once on a fast machine: a short, uneven pause makes its
// move readable (and the board's slide visible) before the next one.
const PAUSE_MIN_MS = 500
const PAUSE_SPREAD_MS = 700

/** The game on this page: what the device keeps, and the server's answer once
 *  the result is in. */
interface LocalGame extends SavedBotGame {
  finished?: BotFinishResult
}

/** The game from the start. Stops at the first move it can't play: the caller
 *  compares lengths to tell a damaged copy. */
function replay(moves: string[]): Position {
  const pos = new Position()
  for (const uci of moves) if (!pos.play(uci)) break
  return pos
}

/** `game` with `uci` played, and its end if the board says it's over; null if
 *  the move isn't legal there. */
function withMove(game: LocalGame, uci: string): LocalGame | null {
  const pos = replay(game.moves)
  if (!pos.play(uci)) return null
  const status = pos.status()
  return { ...game, moves: [...game.moves, uci], ...(status.over ? { end: status.reason } : {}) }
}

const sideOf = (pos: Position): DuelSide => (pos.side === 1 ? 'white' : 'black')

/** The member's result as the board shows it, before the server confirms it. */
function boardResult(game: LocalGame, pos: Position): BotResult | null {
  if (game.end === 'resignation') return 'loss'
  const status = pos.status()
  if (!status.over) return null
  if (status.winner === 0) return 'draw'
  return (status.winner === 1) === (game.color === 'white') ? 'win' : 'loss'
}

/** Chess against the computer (lot E.6, backend bot_games.py): a ladder of
 *  bots, the member's Elo against them, and one game at a time. The bot plays
 *  in this page (lib/chessBot, in a worker); the server is told the moves when
 *  the game ends, replays them, and moves the Elo. The game is kept on this
 *  device meanwhile, so a reload resumes it. */
export default function BotGamePage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const me = useLoad(() => botApi.me(), [])
  const reloadMe = me.reload
  const userId = user?.id ?? null

  const [game, setGame] = useState<LocalGame | null>(null)
  // The server's open game when this device has no copy of it.
  const [foreign, setForeign] = useState<{ id: number; bot_elo: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  const [botFailed, setBotFailed] = useState(false)
  const [botTry, setBotTry] = useState(0)
  const [showLevels, setShowLevels] = useState(false)

  /** Sets the game and keeps the device's copy in step with it. */
  const keep = useCallback((next: LocalGame | null) => {
    setGame(next)
    if (userId === null) return
    if (next && !next.finished) {
      const { id, botElo, color, moves, end } = next
      saveGame(userId, { id, botElo, color, moves, ...(end ? { end } : {}) })
    } else {
      clearSavedGame(userId)
    }
  }, [userId])

  const send = useCallback(async (ended: LocalGame) => {
    if (!ended.end) return
    setSending(true)
    setSendFailed(false)
    try {
      const finished = await botApi.finish(ended.id, ended.moves, ended.end)
      keep({ ...ended, finished })
      reloadMe() // the ladder's stakes follow the new Elo
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      setSendFailed(true)
    } finally {
      setSending(false)
    }
  }, [keep, push, reloadMe, t])

  // Once per load of the page's data: resume this device's game, or offer to
  // give up one left open elsewhere. A ref, not state: StrictMode runs the
  // effect twice and the result must be sent once.
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || !me.data || userId === null) return
    restored.current = true
    const open = me.data.open_game
    const saved = loadSavedGame(userId)
    if (
      open && saved && saved.id === open.id && saved.botElo === open.bot_elo && saved.color === open.color
      && replay(saved.moves).played.length === saved.moves.length
    ) {
      setGame(saved)
      if (saved.end) send(saved)
      return
    }
    if (saved) clearSavedGame(userId)
    setForeign(open ? { id: open.id, bot_elo: open.bot_elo } : null)
  }, [me.data, userId, send])

  const moves = game?.moves
  const pos = useMemo(() => (moves ? replay(moves) : null), [moves])
  const status = useMemo(() => pos?.status() ?? null, [pos])
  const playing = !!game && !game.end && !!status && !status.over
  const botToMove = playing && sideOf(pos!) !== game!.color
  const myTurn = playing && !botToMove
  const thinking = botToMove && !botFailed
  const legalMoves = useMemo(() => (myTurn && pos ? pos.legalMoves().map(uciOf) : []), [myTurn, pos])

  // The computer's move: asked of the worker, shown after a human pause.
  const client = useRef<BotClient | null>(null)
  useEffect(() => () => {
    client.current?.dispose()
    client.current = null
  }, [])
  useEffect(() => {
    if (!game || !botToMove) return
    let cancelled = false
    let timer: number | undefined
    const asked = Date.now()
    const pause = PAUSE_MIN_MS + Math.random() * PAUSE_SPREAD_MS
    client.current ??= createBotClient()
    client.current.ask(game.moves, game.botElo).then(
      (choice) => {
        if (cancelled) return
        timer = window.setTimeout(() => {
          const next = withMove(game, choice.uci)
          if (!next) {
            setBotFailed(true)
            return
          }
          keep(next)
          if (next.end) send(next)
        }, Math.max(0, pause - (Date.now() - asked)))
      },
      () => {
        if (!cancelled) setBotFailed(true)
      },
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [game, botToMove, botTry, keep, send])

  const play = (uci: string) => {
    if (!game || !myTurn) return
    const next = withMove(game, uci)
    if (!next) return
    keep(next)
    if (next.end) send(next)
  }

  const resign = async () => {
    if (!game || !playing || !(await confirm({ message: t('duels.resignConfirm'), destructive: true }))) return
    const next: LocalGame = { ...game, end: 'resignation' }
    keep(next)
    send(next)
  }

  const begin = async (botElo: number) => {
    setBusy(true)
    try {
      const started = await botApi.start(botElo)
      if (started.abandoned) push(t('duels.bot.abandonedToast', { elo: started.abandoned.bot_elo }), 'info')
      setForeign(null)
      setBotFailed(false)
      setSendFailed(false)
      setShowLevels(false)
      keep({ id: started.game.id, botElo: started.game.bot_elo, color: started.game.color, moves: [] })
      reloadMe()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const giveUp = async () => {
    if (!foreign) return
    setBusy(true)
    try {
      await botApi.finish(foreign.id, [], 'resignation')
      setForeign(null)
      reloadMe()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  // The result never reached the server: drop this device's copy; the game
  // still open there comes back as one to give up.
  const forget = () => {
    keep(null)
    setSendFailed(false)
    restored.current = false
    reloadMe()
  }

  const retryBot = () => {
    client.current?.dispose()
    client.current = null
    setBotFailed(false)
    setBotTry((n) => n + 1)
  }

  const data = me.data
  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <Link to="/minigames" className="inline-flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground mb-6">
        <ArrowLeft size={14} />
        {t('duels.back')}
      </Link>

      {me.error && !data ? (
        <LoadError message={me.error} onRetry={me.retry} />
      ) : !data ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] items-start">
          <div className="min-w-0 space-y-2">
            {game && pos ? (
              <GameBoard game={game} pos={pos} user={user} legalMoves={legalMoves} inCheck={!!status?.check} onMove={play} />
            ) : (
              <ChessBoard fen={START_FEN} orientation={data.next_color} />
            )}
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] text-muted-foreground">{t('duels.credits')}</p>
              <SoundSwitch />
            </div>
          </div>

          {/* On a phone the lobby's buttons come before the empty board. */}
          <div className={`min-w-0 space-y-5 ${game ? '' : 'order-first lg:order-none'}`}>
            {game && pos ? (
              <GamePanel
                game={game} pos={pos} data={data} thinking={thinking} inCheck={!!status?.check && playing}
                playing={playing} sending={sending} sendFailed={sendFailed} botFailed={botFailed} busy={busy}
                onResign={resign} onResend={() => send(game)} onForget={forget} onRetryBot={retryBot}
                onStart={begin} showLevels={showLevels} onToggleLevels={() => setShowLevels((v) => !v)}
              />
            ) : (
              <Lobby
                data={data} foreign={foreign} busy={busy} onStart={begin} onGiveUp={giveUp}
                showLevels={showLevels} onToggleLevels={() => setShowLevels((v) => !v)}
              />
            )}
          </div>
        </div>
      )}
    </main>
  )
}

function BotAvatar() {
  return (
    <span aria-hidden="true" className="w-7 h-7 bg-muted border border-border flex-shrink-0 flex items-center justify-center">
      <Cpu size={14} className="text-accent" />
    </span>
  )
}

function GameBoard({ game, pos, user, legalMoves, inCheck, onMove }: {
  game: LocalGame
  pos: Position
  user: User | null
  legalMoves: string[]
  inCheck: boolean
  onMove: (uci: string) => void
}) {
  const { t } = useTranslation()
  const fen = pos.fen()
  const lost = useMemo(() => lostPieces(parseFen(fen)), [fen])
  const over = !!game.end
  const turn = sideOf(pos)
  const strip = (which: DuelSide) => {
    const isMe = which === game.color
    return (
      <PlayerStrip
        avatar={isMe ? <MemberAvatar user={user} /> : <BotAvatar />}
        name={isMe ? user?.username ?? '?' : t('duels.bot.botName', { elo: game.botElo })}
        side={which}
        toMove={!over && turn === which}
        isMe={isMe}
        taken={which === 'white' ? lost.b : lost.w}
      />
    )
  }
  return (
    <>
      {strip(game.color === 'white' ? 'black' : 'white')}
      <ChessBoard
        fen={fen}
        orientation={game.color}
        legalMoves={legalMoves}
        lastMove={game.moves[game.moves.length - 1] ?? null}
        turn={over ? null : turn}
        inCheck={inCheck}
        onMove={onMove}
      />
      {strip(game.color)}
    </>
  )
}

/** The member's Elo, with its "provisional" tag and their best win. */
function EloLine({ rating, provisional, bestWin }: { rating: number; provisional: boolean; bestWin: number | null }) {
  const { t } = useTranslation()
  return (
    <div>
      <p className="font-mono-label text-muted-foreground">{t('duels.bot.yourElo')}</p>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-4xl font-black tracking-tight text-foreground tabular-nums">{rating}</span>
        {provisional && (
          <span className="font-mono-label text-[10px] text-accent border border-accent/60 px-1.5 py-0.5">
            {t('duels.bot.provisional')}
          </span>
        )}
      </p>
      {provisional && <p className="text-xs text-muted-foreground mt-1">{t('duels.bot.provisionalHint')}</p>}
      {bestWin !== null && <p className="text-sm text-muted-foreground mt-1">{t('duels.bot.bestWin', { elo: bestWin })}</p>}
      <p className="text-[11px] text-muted-foreground/80 mt-1.5">{t('duels.bot.scaleNote')}</p>
    </div>
  )
}

/** The next game's buttons, with what each is worth, and every other bot of
 *  the ladder behind "Another level". */
function Ladder({ choices, levels, busy, onStart, showLevels, onToggleLevels }: {
  choices: LadderChoice[]
  levels: BotLevel[]
  busy: boolean
  onStart: (botElo: number) => void
  showLevels: boolean
  onToggleLevels: () => void
}) {
  const { t } = useTranslation()
  const at = (elo: number) => levels.find((l) => l.bot_elo === elo)
  const stakes = (level: BotLevel | undefined) =>
    level ? t('duels.bot.stakes', { win: signed(level.win), loss: signed(level.loss) }) : ''
  const stakesLong = (level: BotLevel | undefined) =>
    level ? t('duels.bot.stakesLong', { win: signed(level.win), draw: signed(level.draw), loss: signed(level.loss) }) : ''
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        {choices.map((c) => (
          <Button
            key={c.kind}
            type="button"
            variant={c.primary ? 'primary' : 'outline'}
            disabled={busy}
            onClick={() => onStart(c.botElo)}
            title={stakesLong(at(c.botElo))}
            className="w-full sm:w-auto"
          >
            {t(`duels.bot.${c.kind}`, { elo: c.botElo })}
            <span className="font-mono normal-case tracking-normal text-xs opacity-80">{stakes(at(c.botElo))}</span>
          </Button>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={showLevels}
        onClick={onToggleLevels}
        className="font-mono-label text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-4 min-h-[44px] sm:min-h-0"
      >
        {t('duels.bot.otherLevel')}
      </button>
      {showLevels && (
        <ul className="grid grid-cols-4 sm:grid-cols-5 xl:grid-cols-7 gap-2">
          {levels.map((level) => (
            <li key={level.bot_elo}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onStart(level.bot_elo)}
                aria-label={`${t('duels.bot.start', { elo: level.bot_elo })}. ${stakesLong(level)}`}
                title={stakesLong(level)}
                className="w-full border border-border px-1 py-2 text-center hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
              >
                <span className="block text-sm font-bold text-foreground tabular-nums">{level.bot_elo}</span>
                <span className="block font-mono text-[10px] text-muted-foreground">{stakes(level)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Lobby({ data, foreign, busy, onStart, onGiveUp, showLevels, onToggleLevels }: {
  data: BotMe
  foreign: { id: number; bot_elo: number } | null
  busy: boolean
  onStart: (botElo: number) => void
  onGiveUp: () => void
  showLevels: boolean
  onToggleLevels: () => void
}) {
  const { t } = useTranslation()
  const levels = data.levels.map((l) => l.bot_elo)
  const last = data.last_game
  const lastLine = last?.result === 'win' ? 'lastWin' : last?.result === 'loss' ? 'lastLoss' : 'lastDraw'
  return (
    <>
      <header>
        <div className="font-mono-label text-accent mb-1">{t('duels.bot.tagline')}</div>
        <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
          <Cpu size={20} strokeWidth={1.5} className="text-accent flex-shrink-0" aria-hidden="true" />
          {t('duels.bot.title')}
        </h1>
        <p className="text-sm text-muted-foreground mt-2">
          {t('duels.bot.intro', { min: levels[0], max: levels[levels.length - 1] })}
        </p>
      </header>

      <EloLine rating={data.rating} provisional={data.provisional} bestWin={data.best_win} />

      {last && last.result && (
        <p className="text-sm text-muted-foreground">
          <span className="font-mono-label text-[10px]">{t('duels.bot.lastGame')}</span>
          {' · '}
          <span className="text-foreground">{t(`duels.bot.${lastLine}`, { elo: last.bot_elo })}</span>
          {last.rating_before !== null && last.rating_after !== null && (
            <> · {t('duels.bot.eloChange', {
              before: last.rating_before, after: last.rating_after, delta: signed(last.rating_after - last.rating_before),
            })}</>
          )}
        </p>
      )}

      {foreign ? (
        <div role="alert" className="border border-accent/60 p-3 space-y-3">
          <p className="text-sm text-foreground">{t('duels.bot.otherDevice', { elo: foreign.bot_elo })}</p>
          <Button type="button" variant="danger" size="sm" disabled={busy} onClick={onGiveUp}>{t('duels.bot.giveUp')}</Button>
        </div>
      ) : (
        <Ladder
          choices={ladderChoices(last, levels, data.start)} levels={data.levels} busy={busy} onStart={onStart}
          showLevels={showLevels} onToggleLevels={onToggleLevels}
        />
      )}

      <p className="text-xs text-muted-foreground">{t('duels.bot.rules')}</p>
    </>
  )
}

function GamePanel({
  game, pos, data, thinking, inCheck, playing, sending, sendFailed, botFailed, busy,
  onResign, onResend, onForget, onRetryBot, onStart, showLevels, onToggleLevels,
}: {
  game: LocalGame
  pos: Position
  data: BotMe
  thinking: boolean
  inCheck: boolean
  playing: boolean
  sending: boolean
  sendFailed: boolean
  botFailed: boolean
  busy: boolean
  onResign: () => void
  onResend: () => void
  onForget: () => void
  onRetryBot: () => void
  onStart: (botElo: number) => void
  showLevels: boolean
  onToggleLevels: () => void
}) {
  const { t } = useTranslation()
  const done = game.finished
  const finished = done?.game
  const result = finished?.result ?? boardResult(game, pos)
  const reason = finished?.end_reason ?? game.end ?? null
  const level = data.levels.find((l) => l.bot_elo === game.botElo)
  const sans = useMemo(() => pos.played.map((p) => p.san), [pos])
  const heading = result === 'win' ? t('duels.bot.won') : result === 'loss' ? t('duels.bot.lost')
    : result === 'draw' ? t('duels.bot.drew') : thinking ? t('duels.bot.thinking') : t('duels.yourMove')

  return (
    <>
      <div aria-live="polite">
        <div className="font-mono-label text-accent mb-1">{t('duels.bot.versus', { elo: game.botElo })}</div>
        <h1 className={`text-2xl font-black tracking-tight break-words ${result === null && !thinking ? 'text-accent' : 'text-foreground'}`}>
          {heading}
        </h1>
        {result !== null && reason && reason !== 'abandoned' && (
          <p className="text-sm text-muted-foreground mt-1">{t(`duels.endReason.${reason}`)}</p>
        )}
        {inCheck && <p className="font-mono-label text-red-400 mt-1">{t('duels.check')}</p>}
        {playing && level && (
          <p className="text-sm text-muted-foreground mt-2">
            {t('duels.bot.atStake', { win: signed(level.win), loss: signed(level.loss) })}
          </p>
        )}
        {finished && finished.rating_before !== null && finished.rating_after !== null && (
          <p className="text-lg font-bold text-foreground mt-2 tabular-nums">
            {t('duels.bot.eloChange', {
              before: finished.rating_before, after: finished.rating_after,
              delta: signed(finished.rating_after - finished.rating_before),
            })}
          </p>
        )}
        {sending && <p role="status" className="font-mono-label text-muted-foreground mt-2 animate-pulse">{t('duels.bot.sending')}</p>}
      </div>

      {botFailed && playing && (
        <div role="alert" className="border border-red-600/60 p-3 space-y-3">
          <p className="text-sm text-foreground">{t('duels.bot.botError')}</p>
          <Button type="button" size="sm" onClick={onRetryBot}>{t('duels.bot.botRetry')}</Button>
        </div>
      )}

      {sendFailed && !sending && (
        <div role="alert" className="border border-red-600/60 p-3 space-y-3">
          <p className="text-sm text-foreground">{t('duels.bot.sendFailed')}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onResend}>{t('duels.bot.resend')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={onForget}>{t('duels.bot.forget')}</Button>
          </div>
        </div>
      )}

      {playing && (
        <div>
          <Button type="button" variant="danger" onClick={onResign}>{t('duels.resign')}</Button>
        </div>
      )}

      {done && finished && (
        <>
          <EloLine rating={done.rating} provisional={done.provisional} bestWin={done.best_win} />
          <Ladder
            choices={ladderChoices(finished, data.levels.map((l) => l.bot_elo), data.start)}
            levels={data.levels} busy={busy} onStart={onStart}
            showLevels={showLevels} onToggleLevels={onToggleLevels}
          />
        </>
      )}

      <MoveList sans={sans} />
    </>
  )
}
