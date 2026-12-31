import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Camera,
  Check,
  Copy,
  Download,
  Layers,
  MessageCircle,
  Moon,
  Sparkles,
  Swords,
  Trophy,
  X,
} from 'lucide-react'
import { recapApi } from '../../lib/api'
import { buildAnnualWrappedDiscordText, renderAnnualWrappedPoster } from '../../lib/annualWrappedCard'
import { triggerBlobDownload } from '../../lib/wrappedCard'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useToast } from '../../contexts/ToastContext'
import type { AnnualWrapped } from '../../types'
import { formatDate } from '../../lib/formatDate'
import { FramedAvatar } from '../ui/Framed'
import Button from '../ui/Button'

interface Props {
  initialYear: number
  onClose: () => void
}

/** Default year to highlight for Crew Wrapped:
 *  in December, show the year wrapping up; in Jan–Nov, show the previous year
 *  during Jan–Feb and the current year otherwise (switcher lets users jump
 *  between any available year). */
export function defaultWrappedYear(now: Date = new Date()): number {
  const month = now.getMonth() // 0 = Jan, 11 = Dec
  return month <= 1 ? now.getFullYear() - 1 : now.getFullYear()
}

export default function AnnualWrappedModal({ initialYear, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  useBodyScrollLock(true)

  const [year, setYear] = useState(initialYear)
  const [data, setData] = useState<AnnualWrapped | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    setDownloaded(false)
    recapApi
      .getYear(year)
      .then((res) => {
        if (active) setData(res)
      })
      .catch(() => {
        if (active) setError(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [year])

  const handleDownloadPoster = async () => {
    if (!data) return
    setDownloading(true)
    try {
      const blob = await renderAnnualWrappedPoster(data, {
        kicker: t('annualWrapped.kicker'),
        subtitle: t('annualWrapped.posterSubtitle'),
        lans: t('annualWrapped.kpiLans'),
        personNights: t('annualWrapped.kpiPersonNights'),
        matches: t('annualWrapped.kpiMatches'),
        media: t('annualWrapped.kpiMedia'),
        messages: t('annualWrapped.kpiMessages'),
        cards: t('annualWrapped.kpiCards'),
        legends: t('annualWrapped.legendsTitle'),
        topWinner: t('annualWrapped.topWinner'),
        topChatter: t('annualWrapped.topChatter'),
        topPhotographer: t('annualWrapped.topPhotographer'),
        eventsHeading: t('annualWrapped.eventsTitle'),
        footer: t('annualWrapped.posterFooter', { year: data.year }),
      })
      const filename = `crew-wrapped-${data.year}.png`
      triggerBlobDownload(blob, filename)
      setDownloaded(true)
      toast.push(t('annualWrapped.downloaded', { filename }), 'success')
    } catch {
      toast.push(t('annualWrapped.downloadError'), 'error')
    } finally {
      setDownloading(false)
    }
  }

  const handleCopyDiscord = async () => {
    if (!data) return
    const text = buildAnnualWrappedDiscordText(data, i18n.language || 'fr')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.push(t('annualWrapped.discordCopied'), 'success')
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      toast.push(t('annualWrapped.discordCopyError'), 'error')
    }
  }

  const totalMedia = data ? data.photos_count + data.videos_count : 0
  const hasAnyStats = data
    ? data.lan_count > 0
      || data.matches_completed > 0
      || totalMedia > 0
      || data.chat_messages_count > 0
      || data.cards_pulled_count > 0
    : false

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('annualWrapped.title', { year })}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 w-full h-full bg-background/90 backdrop-blur-sm cursor-default"
      />
      <div className="relative bg-card border-t sm:border border-amber-400/40 w-full sm:max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-[0_0_40px_rgba(245,196,81,0.12)]">
        {/* Top midnight-gold bar */}
        <div className="h-1 w-full bg-gradient-to-r from-amber-400 via-accent to-amber-300 shrink-0" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border shrink-0">
          <div className="min-w-0">
            <p className="font-mono-label text-[10px] text-amber-400 flex items-center gap-1.5">
              <Sparkles size={12} aria-hidden="true" />
              {data?.crew_name ? `${data.crew_name} · ${t('annualWrapped.kicker')}` : t('annualWrapped.kicker')}
            </p>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground mt-1 leading-none">
              {t('annualWrapped.title', { year })}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="text-muted-foreground hover:text-foreground p-1.5 -mr-1.5 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Year switcher */}
        {data && data.available_years.length > 1 && (
          <div className="px-5 py-2.5 border-b border-border bg-background/40 flex items-center gap-2 flex-wrap shrink-0">
            <span className="font-mono-label text-[10px] text-muted-foreground">
              {t('annualWrapped.switchYear')}
            </span>
            {data.available_years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setYear(y)}
                className={`px-2.5 py-1 font-mono-label text-[11px] border transition-colors ${
                  y === year
                    ? 'border-amber-400 bg-amber-400/15 text-amber-300 font-bold'
                    : 'border-border text-muted-foreground hover:text-foreground hover:border-foreground/40'
                }`}
              >
                {y}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {loading ? (
            <div className="py-12 text-center font-mono-label text-muted-foreground animate-pulse">
              {t('common.loading')}
            </div>
          ) : error || !data ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              {t('annualWrapped.loadError')}
            </div>
          ) : !hasAnyStats ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-base font-bold text-foreground">
                {t('annualWrapped.emptyTitle', { year: data.year })}
              </p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                {t('annualWrapped.emptyBody')}
              </p>
            </div>
          ) : (
            <>
              {/* 6-cell KPI grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <KpiTile
                  icon={<Trophy size={12} />}
                  label={t('annualWrapped.kpiLans')}
                  value={data.lan_count}
                  accent="gold"
                />
                <KpiTile
                  icon={<Moon size={12} />}
                  label={t('annualWrapped.kpiPersonNights')}
                  value={data.total_person_nights}
                  accent="accent"
                />
                <KpiTile
                  icon={<Swords size={12} />}
                  label={t('annualWrapped.kpiMatches')}
                  value={data.matches_completed}
                  sub={t('annualWrapped.tournamentsSub', { count: data.tournaments_count })}
                />
                <KpiTile
                  icon={<Camera size={12} />}
                  label={t('annualWrapped.kpiMedia')}
                  value={totalMedia}
                  sub={`${data.photos_count} 📷 · ${data.videos_count} 🎬`}
                />
                <KpiTile
                  icon={<MessageCircle size={12} />}
                  label={t('annualWrapped.kpiMessages')}
                  value={data.chat_messages_count}
                />
                <KpiTile
                  icon={<Layers size={12} />}
                  label={t('annualWrapped.kpiCards')}
                  value={data.cards_pulled_count}
                  sub={data.trophies_revealed_count > 0 ? t('annualWrapped.trophiesSub', { count: data.trophies_revealed_count }) : undefined}
                />
              </div>

              {/* Hall of Legends */}
              {(data.top_winner || data.top_chatter || data.top_photographer) && (
                <section className="space-y-2.5">
                  <p className="font-mono-label text-[10px] text-amber-400">
                    {t('annualWrapped.legendsTitle')}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {data.top_winner && (
                      <LegendCard
                        role={t('annualWrapped.topWinner')}
                        player={data.top_winner}
                        statLabel={t('annualWrapped.winsUnit', { count: data.top_winner.count })}
                        onNavigate={onClose}
                      />
                    )}
                    {data.top_chatter && (
                      <LegendCard
                        role={t('annualWrapped.topChatter')}
                        player={data.top_chatter}
                        statLabel={t('annualWrapped.msgsUnit', { count: data.top_chatter.count })}
                        onNavigate={onClose}
                      />
                    )}
                    {data.top_photographer && (
                      <LegendCard
                        role={t('annualWrapped.topPhotographer')}
                        player={data.top_photographer}
                        statLabel={t('annualWrapped.mediaUnit', { count: data.top_photographer.count })}
                        onNavigate={onClose}
                      />
                    )}
                  </div>
                </section>
              )}

              {/* Events of the year */}
              {data.events.length > 0 && (
                <section className="space-y-2">
                  <p className="font-mono-label text-[10px] text-accent">
                    {t('annualWrapped.eventsTitle')}
                  </p>
                  <div className="divide-y divide-border border border-border bg-background/40">
                    {data.events.map((ev) => (
                      <Link
                        key={ev.id}
                        to={`/events/${ev.id}`}
                        onClick={onClose}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-accent/5 transition-colors"
                      >
                        <span className="font-semibold text-sm text-foreground truncate">{ev.title}</span>
                        <span className="font-mono-label text-[10px] text-muted-foreground shrink-0">
                          {formatDate(ev.start_date)} · {ev.nights}N
                        </span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {/* Highlight photos */}
              {data.highlight_media.length > 0 && (
                <section className="space-y-2">
                  <p className="font-mono-label text-[10px] text-muted-foreground">
                    {t('annualWrapped.highlightsTitle')}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {data.highlight_media.map((m) => (
                      <div key={m.id} className="aspect-square border border-border bg-muted overflow-hidden">
                        <img
                          src={m.thumbnail_url || m.url}
                          alt={m.caption || m.original_name}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* Footer actions — stacked full width on mobile (< 640 px) */}
        <div className="px-5 py-4 border-t border-border bg-background/60 shrink-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              size="sm"
              className="w-full sm:flex-1"
              disabled={!data || loading || downloading || !hasAnyStats}
              onClick={handleDownloadPoster}
            >
              {downloaded ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
              {downloading
                ? t('annualWrapped.downloading')
                : downloaded
                  ? t('annualWrapped.downloadedShort')
                  : t('annualWrapped.downloadPoster')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:flex-1"
              disabled={!data || loading || !hasAnyStats}
              onClick={handleCopyDiscord}
            >
              {copied ? <Check size={14} className="text-emerald-400" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? t('annualWrapped.discordCopiedShort') : t('annualWrapped.copyDiscord')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function KpiTile({
  icon,
  label,
  value,
  sub,
  accent,
}: {
  icon: React.ReactNode
  label: string
  value: number
  sub?: string
  accent?: 'gold' | 'accent'
}) {
  return (
    <div className="border border-border bg-background/50 p-3">
      <p className="font-mono-label text-[10px] text-muted-foreground flex items-center gap-1.5 truncate">
        {icon} <span className="truncate">{label}</span>
      </p>
      <p
        className={`text-2xl sm:text-3xl font-black tracking-tight tabular-nums mt-1 leading-none ${
          accent === 'gold'
            ? 'text-amber-400'
            : accent === 'accent'
              ? 'text-accent'
              : 'text-foreground'
        }`}
      >
        {value}
      </p>
      {sub && <p className="font-mono-label text-[10px] text-muted-foreground mt-1 truncate">{sub}</p>}
    </div>
  )
}

function LegendCard({
  role,
  player,
  statLabel,
  onNavigate,
}: {
  role: string
  player: { user_id: number; username: string; avatar_url: string | null }
  statLabel: string
  onNavigate: () => void
}) {
  return (
    <Link
      to={`/players/${player.user_id}`}
      onClick={onNavigate}
      className="border border-amber-400/25 bg-amber-500/[0.04] hover:border-amber-400/60 p-3 flex items-center gap-2.5 transition-colors min-w-0"
    >
      <div className="shrink-0">
        <FramedAvatar userId={player.user_id}>
          {player.avatar_url ? (
            <img src={player.avatar_url} alt="" className="w-9 h-9 object-cover" />
          ) : (
            <div className="w-9 h-9 bg-muted flex items-center justify-center font-bold text-xs text-foreground">
              {player.username.charAt(0).toUpperCase()}
            </div>
          )}
        </FramedAvatar>
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-mono-label text-[9px] text-amber-400 truncate">{role}</p>
        <p className="font-bold text-sm text-foreground truncate">{player.username}</p>
        <p className="font-mono-label text-[10px] text-muted-foreground truncate">{statLabel}</p>
      </div>
    </Link>
  )
}
