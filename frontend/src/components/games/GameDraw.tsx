import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, Dices, RotateCw, Undo2, X } from 'lucide-react'
import Button from '../ui/Button'
import { DRAW_MS, prefersReducedMotion, randomIndex, reel } from '../../lib/gameDraw'
import type { GameLibraryEntry, GameSessionMember, GameSessionResult } from '../../types'

/** The reel's slow-down: quick at first, a long glide onto the game drawn. */
const REEL_EASING = 'cubic-bezier(0.12, 0.6, 0.1, 1)'

type Candidate = GameLibraryEntry & { missing?: GameSessionMember[] }

/** Whether the games one player lacks are in the draw before anyone chooses:
 *  yes when the whole group shares fewer than two, or nothing could be drawn. */
function nearByDefault(session: GameSessionResult | null): boolean {
  return !!session && session.games.length < 2 && session.near.length > 0
}

/** Pick randomly (lib/gameDraw.ts), at the top of Games › What do we play?
 *  since 1.6.0-rc5: before a session is built it points to the builder below
 *  (`onCompose`); then it draws one game among those the whole group owns, and
 *  the ones a single player lacks when the box is ticked, after names roll
 *  past in a window for 2–3 s. Only whoever draws sees it. "Not this one" sets
 *  the game aside and draws again among the rest; "Put them all back" undoes
 *  that; a new result or the box starts over. The reel is a strip of
 *  REEL_LENGTH rows moved by `transform`, so it costs the page nothing while
 *  it turns; with reduced motion the game drawn just fades in. */
export default function GameDraw({
  session,
  onCompose,
}: {
  session: GameSessionResult | null
  onCompose: () => void
}) {
  const { t } = useTranslation()
  const [withNear, setWithNear] = useState(() => nearByDefault(session))
  const [setAside, setSetAside] = useState<ReadonlySet<number>>(new Set())
  const [strip, setStrip] = useState<Candidate[] | null>(null)
  const [drawn, setDrawn] = useState<Candidate | null>(null)
  const [landed, setLanded] = useState(false)
  const stripRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const nearBoxId = useId()

  const candidates = useMemo<Candidate[]>(() => {
    if (!session) return []
    return withNear ? [...session.games, ...session.near] : session.games
  }, [session, withNear])
  const pool = useMemo(() => candidates.filter((g) => !setAside.has(g.game_id)), [candidates, setAside])
  const spinning = drawn !== null && !landed

  const clear = () => {
    window.clearTimeout(timer.current)
    setStrip(null)
    setDrawn(null)
    setLanded(false)
  }

  // A new session result brings its own default for the near games.
  useEffect(() => {
    setWithNear(nearByDefault(session))
  }, [session])
  // A new result, or the near games in or out: nothing set aside, nothing drawn.
  useEffect(() => {
    window.clearTimeout(timer.current)
    setStrip(null)
    setDrawn(null)
    setLanded(false)
    setSetAside(new Set())
  }, [candidates])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // The strip is drawn at its first row; once laid out, it glides to the last.
  useLayoutEffect(() => {
    const el = stripRef.current
    if (!el || !strip) return
    el.style.transition = 'none'
    el.style.transform = 'translateY(0)'
    void el.getBoundingClientRect()
    el.style.transition = `transform ${DRAW_MS}ms ${REEL_EASING}`
    el.style.transform = `translateY(-${((strip.length - 1) / strip.length) * 100}%)`
  }, [strip])

  const draw = (from: Candidate[]) => {
    if (from.length === 0) return
    const winner = from[randomIndex(from.length)]
    window.clearTimeout(timer.current)
    setDrawn(winner)
    if (prefersReducedMotion()) {
      setStrip(null)
      setLanded(true)
      return
    }
    setLanded(false)
    setStrip(reel(from, winner))
    timer.current = window.setTimeout(() => setLanded(true), DRAW_MS)
  }

  const notThisOne = () => {
    if (!drawn) return
    const next = new Set(setAside).add(drawn.game_id)
    setSetAside(next)
    draw(candidates.filter((g) => !next.has(g.game_id)))
  }

  const startOver = () => {
    clear()
    setSetAside(new Set())
  }

  const touch = 'min-h-[44px] sm:min-h-0'
  const nearCount = session?.near.length ?? 0
  const details = drawn && landed
    ? [
        drawn.genre,
        drawn.missing?.length ? t('games.missing', { names: drawn.missing.map((m) => m.username).join(', ') }) : null,
      ].filter(Boolean).join(' · ')
    : ''

  return (
    <section className="border border-border bg-card p-6" data-testid="game-draw">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <p className="font-mono-label text-accent flex items-center gap-1.5">
          <Dices size={13} strokeWidth={1.5} aria-hidden /> {t('games.draw.title')}
        </p>
        {candidates.length >= 2 && (
          <p className="font-mono-label text-[10px] text-muted-foreground">
            {t('games.draw.inPlay', { count: pool.length })}
          </p>
        )}
      </div>

      {!session ? (
        <>
          <p className="text-xs text-muted-foreground mb-3">{t('games.draw.idleHint')}</p>
          <Button type="button" size="sm" variant="outline" onClick={onCompose} className={touch}>
            <ArrowDown size={13} className="mr-1.5" aria-hidden /> {t('games.draw.compose')}
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground mb-3">{t('games.draw.hint')}</p>
          {nearCount > 0 && (
            <label htmlFor={nearBoxId} className={`flex items-center gap-2 text-xs text-foreground mb-3 cursor-pointer ${touch}`}>
              <input
                id={nearBoxId}
                aria-label={t('games.draw.withNear', { count: nearCount })}
                type="checkbox"
                checked={withNear}
                onChange={(e) => setWithNear(e.target.checked)}
                disabled={spinning}
                className="accent-accent"
              />
              {t('games.draw.withNear', { count: nearCount })}
            </label>
          )}

          {candidates.length < 2 ? (
            <p className="text-sm text-muted-foreground">{t('games.draw.notEnough')}</p>
          ) : (
            <>
              <div
                data-testid="game-draw-window"
                className={`relative h-14 overflow-hidden border bg-background mb-3 ${
                  landed ? 'border-accent motion-safe:animate-draw-land' : 'border-border'
                }`}
              >
                {strip ? (
                  <div ref={stripRef} className="absolute inset-x-0 top-0 will-change-transform" aria-hidden>
                    {strip.map((g, i) => (
                      <div key={i} className="h-14 flex items-center justify-center px-3">
                        <span
                          className={`text-lg font-black truncate transition-colors duration-300 ${
                            landed && i === strip.length - 1 ? 'text-accent' : 'text-foreground'
                          }`}
                        >
                          {g.name}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : drawn ? (
                  <div className="h-14 flex items-center justify-center px-3 animate-draw-fade">
                    <span className="text-lg font-black text-accent truncate">{drawn.name}</span>
                  </div>
                ) : (
                  <div className="h-14 flex items-center justify-center px-3">
                    <span className="font-mono-label text-muted-foreground">{t('games.draw.ready')}</span>
                  </div>
                )}
              </div>

              <p className="sr-only" aria-live="polite">
                {landed && drawn ? t('games.draw.result', { name: drawn.name }) : ''}
              </p>
              {details && (
                <p className="text-xs text-muted-foreground text-center -mt-1 mb-3" data-testid="game-draw-details">
                  {details}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {!drawn ? (
                  <Button type="button" size="sm" onClick={() => draw(pool)} className={touch}>
                    <Dices size={13} className="mr-1.5" aria-hidden /> {t('games.draw.button')}
                  </Button>
                ) : (
                  <>
                    {pool.length > 1 && (
                      <Button type="button" size="sm" onClick={() => draw(pool)} disabled={spinning} className={touch}>
                        <RotateCw size={13} className="mr-1.5" aria-hidden />{' '}
                        {spinning ? t('games.draw.rolling') : t('games.draw.again')}
                      </Button>
                    )}
                    {pool.length > 1 && (
                      <Button type="button" size="sm" variant="ghost" onClick={notThisOne} disabled={spinning} className={touch}>
                        <X size={13} className="mr-1.5" aria-hidden /> {t('games.draw.notThisOne')}
                      </Button>
                    )}
                    {setAside.size > 0 && (
                      <Button type="button" size="sm" variant="ghost" onClick={startOver} disabled={spinning} className={touch}>
                        <Undo2 size={13} className="mr-1.5" aria-hidden /> {t('games.draw.startOver')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
