import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useLoad } from '../hooks/useLoad'
import { duelsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { lostPieces, parseFen } from '../lib/chess'
import { remainingLabel, resultLabel, sideOf } from '../lib/duels'
import { parseUtc } from '../lib/formatDate'
import type { Duel, DuelAction, DuelSide } from '../types'
import ChessBoard from '../components/duels/ChessBoard'
import DuelChat from '../components/duels/DuelChat'
import { MemberAvatar } from '../components/duels/DuelsBlock'
import { MoveList, PlayerStrip, SoundSwitch } from '../components/duels/GameParts'
import Button from '../components/ui/Button'
import LoadError from '../components/ui/LoadError'

// The game is re-read with its revision number; the server answers 204 when
// nothing moved (one indexed read). Fast while it's being played, slower once
// nobody has moved for a while, and not at all while the tab is hidden.
const FAST_MS = 2_000
const SLOW_MS = 10_000
const IDLE_AFTER_MS = 5 * 60_000
// The deadlines on screen are recomputed this often.
const CLOCK_MS = 30_000

/** One duel: a challenge waiting for its answer, then the game (backend
 *  router_duels.py). Its two players play it; the rest of the crew watches. */
export default function DuelPage() {
  const { id } = useParams<{ id: string }>()
  const duelId = Number(id)
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const navigate = useNavigate()
  const game = useLoad(() => duelsApi.get(duelId), [duelId])
  const { setData, reload } = game
  const duel = game.data
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const revRef = useRef<number | null>(null)
  revRef.current = duel?.rev ?? null
  // A finished game is still followed while its players may write (the "GG").
  const live = duel?.status === 'active' || duel?.status === 'pending' || duel?.can_chat === true
  useEffect(() => {
    if (!live) return
    let stopped = false
    let timer: number | undefined
    let lastChange = Date.now()
    const schedule = () => {
      timer = window.setTimeout(tick, Date.now() - lastChange > IDLE_AFTER_MS ? SLOW_MS : FAST_MS)
    }
    const tick = async () => {
      if (stopped) return
      if (document.visibilityState === 'visible' && revRef.current !== null) {
        try {
          const next = await duelsApi.poll(duelId, revRef.current)
          if (stopped) return
          setOffline(false)
          if (next) {
            lastChange = Date.now()
            setData(next)
          }
        } catch {
          // Shown on the page, and tried again at the next tick.
          if (!stopped) setOffline(true)
        }
      }
      if (!stopped) schedule()
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      window.clearTimeout(timer)
      tick()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [duelId, live, setData])

  const run = async (call: () => Promise<Duel>, after?: (next: Duel) => void) => {
    setBusy(true)
    try {
      const next = await call()
      setData(next)
      after?.(next)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      reload()
    } finally {
      setBusy(false)
    }
  }
  const act = (action: DuelAction) => duel && run(() => duelsApi.act(duel.id, action))

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <Link to="/minigames" className="inline-flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground mb-6">
        <ArrowLeft size={14} />
        {t('duels.back')}
      </Link>

      {game.error ? (
        <LoadError message={game.error} onRetry={game.retry} />
      ) : game.loading || !duel ? (
        <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
      ) : duel.status === 'active' || duel.status === 'finished' ? (
        <GameView duel={duel} me={user?.id} now={now} busy={busy} offline={offline} act={act}
          play={(uci) => run(() => duelsApi.move(duel.id, uci, duel.ply))}
          chat={<DuelChat duel={duel} me={user ?? null} onChange={setData} />} />
      ) : (
        <ChallengeView duel={duel} me={user?.id} now={now} busy={busy} act={act}
          cancel={() => run(() => duelsApi.act(duel.id, 'cancel'), () => navigate('/minigames'))} />
      )}
    </main>
  )
}

function ChallengeView({ duel, me, now, busy, act, cancel }: {
  duel: Duel
  me: number | undefined
  now: number
  busy: boolean
  act: (action: DuelAction) => void
  cancel: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="border border-border p-6 max-w-xl space-y-4">
      <div className="flex items-center gap-3">
        <MemberAvatar user={duel.challenger} size="w-10 h-10" />
        <h1 className="text-xl font-black tracking-tight text-foreground min-w-0 break-words">
          {t('duels.challengeOf', { challenger: duel.challenger.username, opponent: duel.opponent.username })}
        </h1>
      </div>
      <p className="font-mono-label text-muted-foreground">{t('duels.daysPerMove', { count: duel.move_days })}</p>
      {duel.status !== 'pending' ? (
        <p className="text-sm text-muted-foreground">{t(`duels.status.${duel.status}`)}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t('duels.expiresIn', { time: remainingLabel(parseUtc(duel.expires_at).getTime() - now, t) })}
          </p>
          {duel.opponent.id === me ? (
            <div className="flex flex-wrap gap-3">
              <Button type="button" disabled={busy} onClick={() => act('accept')}>{t('duels.accept')}</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => act('decline')}>{t('duels.decline')}</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted-foreground">{t('duels.waitingFor', { name: duel.opponent.username })}</p>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>{t('duels.withdraw')}</Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function GameView({ duel, me, now, busy, offline, act, play, chat }: {
  duel: Duel
  me: number | undefined
  now: number
  busy: boolean
  offline: boolean
  act: (action: DuelAction) => void
  play: (uci: string) => void
  chat: ReactNode
}) {
  const { t } = useTranslation()
  const { confirm } = useConfirm()
  const side = sideOf(duel, me)
  const orientation: DuelSide = side ?? 'white'
  const active = duel.status === 'active'
  const myTurn = active && side !== null && duel.turn === side
  const lost = lostPieces(parseFen(duel.fen))
  const moves = duel.moves ?? []
  const lastMove = moves.length > 0 ? moves[moves.length - 1].uci : null
  const deadline = duel.move_deadline ? parseUtc(duel.move_deadline).getTime() : null
  const closes = duel.closes_at ? parseUtc(duel.closes_at).getTime() : null
  const overdue = deadline !== null && now > deadline
  const canClaim = active && side !== null && !myTurn && overdue
  const toMoveName = (duel.turn === 'white' ? duel.white : duel.black)?.username ?? '?'
  const opponent = side === 'white' ? duel.black : duel.white

  const strip = (which: DuelSide) => {
    const player = which === 'white' ? duel.white : duel.black
    return (
      <PlayerStrip
        avatar={<MemberAvatar user={player} />}
        name={player?.username ?? '?'}
        side={which}
        toMove={active && duel.turn === which}
        isMe={side === which}
        taken={which === 'white' ? lost.b : lost.w}
      />
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] items-start">
      <div className="min-w-0 space-y-2">
        {strip(orientation === 'white' ? 'black' : 'white')}
        <ChessBoard
          fen={duel.fen}
          orientation={orientation}
          legalMoves={myTurn ? duel.legal_moves : []}
          lastMove={lastMove}
          turn={duel.turn}
          inCheck={duel.in_check}
          busy={busy}
          onMove={play}
        />
        {strip(orientation)}
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] text-muted-foreground">{t('duels.credits')}</p>
          <SoundSwitch />
        </div>
      </div>

      <div className="min-w-0 space-y-5">
        <div aria-live="polite">
          <h1 className={`text-2xl font-black tracking-tight break-words ${myTurn ? 'text-accent' : 'text-foreground'}`}>
            {!active ? resultLabel(duel, t) : myTurn ? t('duels.yourMove') : t('duels.theirMove', { name: toMoveName })}
          </h1>
          {active && duel.in_check && <p className="font-mono-label text-red-400 mt-1">{t('duels.check')}</p>}
          {active && deadline !== null && (
            <p className="text-sm text-muted-foreground mt-2">
              {overdue ? t('duels.deadlinePassed') : t('duels.deadline', { time: remainingLabel(deadline - now, t) })}
              {overdue && closes !== null && closes > now && <> {t('duels.closesIn', { time: remainingLabel(closes - now, t) })}</>}
            </p>
          )}
          {active && side === null && <p className="text-sm text-muted-foreground mt-2">{t('duels.spectating')}</p>}
          {offline && <p role="status" className="font-mono-label text-red-400 mt-2">{t('duels.offline')}</p>}
        </div>

        {active && side !== null && (
          <div className="space-y-3">
            {duel.draw_offered_by !== null && duel.draw_offered_by !== me && (
              <div className="border border-accent/60 p-3 space-y-3">
                <p className="text-sm text-foreground">{t('duels.drawOfferedBy', { name: opponent?.username ?? '?' })}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={busy} onClick={() => act('draw-accept')}>{t('duels.acceptDraw')}</Button>
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => act('draw-decline')}>{t('duels.decline')}</Button>
                </div>
              </div>
            )}
            {duel.draw_offered_by === me && <p className="text-sm text-muted-foreground">{t('duels.drawOffered')}</p>}
            <div className="flex flex-wrap gap-2">
              {canClaim && (
                <Button type="button" disabled={busy} onClick={() => act('claim-timeout')}>{t('duels.claimWin')}</Button>
              )}
              {duel.draw_offered_by === null && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => act('draw-offer')}>{t('duels.offerDraw')}</Button>
              )}
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  if (await confirm({ message: t('duels.resignConfirm'), destructive: true })) act('resign')
                }}
              >
                {t('duels.resign')}
              </Button>
            </div>
          </div>
        )}

        {chat}

        <MoveList sans={moves.map((m) => m.san)} />
      </div>
    </div>
  )
}
