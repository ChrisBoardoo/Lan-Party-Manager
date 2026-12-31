import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Maximize2, Minimize2 } from 'lucide-react'
import QRCode from 'react-qr-code'
import { kioskApi } from '../lib/api'
import type { KioskSummary, KioskMatch, KioskStanding, KioskChampion, KioskTrophy, KioskTrophyVote, KioskMedia, KioskServer, KioskMerchItem, KioskSoundEvent, KioskFlashEvent, KioskCheckinEvent, KioskFloorplan } from '../types'
import { computeErgonomics, computeSeats } from '../lib/floorplanGeometry'
import { connectString } from '../lib/servers'
import { playAnnouncementChime, playChampionFanfare } from '../lib/kioskSound'
import { SOUNDBOARD_CUES, playCameraShutter, playSoundboardJingle, unlockSoundboardAudio } from '../lib/soundboardSynth'
import Confetti from '../components/kiosk/Confetti'
import LoveWall, { type ReactionBurst } from '../components/kiosk/LoveWall'
import LiveDrop from '../components/kiosk/LiveDrop'
import KioskFlashOverlay from '../components/kiosk/KioskFlashOverlay'
import { asUtc } from '../lib/kioskTime'
import { wifiQrPayload } from '../lib/wifiQr'
import TrophyIcon from '../components/trophies/TrophyIcon'
import { FramedAvatar } from '../components/ui/Framed'

const Floorplan3DCanvas = lazy(() => import('../components/floorplan/Floorplan3DCanvas'))
const Floorplan2DBlueprint = lazy(() => import('../components/floorplan/Floorplan2DBlueprint'))

const POLL_MS = 10_000
const SCENE_MS = 12_000
const FLOORPLAN_SCENE_MS = 18_000
const SWIPE_THRESHOLD_PX = 48
const CELEBRATION_MS = 15_000
const FLASH_MS = 9_000
// Trophy ceremony: a drumroll beat on the trophy's name, then the winner.
const CEREMONY_MS = 15_000
const SUSPENSE_MS = 3_500
// The #LoveWall stays up longer than a text scene: its reveal alone takes ~3s.
const WALL_SCENE_MS = 24_000
// A drop holds the screen this long. Drops start at most once per cooldown;
// whatever gets posted in between is grouped into the next one.
const DROP_MS = 9_000
const DROP_COOLDOWN_MS = 45_000
// Only this recent a post drops. An item that is new to the payload but older
// (a past photo that just became the crowd favourite, a post made while the
// kiosk was offline) simply joins the wall.
const DROP_MAX_AGE_MS = 3 * 60_000
// Reaction emojis float over their tile for a while after the poll that saw them.
const BURST_MS = 6_000
const MAX_FLOATS = 6

// A locked block time is wall-clock the organizer picked — show it literally.
const hhmm = (iso: string) => iso.slice(11, 16)

function parseIsoDayLocal(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
}

function localYmd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatScheduledDay(
  isoStart: string,
  isoEnd: string,
  serverTime: string,
  eventStartDate: string | undefined,
  eventEndDate: string | undefined,
  lang: string,
  t: (k: string, opts?: Record<string, unknown>) => string,
): { label: string; dayTag: string | null; isToday: boolean; isLive: boolean } {
  const blockYmd = isoStart.slice(0, 10)
  const blockDate = parseIsoDayLocal(blockYmd)
  const nowDate = new Date(serverTime)
  const safeNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate
  const todayYmd = localYmd(safeNow)
  const tomorrowDate = new Date(safeNow.getFullYear(), safeNow.getMonth(), safeNow.getDate() + 1, 12, 0, 0)
  const tomorrowYmd = localYmd(tomorrowDate)

  const isToday = blockYmd === todayYmd
  const isTomorrow = blockYmd === tomorrowYmd

  const nowHm = `${String(safeNow.getHours()).padStart(2, '0')}:${String(safeNow.getMinutes()).padStart(2, '0')}`
  const startHm = hhmm(isoStart)
  const endHm = hhmm(isoEnd)
  const endYmd = isoEnd.slice(0, 10)
  const isLive =
    (isToday && nowHm >= startHm && (endYmd > blockYmd || nowHm < endHm))
    || (endYmd === todayYmd && blockYmd < todayYmd && nowHm < endHm)

  let dayTag: string | null = null
  if (eventStartDate && eventEndDate && eventStartDate !== eventEndDate && blockDate) {
    const startDate = parseIsoDayLocal(eventStartDate)
    if (startDate) {
      const diffDays = Math.round((blockDate.getTime() - startDate.getTime()) / 86_400_000)
      if (diffDays >= 0 && diffDays < 30) {
        dayTag = t('kiosk.dayNumber', { n: diffDays + 1 })
      }
    }
  }

  if (!blockDate) {
    return { label: blockYmd, dayTag, isToday, isLive }
  }

  const locale = lang.startsWith('fr') ? 'fr-FR' : 'en-US'
  const shortDay = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric' }).format(blockDate)
  const fullShort = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(blockDate)

  const label = isToday
    ? `${t('kiosk.todayShort')} · ${shortDay}`
    : isTomorrow
      ? `${t('kiosk.tomorrowShort')} · ${shortDay}`
      : fullShort

  return { label, dayTag, isToday, isLive }
}

function useClock() {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [])
}

export default function Kiosk() {
  const [params] = useSearchParams()
  // #token= since 1.3.4 (kept out of access logs); ?token= for older links.
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || params.get('token') || ''
  const { t } = useTranslation()

  const [summary, setSummary] = useState<KioskSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sceneIndex, setSceneIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [floorplanShot, setFloorplanShot] = useState(0)
  const prevActiveSceneRef = useRef<string | null>(null)
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null)

  // Countdown clock-skew handling: remember the remaining time at poll and the
  // wall-clock instant we polled, then decrement locally.
  const polledAtRef = useRef(0)
  const countdownAtPollRef = useRef<number | null>(null)

  // "New since we connected" tracking — don't celebrate/flash the backlog on
  // first load, only things that appear while the kiosk is running.
  const seenAnnouncementsRef = useRef<Set<number> | null>(null)
  const lastChampionIdRef = useRef<number | null | undefined>(undefined)
  const lastSoundIdRef = useRef<string | null | undefined>(undefined)
  const [soundFlash, setSoundFlash] = useState<{ ev: KioskSoundEvent; until: number } | null>(null)
  const lastFlashIdRef = useRef<string | null | undefined>(undefined)
  const [flashLan, setFlashLan] = useState<{ ev: KioskFlashEvent; until: number } | null>(null)
  const lastCheckinIdRef = useRef<string | null | undefined>(undefined)
  const [checkinBanner, setCheckinBanner] = useState<{ ev: KioskCheckinEvent; until: number } | null>(null)
  const [audioEnabled, setAudioEnabled] = useState(false)
  const audioEnabledRef = useRef(false)
  audioEnabledRef.current = audioEnabled
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  )
  const canFullscreen =
    typeof document !== 'undefined' && typeof document.documentElement?.requestFullscreen === 'function'

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {})
    }
  }, [])
  // Trophy editions already on screen. Anything new is queued for a ceremony —
  // an admin revealing several in a row gets them one after the other.
  const seenTrophiesRef = useRef<Set<number> | null>(null)
  const ceremonyQueueRef = useRef<KioskTrophy[]>([])
  const [ceremony, setCeremony] = useState<{ trophy: KioskTrophy; until: number } | null>(null)

  // #LoveWall: each item's reaction counts at the last poll (null until the
  // first poll, adopted silently), posts waiting for their drop, the drop on
  // screen, and the reaction emojis waiting to float.
  const seenMediaRef = useRef<Map<number, Record<string, number>> | null>(null)
  const dropQueueRef = useRef<KioskMedia[]>([])
  const lastDropAtRef = useRef(0)
  const burstSeqRef = useRef(0)
  const preloadedRef = useRef(new Set<string>())
  const [drop, setDrop] = useState<{ id: number; more: number; until: number } | null>(null)
  const [bursts, setBursts] = useState<ReactionBurst[]>([])

  const [celebrateUntil, setCelebrateUntil] = useState(0)
  const [flash, setFlash] = useState<{ message: string; level: string; until: number } | null>(null)

  useClock()

  // ── Poll the summary ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!token) {
      setError('missing-token')
      return
    }
    let cancelled = false
    const poll = async () => {
      try {
        const data = await kioskApi.getSummary(token)
        if (cancelled) return
        setError(null)

        // Countdown baseline.
        if (data.countdown) {
          countdownAtPollRef.current = asUtc(data.countdown.target) - asUtc(data.server_time)
          polledAtRef.current = Date.now()
        } else {
          countdownAtPollRef.current = null
        }

        // Announcements → flash on anything new.
        const ids = new Set(data.announcements.map((a) => a.id))
        if (seenAnnouncementsRef.current === null) {
          seenAnnouncementsRef.current = ids // first load: adopt silently
        } else {
          const fresh = data.announcements.find((a) => !seenAnnouncementsRef.current!.has(a.id))
          if (fresh) {
            setFlash({ message: fresh.message, level: fresh.level, until: Date.now() + FLASH_MS })
            playAnnouncementChime()
          }
          seenAnnouncementsRef.current = ids
        }

        // Trophies → queue a ceremony for every newly revealed edition. An
        // un-reveal drops the id, so revealing it again replays the ceremony.
        const trophyIds = new Set(data.trophies.map((tr) => tr.edition_id))
        if (seenTrophiesRef.current === null) {
          seenTrophiesRef.current = trophyIds // first load: adopt silently
        } else {
          const seen = seenTrophiesRef.current
          ceremonyQueueRef.current.push(...data.trophies.filter((tr) => !seen.has(tr.edition_id)))
          seenTrophiesRef.current = trophyIds
        }

        // #LoveWall → queue a drop for each fresh post, float the emojis of each
        // new reaction.
        const prevMedia = seenMediaRef.current
        if (prevMedia !== null) {
          const serverNow = asUtc(data.server_time)
          const fresh = data.media.filter(
            (m) => !prevMedia.has(m.id) && !!m.created_at && serverNow - asUtc(m.created_at) < DROP_MAX_AGE_MS,
          )
          if (data.live_drop) dropQueueRef.current.push(...fresh)
          else dropQueueRef.current = []

          const now = Date.now()
          const freshBursts: ReactionBurst[] = []
          for (const m of data.media) {
            const before = prevMedia.get(m.id)
            if (!before) continue
            const emojis = m.reactions.flatMap((r) =>
              Array<string>(Math.max(0, r.count - (before[r.emoji] ?? 0))).fill(r.emoji),
            )
            if (emojis.length) {
              freshBursts.push({ key: ++burstSeqRef.current, mediaId: m.id, emojis: emojis.slice(0, MAX_FLOATS), until: now + BURST_MS })
            }
          }
          setBursts((prev) => [...prev.filter((b) => b.until > now), ...freshBursts])
        }
        seenMediaRef.current = new Map(
          data.media.map((m) => [m.id, Object.fromEntries(m.reactions.map((r) => [r.emoji, r.count]))]),
        )
        // Warm the browser cache, so a tile's reveal never waits on a download.
        // Only this poll's images are remembered: the kiosk runs all weekend,
        // and a set of every URL ever seen would only grow.
        const preloaded = new Set<string>()
        for (const m of data.media) {
          if (m.file_type !== 'image') continue
          if (!preloadedRef.current.has(m.url)) new Image().src = m.url
          preloaded.add(m.url)
        }
        preloadedRef.current = preloaded

        // Champion → celebrate when a new one is decided.
        const champId = data.champion?.tournament_id ?? null
        if (lastChampionIdRef.current === undefined) {
          lastChampionIdRef.current = champId // first load: adopt silently
        } else if (champId !== null && champId !== lastChampionIdRef.current) {
          setCelebrateUntil(Date.now() + CELEBRATION_MS)
          playChampionFanfare()
          lastChampionIdRef.current = champId
        } else {
          lastChampionIdRef.current = champId
        }

        // Soundboard → play jingle + show flash when a new trigger lands.
        const sbEv = data.soundboard_event ?? null
        if (lastSoundIdRef.current === undefined) {
          lastSoundIdRef.current = sbEv?.id ?? null
        } else if (sbEv && sbEv.id !== lastSoundIdRef.current) {
          lastSoundIdRef.current = sbEv.id
          setSoundFlash({ ev: sbEv, until: Date.now() + 5000 })
          if (audioEnabledRef.current) {
            playSoundboardJingle(sbEv.sound_id)
          }
        }

        // Flash LAN → instant full-screen photo drop + shutter sound.
        const flEv = data.flash_event ?? null
        if (lastFlashIdRef.current === undefined) {
          lastFlashIdRef.current = flEv?.id ?? null
        } else if (flEv && flEv.id !== lastFlashIdRef.current) {
          lastFlashIdRef.current = flEv.id
          setFlashLan({ ev: flEv, until: Date.now() + 10_000 })
          if (audioEnabledRef.current) {
            playCameraShutter()
          }
        }

        // Day-D Check-in → brief welcome banner on the big screen.
        const ciEv = data.checkin_event ?? null
        if (lastCheckinIdRef.current === undefined) {
          lastCheckinIdRef.current = ciEv?.id ?? null
        } else if (ciEv && ciEv.id !== lastCheckinIdRef.current) {
          lastCheckinIdRef.current = ciEv.id
          setCheckinBanner({ ev: ciEv, until: Date.now() + 8000 })
        }

        setSummary(data)
      } catch (e: any) {
        if (cancelled) return
        setError(e?.message?.includes('401') ? 'bad-token' : 'unreachable')
      }
    }
    poll()
    const id = setInterval(poll, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [token])

  // ── Build the available scenes from whatever data we have ─────────────────
  const scenes = useMemo(() => {
    if (!summary) return [] as string[]
    const s: string[] = []
    if (summary.event || summary.countdown) s.push('hero')
    if (summary.floorplan && summary.floorplan.tables.length > 0) s.push('floorplan')
    if (summary.matches.length) s.push('matches')
    if (summary.standings.length) s.push('standings')
    if (summary.arrivals.attendees.length) s.push('arrivals')
    if (summary.up_next.length) s.push('upnext')
    if (summary.gear && (summary.gear.bringing.length || summary.gear.needs.length)) s.push('gear')
    if (summary.media.length) s.push('lovewall')
    if (summary.champion) s.push('champion')
    if (summary.trophies.length) s.push('trophies')
    if (summary.wifi || summary.join_url) s.push('join')
    if (summary.servers?.length) s.push('servers')
    if (summary.merch?.length) s.push('merch')
    // Trophy night: while the votes are open, the turnout comes back every
    // third scene — first, then between every two others.
    if (summary.trophy_vote) {
      const withVote: string[] = []
      s.forEach((scene, i) => {
        if (i % 2 === 0) withVote.push('trophyvote')
        withVote.push(scene)
      })
      return withVote.length ? withVote : ['trophyvote']
    }
    return s
  }, [summary])

  const scenesLenRef = useRef(0)
  scenesLenRef.current = scenes.length

  const stepScene = useCallback((delta: number) => {
    const len = scenesLenRef.current
    if (len <= 1) return
    setSceneIndex((i) => (i + delta + len) % len)
  }, [])

  // ── Rotate scenes (auto-timer resets on manual step or pause toggle) ──────
  const currentSceneKey = scenes[sceneIndex]
  const sceneMs =
    currentSceneKey === 'lovewall'
      ? WALL_SCENE_MS
      : currentSceneKey === 'floorplan'
        ? FLOORPLAN_SCENE_MS
        : SCENE_MS
  useEffect(() => {
    if (scenes.length <= 1 || paused) return
    const id = setTimeout(() => setSceneIndex((i) => (i + 1) % scenes.length), sceneMs)
    return () => clearTimeout(id)
  }, [scenes.length, sceneIndex, sceneMs, paused])

  // Cycle to the next cinematic camera preset each time the 3D floorplan appears.
  useEffect(() => {
    if (currentSceneKey === 'floorplan' && prevActiveSceneRef.current !== 'floorplan') {
      setFloorplanShot((n) => (prevActiveSceneRef.current === null ? 0 : (n + 1) % 5))
    }
    if (currentSceneKey) prevActiveSceneRef.current = currentSceneKey
  }, [currentSceneKey])

  // Keyboard navigation for Desktop & LPM Desktop (Tauri): ←/→ step slides, Space/P pause.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault()
        stepScene(1)
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault()
        stepScene(-1)
      } else if (e.key === ' ' || e.key === 'p' || e.key === 'P') {
        e.preventDefault()
        setPaused((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stepScene])

  useEffect(() => {
    if (sceneIndex >= scenes.length) setSceneIndex(0)
  }, [scenes.length, sceneIndex])

  // Advance the ceremony queue on the 1s clock: the current one plays out its
  // full time, then the next revealed trophy (if any) takes the stage.
  useEffect(() => {
    if (ceremony && ceremony.until > Date.now()) return
    const next = ceremonyQueueRef.current.shift()
    if (next) setCeremony({ trophy: next, until: Date.now() + CEREMONY_MS })
    else if (ceremony) setCeremony(null)
  })

  // Expire the celebration / flash timers via the 1s clock re-render.
  const celebrating = celebrateUntil > Date.now() && !!summary?.champion
  const flashing = flash && flash.until > Date.now() ? flash : null
  const activeSoundFlash = soundFlash && soundFlash.until > Date.now() ? soundFlash.ev : null
  const activeFlashLan = flashLan && flashLan.until > Date.now() ? flashLan.ev : null

  // #LoveWall drop, on the 1s clock: the next queued post takes the screen once
  // nothing louder (announcement, trophy ceremony, champion) is on and the
  // cooldown is over. Everything queued meanwhile is grouped into it.
  useEffect(() => {
    if (drop) {
      if (drop.until <= Date.now()) setDrop(null)
      return
    }
    if (!summary || !dropQueueRef.current.length) return
    if (ceremony || flashing || celebrating) return
    if (Date.now() - lastDropAtRef.current < DROP_COOLDOWN_MS) return
    // Anything deleted since it was queued is skipped — moderation beats the queue.
    const live = new Set(summary.media.map((m) => m.id))
    const queued = dropQueueRef.current.filter((m) => live.has(m.id))
    dropQueueRef.current = []
    if (!queued.length) return
    const newest = queued.reduce((a, b) => (b.id > a.id ? b : a))
    setDrop({ id: newest.id, more: queued.length - 1, until: Date.now() + DROP_MS })
    lastDropAtRef.current = Date.now()
  })

  // ── Render ────────────────────────────────────────────────────────────────
  if (error === 'missing-token' || error === 'bad-token') {
    return (
      <KioskShell>
        <div className="text-center">
          <div className="font-mono-kiosk text-[1.2vw] text-accent mb-4">{t('kiosk.title')}</div>
          <h1 className="text-4xl font-black tracking-tighter mb-3">{t('kiosk.invalidTitle')}</h1>
          <p className="text-muted-foreground max-w-xl mx-auto">{t('kiosk.invalidBody')}</p>
        </div>
      </KioskShell>
    )
  }

  if (!summary) {
    return (
      <KioskShell>
        <div className="font-mono-kiosk text-[1.4vw] text-muted-foreground kiosk-pulse">
          {error === 'unreachable' ? t('kiosk.reconnecting') : t('common.loading')}
        </div>
      </KioskShell>
    )
  }

  const activeScene = celebrating ? 'champion' : scenes[sceneIndex] ?? 'idle'
  // Read from the live payload, so a post deleted mid-drop leaves the screen.
  const dropItem = drop ? summary.media.find((m) => m.id === drop.id) : undefined

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0]
    if (!touch) return
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    const touch = e.changedTouches[0]
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.3) {
      stepScene(dx < 0 ? 1 : -1)
    }
  }

  return (
    <KioskShell onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      {/* Ambient header — always visible so the room always has context. */}
      <KioskHeader
        summary={summary}
        live={summary.arrivals.online}
        audioEnabled={audioEnabled}
        paused={paused}
        onTogglePause={() => setPaused((v) => !v)}
        onToggleAudio={() => {
          if (!audioEnabled) unlockSoundboardAudio()
          setAudioEnabled((v) => !v)
        }}
        canFullscreen={canFullscreen}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />

      <div
        key={activeScene + (celebrating ? '-celebrate' : '')}
        className={`kiosk-scene flex-1 flex items-center justify-center relative ${
          activeScene === 'floorplan' ? 'px-[4vw] py-[2vh] min-h-0' : 'px-[6vw] py-[3vh]'
        }`}
      >
        {activeScene === 'hero' && <HeroScene summary={summary} countdownMs={liveCountdown(polledAtRef, countdownAtPollRef)} />}
        {activeScene === 'floorplan' && summary.floorplan && (
          <FloorplanScene floorplan={summary.floorplan} shot={floorplanShot} />
        )}
        {activeScene === 'matches' && <MatchesScene matches={summary.matches} />}
        {activeScene === 'standings' && <StandingsScene standings={summary.standings} />}
        {activeScene === 'arrivals' && <ArrivalsScene summary={summary} />}
        {activeScene === 'upnext' && <UpNextScene summary={summary} />}
        {activeScene === 'gear' && summary.gear && <GearScene gear={summary.gear} />}
        {activeScene === 'lovewall' && (
          <LoveWall
            media={summary.media}
            mediaTotal={summary.media_total}
            reactionsTotal={summary.media_reactions_total}
            serverTime={summary.server_time}
            joinBase={summary.join_url || window.location.origin}
            bursts={bursts.filter((b) => b.until > Date.now())}
          />
        )}
        {activeScene === 'join' && <JoinScene summary={summary} />}
        {activeScene === 'servers' && <ServersScene servers={summary.servers} />}
        {activeScene === 'merch' && summary.merch && <MerchScene items={summary.merch} />}
        {activeScene === 'trophies' && <TrophiesScene trophies={summary.trophies} />}
        {activeScene === 'trophyvote' && summary.trophy_vote && (
          <TrophyVoteScene vote={summary.trophy_vote} joinBase={summary.join_url || window.location.origin} />
        )}
        {activeScene === 'champion' && summary.champion && (
          <ChampionScene champion={summary.champion} celebrating={celebrating} />
        )}
        {activeScene === 'idle' && (
          <div className="font-mono-kiosk text-[1.6vw] text-muted-foreground kiosk-pulse">{t('kiosk.idle')}</div>
        )}
      </div>

      <SceneDots
        count={scenes.length}
        active={celebrating ? scenes.indexOf('champion') : sceneIndex}
        onSelect={(idx) => setSceneIndex(idx)}
      />

      {summary.show_signature !== false && (
        <div
          data-testid="kiosk-signature"
          className="fixed bottom-[1.8vh] right-[1.8vw] z-20 pointer-events-none flex items-center gap-2.5 bg-background/85 border border-border/60 px-2.5 py-1.5 opacity-85"
        >
          <div className="bg-white p-1 shrink-0">
            <QRCode value="https://lanpartymanager.com" size={34} level="M" />
          </div>
          <div className="font-mono-kiosk leading-tight max-w-[22vw]">
            {summary.crew_name && (
              <div className="text-[clamp(9px,0.78vw,13px)] font-black tracking-wider text-accent truncate">
                {summary.crew_name}
              </div>
            )}
            <div className="text-[clamp(9px,0.75vw,13px)] font-bold tracking-wider text-foreground truncate">
              LAN PARTY MANAGER
            </div>
            <div className="text-[clamp(8px,0.68vw,11px)] tracking-wider text-muted-foreground truncate">
              lanpartymanager.com
            </div>
          </div>
        </div>
      )}

      {drop && dropItem && (
        <LiveDrop key={dropItem.id} item={dropItem} more={drop.more} serverTime={summary.server_time} />
      )}
      {activeFlashLan && <KioskFlashOverlay key={activeFlashLan.id} event={activeFlashLan} />}
      {ceremony && <TrophyCeremony key={ceremony.trophy.edition_id} trophy={ceremony.trophy} />}
      {flashing && <AnnouncementFlash message={flashing.message} level={flashing.level} />}
      {activeSoundFlash && (
        <div className="fixed bottom-[4vh] left-1/2 -translate-x-1/2 z-50 px-[2.4vw] py-[1.4vh] bg-background/95 border-2 border-accent shadow-[0_0_24px_rgba(255,61,0,0.45)] flex items-center gap-[1.2vw]">
          <span className="text-[2.2vw] leading-none">
            {SOUNDBOARD_CUES.find((c) => c.id === activeSoundFlash.sound_id)?.emoji ?? '🔊'}
          </span>
          <div className="font-mono-kiosk">
            <span className="text-[1.1vw] text-accent">{activeSoundFlash.triggered_by}</span>
            <span className="text-[1.4vw] text-foreground font-black ml-3">
              {t(`soundboard.cue.${activeSoundFlash.sound_id}`)}
            </span>
          </div>
        </div>
      )}
      {checkinBanner && checkinBanner.until > Date.now() && !activeSoundFlash && (
        <div className="fixed bottom-[4vh] left-1/2 -translate-x-1/2 z-50 px-[2.4vw] py-[1.4vh] bg-background/95 border-2 border-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.45)] flex items-center gap-[1.2vw]">
          <span className="text-[2vw] leading-none text-emerald-400">✓</span>
          <div className="font-mono-kiosk">
            <span className="text-[1.4vw] text-foreground font-black">
              {t('kiosk.checkinWelcome', {
                username: checkinBanner.ev.username,
                seat: checkinBanner.ev.seat_number,
              })}
            </span>
          </div>
        </div>
      )}
    </KioskShell>
  )
}

// ── Countdown helper (reads refs live each render) ────────────────────────────
function liveCountdown(polledAt: React.MutableRefObject<number>, atPoll: React.MutableRefObject<number | null>): number | null {
  if (atPoll.current === null) return null
  return atPoll.current - (Date.now() - polledAt.current)
}

// ── Chrome ────────────────────────────────────────────────────────────────────
function KioskShell({
  children,
  onTouchStart,
  onTouchEnd,
}: {
  children: React.ReactNode
  onTouchStart?: (e: React.TouchEvent<HTMLDivElement>) => void
  onTouchEnd?: (e: React.TouchEvent<HTMLDivElement>) => void
}) {
  return (
    <div
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      className="fixed inset-0 bg-background text-foreground flex flex-col overflow-hidden touch-pan-y"
    >
      {children}
    </div>
  )
}

function KioskHeader({
  summary,
  live,
  audioEnabled,
  paused,
  onTogglePause,
  onToggleAudio,
  canFullscreen,
  isFullscreen,
  onToggleFullscreen,
}: {
  summary: KioskSummary
  live: number
  audioEnabled: boolean
  paused: boolean
  onTogglePause: () => void
  onToggleAudio: () => void
  canFullscreen: boolean
  isFullscreen: boolean
  onToggleFullscreen: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-between px-[4vw] pt-[3vh] shrink-0">
      <div className="font-mono-kiosk text-accent text-[1.4vw] tracking-widest flex items-center gap-[1vw] min-w-0">
        {summary.crew_name && (
          <>
            <span className="text-foreground font-black truncate">{summary.crew_name}</span>
            {summary.event && <span className="text-muted-foreground">·</span>}
          </>
        )}
        <span className="truncate">
          {summary.event ? summary.event.title : summary.crew_name ? '' : t('kiosk.title')}
        </span>
      </div>
      <div className="flex items-center gap-[1.6vw] font-mono-kiosk text-[1.2vw]">
        {paused && (
          <button
            type="button"
            onClick={onTogglePause}
            className="px-2.5 py-1 border border-amber-400/70 bg-amber-400/15 text-amber-300 text-[0.95vw] transition-colors"
            title={t('kiosk.navHint')}
          >
            ⏸ {t('kiosk.paused')}
          </button>
        )}
        <button
          type="button"
          onClick={onToggleAudio}
          className={`px-3 py-1 border text-[0.95vw] transition-colors ${
            audioEnabled
              ? 'border-accent/60 bg-accent/15 text-accent'
              : 'border-border bg-card/70 text-muted-foreground hover:text-foreground'
          }`}
        >
          {audioEnabled ? `🔊 ${t('soundboard.kioskAudioOn')}` : `🔇 ${t('soundboard.kioskAudioOff')}`}
        </button>
        {canFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? t('kiosk.fullscreenExit') : t('kiosk.fullscreenEnter')}
            aria-label={isFullscreen ? t('kiosk.fullscreenExit') : t('kiosk.fullscreenEnter')}
            className="px-2.5 py-1 border border-border bg-card/70 text-muted-foreground hover:text-foreground hover:border-foreground/50 text-[0.95vw] inline-flex items-center gap-1.5 transition-colors"
          >
            {isFullscreen ? <Minimize2 size={14} strokeWidth={1.75} /> : <Maximize2 size={14} strokeWidth={1.75} />}
          </button>
        )}
        <span className="flex items-center gap-2">
          <span className="w-[0.9vw] h-[0.9vw] bg-green-400 rounded-full kiosk-pulse" />
          {t('kiosk.online', { count: live })}
        </span>
        {summary.event && (
          <span className="text-muted-foreground">
            {t('kiosk.attending', { count: summary.arrivals.expected })}
          </span>
        )}
      </div>
    </div>
  )
}

function SceneDots({
  count,
  active,
  onSelect,
}: {
  count: number
  active: number
  onSelect: (index: number) => void
}) {
  const { t } = useTranslation()
  if (count <= 1) return null
  return (
    <div className="flex items-center justify-center gap-2 pb-[2.5vh] shrink-0">
      {Array.from({ length: count }).map((_, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onSelect(i)}
          aria-label={t('kiosk.goToSlide', { index: i + 1 })}
          aria-current={i === active ? 'step' : undefined}
          className="py-2 px-0.5 flex items-center justify-center cursor-pointer"
        >
          <span
            className={`block h-[0.55vh] min-h-[4px] transition-all duration-500 ${
              i === active ? 'w-[3vw] min-w-[24px] bg-accent' : 'w-[1vw] min-w-[10px] bg-border hover:bg-muted-foreground'
            }`}
          />
        </button>
      ))}
    </div>
  )
}

function FloorplanScene({ floorplan, shot }: { floorplan: KioskFloorplan; shot: number }) {
  const { t } = useTranslation()
  const [webglFallback, setWebglFallback] = useState(false)

  const seats = useMemo(
    () => computeSeats(floorplan.tables),
    [floorplan.tables],
  )
  const ergonomics = useMemo(
    () => computeErgonomics(floorplan.room_width_m, floorplan.room_depth_m, floorplan.tables),
    [floorplan.room_width_m, floorplan.room_depth_m, floorplan.tables],
  )
  const bookingsByKey = useMemo(
    () => new Map(floorplan.seats.map((s) => [s.seat_key, s])),
    [floorplan.seats],
  )
  const noop = useCallback(() => {}, [])

  return (
    <div className="w-full h-full flex flex-col gap-3 min-h-0" data-testid="kiosk-floorplan-scene" data-shot={shot}>
      <div className="flex flex-wrap items-baseline justify-between gap-3 shrink-0">
        <div className="font-mono-kiosk text-accent text-[clamp(12px,1.2vw,20px)] tracking-widest">
          {t('kiosk.floorplanTitle')}
        </div>
        <div className="flex items-center gap-4 font-mono-kiosk text-[clamp(11px,1.05vw,18px)] text-muted-foreground">
          <span>
            <span className="text-foreground font-bold">{floorplan.seats.length}</span>/{floorplan.total_seats}{' '}
            {t('kiosk.floorplanSeats')}
          </span>
          {floorplan.checked_in_count > 0 && (
            <span className="text-emerald-400">
              ✓ {t('kiosk.floorplanInRoom', { count: floorplan.checked_in_count })}
            </span>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 relative">
        <Suspense
          fallback={
            <div className="w-full h-full border border-border/60 bg-[#07070A] flex items-center justify-center font-mono-kiosk text-muted-foreground">
              {t('common.loading')}
            </div>
          }
        >
          {webglFallback ? (
            <Floorplan2DBlueprint
              roomWidthM={floorplan.room_width_m}
              roomDepthM={floorplan.room_depth_m}
              roomHeightM={floorplan.room_height_m}
              tables={floorplan.tables}
              markers={floorplan.markers}
              seats={seats}
              bookingsByKey={bookingsByKey}
              ergonomics={ergonomics}
              editMode={false}
              selectedTableId={null}
              selectedMarkerId={null}
              selectedSeatKey={null}
              onSelectTable={noop}
              onSelectMarker={noop}
              onUpdateTable={noop}
              onUpdateMarker={noop}
              onSeatClick={noop}
            />
          ) : (
            <Floorplan3DCanvas
              roomWidthM={floorplan.room_width_m}
              roomDepthM={floorplan.room_depth_m}
              roomHeightM={floorplan.room_height_m}
              tables={floorplan.tables}
              markers={floorplan.markers}
              seats={seats}
              bookingsByKey={bookingsByKey}
              editMode={false}
              kioskMode
              cinematicShot={shot}
              cinematicDurationMs={FLOORPLAN_SCENE_MS}
              selectedTableId={null}
              selectedMarkerId={null}
              selectedSeatKey={null}
              onSelectTable={noop}
              onSelectMarker={noop}
              onUpdateTable={noop}
              onUpdateMarker={noop}
              onSeatClick={noop}
              onWebglFallback={() => setWebglFallback(true)}
            />
          )}
        </Suspense>
      </div>
    </div>
  )
}

// ── Scenes ──────────────────────────────────────────────────────────────────
function Countdown({ ms }: { ms: number }) {
  const clamped = Math.max(0, ms)
  const s = Math.floor(clamped / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  const big = d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(h)}:${pad(m)}:${pad(sec)}`
  return <div className="font-mono-kiosk text-accent text-[8vw] leading-none tracking-tight tabular-nums">{big}</div>
}

function HeroScene({ summary, countdownMs }: { summary: KioskSummary; countdownMs: number | null }) {
  const { t } = useTranslation()
  return (
    <div className="text-center">
      {summary.countdown ? (
        <>
          <div className="font-mono-kiosk text-muted-foreground text-[1.6vw] mb-[2vh] tracking-widest">
            {t('kiosk.countingDownTo')}
          </div>
          <h1 className="text-[6vw] font-black tracking-tighter leading-none mb-[4vh]">
            {summary.countdown.label}
          </h1>
          {countdownMs !== null && <Countdown ms={countdownMs} />}
        </>
      ) : (
        <>
          <h1 className="text-[7vw] font-black tracking-tighter leading-none">
            {summary.event?.title ?? t('kiosk.title')}
          </h1>
          {summary.event?.location && (
            <div className="font-mono-kiosk text-muted-foreground text-[1.6vw] mt-[3vh]">
              {summary.event.location}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function TeamChip({ name, color, score, dim }: { name: string | null; color: string | null; score: number; dim?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={`flex-1 flex flex-col items-center gap-[2vh] ${dim ? 'opacity-60' : ''}`}>
      <span className="w-[3vw] h-[3vw]" style={{ backgroundColor: color || '#262626' }} />
      <span className="text-[2.6vw] font-black tracking-tight text-center leading-none">
        {name || t('kiosk.tbd')}
      </span>
      <span className="text-[6vw] font-black tabular-nums leading-none">{score}</span>
    </div>
  )
}

function MatchesScene({ matches }: { matches: KioskMatch[] }) {
  const { t } = useTranslation()
  const feature = matches[0]
  const rest = matches.slice(1, 5)
  return (
    <div className="w-full max-w-[80vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">
        {feature.status === 'in_progress' ? t('kiosk.nowPlaying') : t('kiosk.upNextMatch')}
        <span className="text-muted-foreground ml-4">
          {feature.tournament} · {t(`roundLabels.${feature.round}`, feature.round)}
        </span>
      </div>
      <div className="flex items-center gap-[4vw] mb-[3vh]">
        <div className="flex-1 space-y-[1vh]">
          <TeamChip {...feature.team_a} />
          {feature.seats_a && feature.seats_a.length > 0 && (
            <p className="font-mono-kiosk text-[1.1vw] text-muted-foreground">
              {t('floorplan.kioskSeats', { seats: feature.seats_a.map((n) => `#${n}`).join(', ') })}
            </p>
          )}
        </div>
        <span className="text-[3vw] font-black text-muted-foreground">{t('kiosk.vs')}</span>
        <div className="flex-1 space-y-[1vh]">
          <TeamChip {...feature.team_b} />
          {feature.seats_b && feature.seats_b.length > 0 && (
            <p className="font-mono-kiosk text-[1.1vw] text-muted-foreground">
              {t('floorplan.kioskSeats', { seats: feature.seats_b.map((n) => `#${n}`).join(', ') })}
            </p>
          )}
        </div>
      </div>
      {feature.predictions && (
        <div className="mb-[4vh] space-y-[1vh]">
          <div className="flex items-center justify-between font-mono-kiosk text-[1.2vw]">
            <span className="text-foreground tabular-nums">
              {feature.team_a.name || t('kiosk.tbd')} {feature.predictions.team_a_pct}%
            </span>
            <span className="text-accent tabular-nums">
              {t('predictions.kioskOdds', { xp: feature.predictions.total_xp, count: feature.predictions.count })}
            </span>
            <span className="text-foreground tabular-nums">
              {feature.predictions.team_b_pct}% {feature.team_b.name || t('kiosk.tbd')}
            </span>
          </div>
          <div className="h-[1vh] w-full bg-muted flex overflow-hidden border border-border">
            <div
              className="h-full bg-accent transition-[width] duration-500"
              style={{ width: `${feature.predictions.team_a_pct}%` }}
            />
            <div
              className="h-full bg-sky-500/80 transition-[width] duration-500"
              style={{ width: `${feature.predictions.team_b_pct}%` }}
            />
          </div>
        </div>
      )}
      {rest.length > 0 && (
        <div className="border-t border-border pt-[2vh] space-y-[1.4vh]">
          {rest.map((m, i) => (
            <div key={i} className="flex items-center justify-between gap-4 text-[1.4vw]">
              <span className="font-mono-kiosk text-muted-foreground">
                {m.tournament} · {t(`roundLabels.${m.round}`, m.round)}
              </span>
              <span className="font-black flex items-center gap-4">
                <span>
                  {m.team_a.name || t('kiosk.tbd')} <span className="text-muted-foreground mx-3">{t('kiosk.vs')}</span> {m.team_b.name || t('kiosk.tbd')}
                </span>
                {m.predictions && (
                  <span className="font-mono-kiosk text-[1vw] text-accent border border-accent/40 px-2 py-0.5 tabular-nums">
                    {m.predictions.team_a_pct}/{m.predictions.team_b_pct} · {m.predictions.total_xp} XP
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function StandingsScene({ standings }: { standings: KioskStanding[] }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[70vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">{t('kiosk.standings')}</div>
      <div className="space-y-[1.2vh]">
        {standings.map((s) => (
          <div key={s.rank} className="flex items-center gap-[2vw] text-[2vw]">
            <span className="font-mono-kiosk text-muted-foreground w-[3vw] tabular-nums">{s.rank}</span>
            <span className="w-[1.6vw] h-[1.6vw] shrink-0" style={{ backgroundColor: s.color || '#262626' }} />
            <span className="flex-1 font-black truncate">{s.team_name}</span>
            <span className="font-mono-kiosk text-muted-foreground text-[1.3vw] tabular-nums">
              {s.wins}{t('kiosk.winShort')} · {s.losses}{t('kiosk.lossShort')}{s.draws ? ` · ${s.draws}${t('kiosk.drawShort')}` : ''}
            </span>
            <span className="font-black text-accent w-[5vw] text-right tabular-nums">{s.points}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ArrivalsScene({ summary }: { summary: KioskSummary }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[80vw] text-center">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[1vh] tracking-widest">{t('kiosk.whosHere')}</div>
      <div className="text-[2.4vw] font-black mb-[4vh]">
        {t('kiosk.onlineOfExpected', { online: summary.arrivals.online, total: summary.arrivals.expected })}
      </div>
      <div className="flex flex-wrap justify-center gap-[1.6vw]">
        {summary.arrivals.attendees.map((a) => (
          <div key={a.username} className={`flex flex-col items-center gap-[0.8vh] ${a.online ? '' : 'opacity-40'}`}>
            <div className="relative">
              <FramedAvatar frame={a.frame ?? null} large keepSpace>
              {a.avatar_url ? (
                <img src={a.avatar_url} alt="" className="w-[5vw] h-[5vw] object-cover" />
              ) : (
                <div className="w-[5vw] h-[5vw] bg-muted flex items-center justify-center font-black text-[2vw]">
                  {a.username.charAt(0).toUpperCase()}
                </div>
              )}
              </FramedAvatar>
              {a.online && <span className="absolute -bottom-1 -right-1 w-[1.2vw] h-[1.2vw] bg-green-400 border-2 border-background rounded-full" />}
            </div>
            <span className="font-mono-kiosk text-[1vw] truncate max-w-[6vw]">{a.username}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function UpNextScene({ summary }: { summary: KioskSummary }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="w-full max-w-[78vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">{t('kiosk.scheduled')}</div>
      <div className="space-y-[2vh]">
        {summary.up_next.map((b, i) => {
          const info = formatScheduledDay(
            b.locked_start,
            b.locked_end,
            summary.server_time,
            summary.event?.start_date,
            summary.event?.end_date,
            i18n.resolvedLanguage ?? i18n.language ?? 'en',
            t,
          )
          return (
            <div key={i} className="flex items-center gap-[1.8vw] border-b border-border pb-[1.6vh]">
              <div className="flex items-center gap-[0.6vw] min-w-[15vw] flex-shrink-0">
                {info.dayTag && (
                  <span
                    className={`font-mono-kiosk text-[1vw] px-[0.6vw] py-[0.35vh] border ${
                      info.isToday
                        ? 'border-accent bg-accent text-accent-foreground font-black'
                        : 'border-border bg-muted/60 text-muted-foreground'
                    }`}
                  >
                    {info.dayTag}
                  </span>
                )}
                <span
                  className={`font-mono-kiosk text-[1.15vw] px-[0.75vw] py-[0.35vh] border whitespace-nowrap ${
                    info.isToday
                      ? 'border-accent/60 bg-accent/15 text-accent font-bold'
                      : 'border-border bg-card text-foreground/85'
                  }`}
                >
                  {info.label}
                </span>
              </div>
              <span className={`font-mono-kiosk text-[2vw] tabular-nums flex-shrink-0 ${info.isToday ? 'text-accent' : 'text-foreground/90'}`}>
                {hhmm(b.locked_start)}
              </span>
              <div className="flex items-center gap-[1vw] flex-1 min-w-0">
                <span className="text-[2.5vw] font-black truncate">{b.game}</span>
                {info.isLive && (
                  <span className="font-mono-kiosk text-[1vw] px-[0.6vw] py-[0.3vh] bg-accent text-accent-foreground font-black tracking-widest flex-shrink-0 kiosk-pulse">
                    {t('kiosk.liveNow')}
                  </span>
                )}
              </div>
              <span className="font-mono-kiosk text-muted-foreground text-[1.3vw] tabular-nums flex-shrink-0">
                {hhmm(b.locked_start)}–{hhmm(b.locked_end)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function GearScene({ gear }: { gear: NonNullable<KioskSummary['gear']> }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[80vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">{t('kiosk.gearHeading')}</div>
      <div className="flex flex-wrap gap-[1.2vw] mb-[4vh]">
        {gear.bringing.map((g, i) => (
          <div key={i} className="border border-border px-[1.4vw] py-[1.2vh]">
            <div className="text-[1.8vw] font-black leading-none">{g.name}</div>
            {g.by && <div className="font-mono-kiosk text-muted-foreground text-[1vw] mt-[0.6vh]">{g.by}</div>}
          </div>
        ))}
      </div>
      {gear.needs.length > 0 && (
        <div>
          <div className="font-mono-kiosk text-accent text-[1.2vw] mb-[1.5vh] tracking-widest kiosk-pulse">{t('kiosk.gearStillNeeded')}</div>
          <div className="text-[2.4vw] font-black leading-tight">{gear.needs.join(' · ')}</div>
        </div>
      )}
    </div>
  )
}

// "Join the LAN": guest WiFi + the app + straight to the photo upload. Each QR
// is sized off the viewport so it stays scannable from a few metres away, and
// the WiFi credentials are also printed large — laptops can't scan a QR.
function JoinScene({ summary }: { summary: KioskSummary }) {
  const { t } = useTranslation()
  const base = summary.join_url || window.location.origin
  const blocks: { key: string; value: string; label: string; detail?: React.ReactNode }[] = []
  if (summary.wifi) {
    blocks.push({
      key: 'wifi',
      value: wifiQrPayload(summary.wifi),
      label: `📶 ${t('kiosk.joinWifi')}`,
      detail: (
        <>
          <div className="text-[2.4vw] font-black leading-tight break-all">{summary.wifi.ssid}</div>
          <div className="font-mono text-[1.8vw] text-accent mt-[1vh] break-all">
            {summary.wifi.password
              ? <><span className="font-mono-kiosk text-muted-foreground text-[1vw] mr-3">{t('kiosk.joinPassword')}</span>{summary.wifi.password}</>
              : <span className="font-mono-kiosk text-muted-foreground text-[1.2vw]">{t('kiosk.joinOpenNetwork')}</span>}
          </div>
        </>
      ),
    })
  }
  blocks.push({ key: 'app', value: base, label: `📱 ${t('kiosk.joinApp')}` })
  blocks.push({ key: 'photo', value: `${base}/media`, label: `📸 ${t('kiosk.joinPhoto')}` })

  return (
    <div className="w-full">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[5vh] tracking-widest text-center">{t('kiosk.joinTitle')}</div>
      <div className="flex items-start justify-center gap-[5vw]">
        {blocks.map((b) => (
          <div key={b.key} className="flex flex-col items-center text-center max-w-[26vw]">
            <div className="bg-white p-[1.2vh]" style={{ width: 'min(30vh, 22vw)' }}>
              <QRCode value={b.value} size={256} style={{ width: '100%', height: 'auto' }} viewBox="0 0 256 256" />
            </div>
            <div className="font-mono-kiosk text-[1.4vw] mt-[2.5vh] mb-[1vh]">{b.label}</div>
            {b.detail}
          </div>
        ))}
      </div>
    </div>
  )
}

// The crew's game servers, big enough to read from the back of the room: what
// to type in the game. Never a password — the server doesn't send one here.
function ServersScene({ servers }: { servers: KioskServer[] }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[80vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">{t('kiosk.serversHeading')}</div>
      <div className="space-y-[2vh]">
        {servers.slice(0, 8).map((s, i) => (
          <div key={i} className="flex items-baseline gap-[2vw] border-b border-border pb-[1.6vh]">
            <span className="text-[2.4vw] font-black flex-1 min-w-0 truncate">
              {s.game}
              {s.name && <span className="font-normal text-muted-foreground"> · {s.name}</span>}
            </span>
            {/* Capped so a long host name wraps instead of squeezing the game's name to nothing. */}
            <span className="font-mono text-accent text-[2.2vw] tabular-nums text-right break-all max-w-[55%]">{connectString(s)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// The crew's merch (backend merch_kiosk_enabled): the items in big and who wears
// them. No price and no link — nobody clicks a projector.
function MerchScene({ items }: { items: KioskMerchItem[] }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[86vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[3vh] tracking-widest">{t('kiosk.merchHeading')}</div>
      <div className="flex justify-center gap-[3vw]">
        {items.map((item, i) => (
          <div key={i} className="flex-1 min-w-0 max-w-[24vw]">
            <img src={item.photo_url} alt={item.name} className="w-full aspect-[4/5] object-cover border border-border" />
            <div className="text-[1.8vw] font-black leading-tight mt-[1.5vh] truncate">{item.name}</div>
            {item.owners_total > 0 && (
              <div className="flex items-center gap-[0.6vw] mt-[1vh]">
                <div className="flex -space-x-[0.4vw] shrink-0">
                  {item.owners.slice(0, 6).map((o) =>
                    o.avatar_url ? (
                      <img key={o.username} src={o.avatar_url} alt="" className="w-[2.2vw] h-[2.2vw] object-cover border border-background" />
                    ) : (
                      <span key={o.username} className="w-[2.2vw] h-[2.2vw] bg-muted border border-background flex items-center justify-center text-[0.9vw] font-bold text-muted-foreground">
                        {o.username[0]?.toUpperCase()}
                      </span>
                    ),
                  )}
                </div>
                <span className="font-mono-kiosk text-muted-foreground text-[1vw] truncate">
                  {t('kiosk.merchWorn', { count: item.owners_total })}
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function ChampionScene({ champion, celebrating }: { champion: KioskChampion; celebrating: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="text-center relative w-full h-full flex flex-col items-center justify-center">
      <Confetti run={celebrating} />
      <div className="text-[8vw] leading-none mb-[2vh]">🏆</div>
      <div className="font-mono-kiosk text-accent text-[1.6vw] mb-[2vh] tracking-widest">{t('kiosk.champion')}</div>
      <div className="flex items-center justify-center gap-[1.5vw] mb-[2vh]">
        <span className="w-[2.6vw] h-[2.6vw]" style={{ backgroundColor: champion.color || '#FF3D00' }} />
        <h1 className="text-[6vw] font-black tracking-tighter leading-none">{champion.team_name}</h1>
      </div>
      {champion.members.length > 0 && (
        <div className="font-mono-kiosk text-muted-foreground text-[1.6vw]">{champion.members.join(' · ')}</div>
      )}
      <div className="font-mono-kiosk text-muted-foreground text-[1.2vw] mt-[3vh]">{champion.game_name}</div>
    </div>
  )
}

// The LAN's roll of honour so far — every revealed trophy and its winner(s).
function TrophiesScene({ trophies }: { trophies: KioskTrophy[] }) {
  const { t } = useTranslation()
  return (
    <div className="w-full max-w-[80vw]">
      <div className="font-mono-kiosk text-accent text-[1.4vw] mb-[4vh] tracking-widest">{t('kiosk.trophiesHeading')}</div>
      <div className="grid grid-cols-2 gap-x-[4vw] gap-y-[3vh]">
        {trophies.map((tr) => (
          <div key={tr.edition_id} className="flex items-center gap-[1.5vw]">
            <TrophyIcon trophy={tr} className="w-[5vw] h-[5vw] text-[4vw]" />
            <div className="min-w-0">
              <div className="font-mono-kiosk text-muted-foreground text-[1.1vw] truncate">{tr.name}</div>
              <div className="text-[2.4vw] font-black leading-tight truncate">
                {tr.winners.map((w) => w.username).join(' · ')}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// Trophy night in progress: how far the room's vote has got — counts only,
// never who has or hasn't voted — and a QR code to go and vote.
function TrophyVoteScene({ vote, joinBase }: { vote: KioskTrophyVote; joinBase: string }) {
  const { t } = useTranslation()
  const everyone = vote.eligible > 0 && vote.done >= vote.eligible
  const pct = (n: number) => (vote.eligible ? Math.min(100, Math.round((n / vote.eligible) * 100)) : 0)
  return (
    <div className="w-full max-w-[84vw] flex items-center gap-[5vw]">
      <div className="flex-1 min-w-0">
        <div className="font-mono-kiosk text-accent text-[1.4vw] tracking-widest mb-[1.5vh]">{t('kiosk.trophyVoteKicker')}</div>
        <h1 className="text-[5.5vw] font-black tracking-tighter leading-none mb-[3vh]">
          {everyone ? t('kiosk.trophyVoteAllIn') : t('kiosk.trophyVoteTitle')}
        </h1>
        <div className="flex items-baseline gap-[1vw] mb-[1.5vh]">
          <span className="text-[6vw] font-black leading-none text-accent tabular-nums">{vote.done}</span>
          <span className="text-[3vw] font-black leading-none text-muted-foreground tabular-nums">/ {vote.eligible}</span>
          <span className="font-mono-kiosk text-muted-foreground text-[1.3vw] ml-[1vw]">{t('kiosk.trophyVoteDone')}</span>
        </div>
        <div className="h-[1.2vh] bg-muted mb-[4vh]">
          <div className="h-full bg-accent transition-all duration-700" style={{ width: `${pct(vote.done)}%` }} />
        </div>
        <div className="grid grid-cols-2 gap-x-[3vw] gap-y-[2.2vh]">
          {vote.trophies.map((tr) => (
            <div key={tr.edition_id} className="flex items-center gap-[1vw] min-w-0">
              <TrophyIcon trophy={tr} className="w-[3.2vw] h-[3.2vw] text-[2.6vw]" />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-[1vw]">
                  <span className="text-[1.4vw] font-bold truncate">{tr.name}</span>
                  <span className="font-mono-kiosk text-muted-foreground text-[1.1vw] tabular-nums shrink-0">{tr.voters}/{vote.eligible}</span>
                </div>
                <div className="h-[0.6vh] bg-muted mt-[0.8vh]">
                  <div className="h-full bg-accent/80 transition-all duration-700" style={{ width: `${pct(tr.voters)}%` }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      {!everyone && (
        <div className="flex flex-col items-center shrink-0">
          <div className="bg-white p-[1vw]">
            <QRCode value={joinBase} size={256} style={{ width: '14vw', height: '14vw' }} viewBox="0 0 256 256" />
          </div>
          <div className="font-mono-kiosk text-muted-foreground text-[1.1vw] mt-[2vh] text-center max-w-[18vw]">
            {t('kiosk.trophyVoteCta')}
          </div>
        </div>
      )}
    </div>
  )
}

// Full-screen reveal: the trophy's name first, a beat of suspense, then the
// winner(s) with confetti and the fanfare. Keyed by edition id, so each queued
// trophy starts from the suspense phase.
function TrophyCeremony({ trophy }: { trophy: KioskTrophy }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    playAnnouncementChime()
    const id = setTimeout(() => {
      setRevealed(true)
      playChampionFanfare()
    }, SUSPENSE_MS)
    return () => clearTimeout(id)
  }, [])

  return (
    <div className="kiosk-flash fixed inset-0 z-40 bg-background flex flex-col items-center justify-center px-[6vw] text-center">
      <Confetti run={revealed} />
      <TrophyIcon trophy={trophy} className="w-[12vw] h-[12vw] text-[10vw] mb-[3vh]" />
      <div className="font-mono-kiosk text-accent text-[1.6vw] tracking-widest mb-[1.5vh]">{t('kiosk.trophyAwardedTo')}</div>
      <h1 className="text-[5vw] font-black tracking-tighter leading-none mb-[5vh]">{trophy.name}</h1>
      {!revealed ? (
        <div className="text-[6vw] leading-none kiosk-pulse" aria-hidden="true">🥁</div>
      ) : (
        <div className="kiosk-scene flex flex-wrap items-start justify-center gap-[4vw]">
          {trophy.winners.map((w) => (
            <div key={w.username} className="flex flex-col items-center max-w-[40vw]">
              <div className="mb-[2vh]">
              <FramedAvatar frame={w.frame ?? null} large keepSpace>
              {w.avatar_url ? (
                <img src={w.avatar_url} alt="" className="w-[9vw] h-[9vw] object-cover" />
              ) : (
                <div className="w-[9vw] h-[9vw] bg-muted flex items-center justify-center font-black text-[4vw]">
                  {w.username.charAt(0).toUpperCase()}
                </div>
              )}
              </FramedAvatar>
              </div>
              <div className="text-[5vw] font-black tracking-tighter leading-none text-accent">{w.username}</div>
              {w.citation && (
                <div className="text-[1.6vw] text-muted-foreground italic mt-[2vh]">« {w.citation} »</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function AnnouncementFlash({ message, level }: { message: string; level: string }) {
  const { t } = useTranslation()
  const alert = level === 'alert'
  return (
    <div
      className={`kiosk-flash fixed inset-0 z-50 flex flex-col items-center justify-center px-[8vw] ${alert ? 'bg-accent text-accent-foreground' : 'bg-foreground text-background'}`}
    >
      <div className="font-mono-kiosk text-[1.6vw] mb-[3vh] tracking-widest opacity-70">
        {alert ? t('kiosk.alert') : t('kiosk.announcement')}
      </div>
      <div className="text-[5vw] font-black tracking-tighter text-center leading-tight">{message}</div>
    </div>
  )
}
