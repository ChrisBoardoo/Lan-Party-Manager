import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ChevronUp, Download, Monitor, Settings2, Table2, TrendingUp } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { eventsApi } from '../lib/api'
import { isEmbeddedInDesktop } from '../lib/desktopBridge'
import { eventInProgress } from '../lib/eventDates'
import type { LanEvent } from '../types'
import ExternalLink from './ui/ExternalLink'
import LolEvolutionPanel from './LolEvolutionPanel'
import LolLanStats from './LolLanStats'
import RiotIdCard from './RiotIdCard'

// The site's download section rather than the .msi itself: the installer's
// file name carries the version, so a direct link would go stale on every bump.
const DESKTOP_DOWNLOAD_URL = 'https://www.lanpartymanager.com/#desktop'

// Games > League of Legends tracker (the page's first tab when lol_stats is on):
// the two things a member sets up before the LAN — Riot ID, desktop app — then
// the stats of the games their apps sent, all LANs or one (LolLanStats).
export default function LolTrackerTab() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const inDesktop = isEmbeddedInDesktop()
  const hasRiot = Boolean(user?.riot_id)
  const [setupOpen, setSetupOpen] = useState(() => !(hasRiot || inDesktop))
  const [events, setEvents] = useState<LanEvent[]>([])
  const [liveId, setLiveId] = useState<number | undefined>(undefined)
  const [eventId, setEventId] = useState<number | undefined>(undefined)
  const [scopeReady, setScopeReady] = useState(false)
  const [viewMode, setViewMode] = useState<'table' | 'curves'>('table')

  // Global by default; during a LAN, that LAN — so what the crew looks at
  // starts from zero every LAN without anything being reset. The table waits
  // for this choice rather than flashing the global stats first.
  useEffect(() => {
    eventsApi
      .getAll()
      .then((es) => {
        setEvents([...es].sort((a, b) => b.start_date.localeCompare(a.start_date)))
        const live = eventInProgress(es)?.id
        setLiveId(live)
        setEventId(live)
      })
      .catch(() => setEvents([]))
      .finally(() => setScopeReady(true))
  }, [])

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="border border-border bg-card/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className={`font-mono-label flex items-center gap-1.5 ${hasRiot ? 'text-green-400' : 'text-muted-foreground'}`}>
              {hasRiot ? <Check size={12} strokeWidth={2.2} /> : <Settings2 size={12} />}
              {hasRiot ? user?.riot_id : t('games.lol.setupRiotMissing')}
            </span>
            <span className={`font-mono-label flex items-center gap-1.5 ${inDesktop ? 'text-accent' : 'text-muted-foreground'}`}>
              <Monitor size={12} strokeWidth={1.6} />
              {inDesktop ? t('games.lol.desktopReady') : t('games.lol.setupDesktopWeb')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSetupOpen((v) => !v)}
            className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            {setupOpen ? t('games.lol.setupHide') : t('games.lol.setupConfigure')}
            {setupOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>

        {setupOpen && (
          <>
            <p className="text-sm text-muted-foreground">{t('games.lol.setupIntro')}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <RiotIdCard />
              <DesktopAppCard />
            </div>
          </>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-grid grid-cols-2 gap-px bg-border border border-border" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 font-mono-label text-xs transition-colors ${
              viewMode === 'table'
                ? 'bg-accent text-accent-foreground'
                : 'bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            <Table2 size={13} strokeWidth={1.6} />
            {t('statsCurves.viewTable')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'curves'}
            onClick={() => setViewMode('curves')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 font-mono-label text-xs transition-colors ${
              viewMode === 'curves'
                ? 'bg-accent text-accent-foreground'
                : 'bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            <TrendingUp size={13} strokeWidth={1.6} />
            {t('statsCurves.viewCurves')}
          </button>
        </div>

        {viewMode === 'table' && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="font-mono-label text-muted-foreground">{t('tournaments.stats.scope')}</label>
            <select
              value={eventId ?? ''}
              onChange={(e) => setEventId(e.target.value ? Number(e.target.value) : undefined)}
              className="h-10 px-3 bg-input border border-border text-foreground text-sm focus:border-accent outline-none"
            >
              <option value="">{t('tournaments.stats.scopeGlobal')}</option>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}{e.id === liveId ? ` · ${t('games.lol.inProgress')}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {!scopeReady ? (
        <div className="h-40 bg-muted animate-pulse" />
      ) : viewMode === 'curves' ? (
        <LolEvolutionPanel events={events} initialEventId={eventId} />
      ) : (
        <LolLanStats eventId={eventId} scopeName={events.find((e) => e.id === eventId)?.title} />
      )}
    </div>
  )
}

// Inside the desktop app there's nothing to install — only the shell's own
// switch to point at. In a browser we can't tell whether it's installed, so
// the card always offers the download.
function DesktopAppCard() {
  const { t } = useTranslation()

  return (
    <div className="border border-border bg-card p-6 space-y-3">
      <p className="font-mono-label text-muted-foreground flex items-center gap-1.5">
        <Monitor size={12} strokeWidth={1.5} /> {t('games.lol.desktopTitle')}
      </p>
      {isEmbeddedInDesktop() ? (
        <>
          <p className="font-semibold text-foreground flex items-center gap-1.5">
            <Check size={14} strokeWidth={2} className="text-accent" /> {t('games.lol.desktopReady')}
          </p>
          <p className="text-xs text-muted-foreground">{t('games.lol.desktopReadyHint')}</p>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t('games.lol.desktopHint')}</p>
          <ExternalLink
            href={DESKTOP_DOWNLOAD_URL}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-accent text-accent font-mono-label text-xs hover:bg-accent/10 transition-colors"
          >
            <Download size={12} strokeWidth={1.5} /> {t('games.lol.desktopDownload')}
          </ExternalLink>
        </>
      )}
    </div>
  )
}
