import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  X,
  MessageSquare,
  ChefHat,
  Heart,
  Grid3x3,
} from 'lucide-react'
import type { Recap } from '../../types'
import { formatDate } from '../../lib/formatDate'
import { renderWrappedPoster, triggerBlobDownload } from '../../lib/wrappedCard'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useOptionalAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { achievementsApi } from '../../lib/api'
import TrophyIcon from '../trophies/TrophyIcon'
import BadgeList from '../BadgeList'
import Button from '../ui/Button'

interface Props {
  recap: Recap
  onClose: () => void
}

type SlideId = 'intro' | 'numbers' | 'mvp' | 'champions' | 'trophies' | 'badges' | 'chat' | 'culinary' | 'bingo' | 'photo' | 'finale'

const AUTOPLAY_MS = 6500

export default function LanWrappedModal({ recap, onClose }: Props) {
  const { t } = useTranslation()
  const config = useOptionalAppConfig()
  const achievementsEnabled = !!config?.achievementsEnabled
  const toast = useToast()
  useBodyScrollLock(true)

  const slides = useMemo<SlideId[]>(() => {
    const list: SlideId[] = ['intro', 'numbers']
    if (recap.mvp) list.push('mvp')
    if (recap.tournaments.length > 0) list.push('champions')
    if (recap.trophies.length > 0) list.push('trophies')
    if (recap.badges.length > 0) list.push('badges')
    if (recap.chat_awards && recap.chat_awards.total_messages > 0) list.push('chat')
    if (recap.culinary && recap.culinary.meals_count > 0) list.push('culinary')
    if (recap.bingo && recap.bingo.total_cells > 0) list.push('bingo')
    if (recap.media.top.length > 0) list.push('photo')
    list.push('finale')
    return list
  }, [recap])

  const [index, setIndex] = useState(0)
  const [autoPlay, setAutoPlay] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null)
  const touchStartX = useRef<number | null>(null)

  const current = slides[index] ?? 'intro'
  const isFirst = index === 0
  const isLast = index === slides.length - 1
  const dateRange = `${formatDate(recap.event.start_date)} — ${formatDate(recap.event.end_date)}`

  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), [])
  const next = useCallback(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), [slides.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        prev()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, next, prev])

  useEffect(() => {
    if (!autoPlay) return
    if (isLast) {
      setAutoPlay(false)
      return
    }
    const timer = window.setTimeout(next, AUTOPLAY_MS)
    return () => window.clearTimeout(timer)
  }, [autoPlay, index, isLast, next])

  const handleDownload = async () => {
    setDownloading(true)
    try {
      const blob = await renderWrappedPoster(recap, dateRange, {
        kicker: t('wrapped.kicker'),
        nights: t('recap.nights'),
        players: t('recap.attendees'),
        media: t('recap.media'),
        tournaments: t('recap.brackets'),
        mvp: t('recap.mvpTitle'),
        mvpWins: recap.mvp ? t('recap.mvpWins', { count: recap.mvp.wins }) : '',
        champions: t('recap.tournamentsTitle'),
        trophies: t('trophies.recapTitle'),
        footer: t('wrapped.cardFooter'),
        showSignature: recap.show_signature ?? (config?.publicSignatureEnabled ?? true),
        crewName: recap.crew_name ?? config?.crewName ?? null,
      })
      const slug = recap.event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lan'
      const filename = `${slug}-wrapped.png`
      triggerBlobDownload(blob, filename)
      setDownloadedFile(filename)
      toast.push(t('wrapped.savedToDownloads', { filename }), 'success')
      if (achievementsEnabled) {
        achievementsApi.recordClientEvent('lan_wrapped_poster').catch(() => {})
      }
    } finally {
      setDownloading(false)
    }
  }

  const topPhoto = recap.media.top[0]
  const topIsVideo =
    !!topPhoto &&
    (topPhoto.file_type === 'video' || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(topPhoto.url))

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('wrapped.title')}
      className="fixed inset-0 z-50 bg-background flex flex-col min-h-[100dvh]"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
      }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return
        const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
        touchStartX.current = null
        if (dx < -45) next()
        else if (dx > 45) prev()
      }}
    >
      {/* Top progress bar + controls */}
      <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-2">
        <div className="flex gap-1.5 mb-4" role="tablist" aria-label={t('wrapped.progress')}>
          {slides.map((s, i) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={t('wrapped.slideOf', { current: i + 1, total: slides.length })}
              onClick={() => setIndex(i)}
              className={`h-1.5 flex-1 transition-colors ${
                i < index ? 'bg-accent/70' : i === index ? 'bg-accent' : 'bg-border hover:bg-muted-foreground/50'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="font-mono-label text-accent flex items-center gap-1.5">
            <Sparkles size={12} strokeWidth={2} />
            {t('wrapped.kicker')} · {index + 1}/{slides.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoPlay((v) => !v)}
              aria-pressed={autoPlay}
              className="px-2.5 py-1.5 border border-border bg-card font-mono-label text-[10px] text-muted-foreground hover:text-foreground hover:border-accent flex items-center gap-1.5 transition-colors"
            >
              {autoPlay ? <Pause size={12} strokeWidth={2} /> : <Play size={12} strokeWidth={2} />}
              {autoPlay ? t('wrapped.pause') : t('wrapped.autoplay')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-1.5 border border-border bg-card text-muted-foreground hover:text-accent hover:border-accent transition-colors"
            >
              <X size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>

      {/* Slide stage */}
      <div className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6 overflow-y-auto">
        <div className="max-w-3xl w-full">
          {current === 'intro' && (
            <div className="border border-border bg-card p-8 sm:p-12 text-center">
              <p className="font-mono-label text-accent mb-4">{t('wrapped.introKicker')}</p>
              <h2 className="text-4xl sm:text-6xl font-black tracking-tighter leading-none mb-5">
                <span className="lpm-shimmer">{recap.event.title}</span>
              </h2>
              <p className="font-mono-label text-muted-foreground mb-8">{dateRange}</p>
              <p className="text-base sm:text-lg text-muted-foreground max-w-xl mx-auto">
                {t('wrapped.introLine', {
                  players: recap.attendance.attendee_count,
                  nights: recap.event.nights,
                })}
              </p>
            </div>
          )}

          {current === 'numbers' && (
            <div>
              <p className="font-mono-label text-accent mb-3">{t('wrapped.numbersKicker')}</p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tighter mb-6">
                {t('wrapped.numbersTitle')}
              </h2>
              <div className="grid grid-cols-2 gap-4">
                <div className="border border-accent bg-accent/5 p-6">
                  <p className="font-mono-label text-muted-foreground mb-2">{t('recap.nights')}</p>
                  <p className="text-4xl sm:text-6xl font-black tracking-tighter text-accent leading-none">
                    {recap.event.nights}
                  </p>
                  <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
                    {t('recap.personNights', { count: recap.attendance.total_person_nights })}
                  </p>
                </div>
                <div className="border border-border bg-card p-6">
                  <p className="font-mono-label text-muted-foreground mb-2">{t('recap.attendees')}</p>
                  <p className="text-4xl sm:text-6xl font-black tracking-tighter text-foreground leading-none">
                    {recap.attendance.attendee_count}
                  </p>
                  <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
                    {t('recap.longestStay', { count: recap.attendance.longest_stay })}
                  </p>
                </div>
                <div className="border border-border bg-card p-6">
                  <p className="font-mono-label text-muted-foreground mb-2">{t('recap.media')}</p>
                  <p className="text-4xl sm:text-6xl font-black tracking-tighter text-foreground leading-none">
                    {recap.media.total}
                  </p>
                  <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
                    {t('recap.mediaBreakdown', {
                      photos: recap.media.photo_count,
                      videos: recap.media.video_count,
                    })}
                  </p>
                </div>
                <div className="border border-border bg-card p-6">
                  <p className="font-mono-label text-muted-foreground mb-2">
                    {recap.money ? t('recap.moneyMoved') : t('recap.brackets')}
                  </p>
                  <p className="text-3xl sm:text-5xl font-black tracking-tighter text-foreground leading-none">
                    {recap.money
                      ? `${recap.money.total_expenses.toFixed(0)}${recap.money.currency}`
                      : String(recap.tournaments.length)}
                  </p>
                  {recap.money && (
                    <p className="font-mono-label text-muted-foreground text-[10px] mt-2">
                      {t('recap.settledLines', {
                        settled: recap.money.settled_lines,
                        total: recap.money.total_lines,
                      })}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {current === 'mvp' && recap.mvp && (
            <div className="border border-accent bg-accent/5 p-8 sm:p-12 text-center">
              <p className="font-mono-label text-accent mb-5">{t('wrapped.mvpKicker')}</p>
              {recap.mvp.avatar_url ? (
                <img
                  src={recap.mvp.avatar_url}
                  alt={recap.mvp.username}
                  className="w-24 h-24 sm:w-28 sm:h-28 object-cover border-2 border-accent mx-auto mb-5"
                />
              ) : (
                <div className="w-24 h-24 sm:w-28 sm:h-28 bg-muted border-2 border-accent mx-auto mb-5 flex items-center justify-center font-black text-4xl text-accent">
                  {recap.mvp.username.charAt(0).toUpperCase()}
                </div>
              )}
              <h2 className="text-4xl sm:text-6xl font-black tracking-tighter text-foreground mb-3">
                {recap.mvp.username}
              </h2>
              <p className="font-mono-label text-accent text-sm">
                {t('recap.mvpWins', { count: recap.mvp.wins })}
              </p>
            </div>
          )}

          {current === 'champions' && (
            <div>
              <p className="font-mono-label text-accent mb-3">{t('wrapped.championsKicker')}</p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tighter mb-6">
                {t('recap.tournamentsTitle')}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recap.tournaments.map((tr) => (
                  <div key={tr.tournament_id} className="border border-border bg-card p-5">
                    <p className="font-mono-label text-muted-foreground text-[11px] mb-1">
                      {tr.game_name} · {t('recap.matchesPlayed', { count: tr.match_count })}
                    </p>
                    {tr.champion ? (
                      <>
                        <p className="text-xl font-black text-foreground flex items-center gap-2">
                          <Trophy size={16} className="text-accent shrink-0" />
                          <span className="truncate">{tr.champion.team_name}</span>
                        </p>
                        {tr.champion.members.length > 0 && (
                          <p className="text-xs text-muted-foreground mt-1 truncate">
                            {tr.champion.members.join(' · ')}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t('recap.noChampion')}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {current === 'trophies' && (
            <div>
              <p className="font-mono-label text-accent mb-3">{t('wrapped.trophiesKicker')}</p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tighter mb-6">
                {t('trophies.recapTitle')}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recap.trophies.map((tr) => (
                  <div key={tr.trophy.id} className="border border-border bg-card p-4 flex items-start gap-3">
                    <TrophyIcon trophy={tr.trophy} className="w-11 h-11 text-3xl shrink-0" />
                    <div className="min-w-0">
                      <p className="font-black text-foreground">{tr.trophy.name}</p>
                      {tr.winners.map((w) => (
                        <div key={w.user_id} className="mt-1">
                          <p className="font-mono-label text-accent text-xs">{w.username}</p>
                          {w.citation && <p className="text-xs text-muted-foreground italic">« {w.citation} »</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {current === 'badges' && (
            <div>
              <p className="font-mono-label text-accent mb-3">{t('wrapped.badgesKicker')}</p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tighter mb-6">
                {t('recap.badgesTitle')}
              </h2>
              <BadgeList badges={recap.badges} showWinner />
            </div>
          )}

          {current === 'chat' && recap.chat_awards && (
            <div className="space-y-6">
              <div>
                <p className="font-mono-label text-accent mb-3 flex items-center gap-1.5">
                  <MessageSquare size={12} /> {t('wrapped.chatKicker')}
                </p>
                <h2 className="text-3xl sm:text-5xl font-black tracking-tighter">
                  {t('wrapped.chatMessagesCount', { count: recap.chat_awards.total_messages })}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {recap.chat_awards.top_chatter && (
                  <div className="border border-border bg-card p-5 space-y-2">
                    <p className="font-mono-label text-[10px] text-accent">{t('wrapped.topChatter')}</p>
                    <p className="text-2xl font-black text-foreground">{recap.chat_awards.top_chatter.username}</p>
                    <p className="font-mono-label text-xs text-muted-foreground">
                      {t('wrapped.topChatterCount', { count: recap.chat_awards.top_chatter.count })}
                    </p>
                  </div>
                )}
                {recap.chat_awards.most_reacted_content && (
                  <div className="border border-accent/50 bg-card p-5 space-y-2">
                    <p className="font-mono-label text-[10px] text-accent">
                      {t('wrapped.topQuote', { count: recap.chat_awards.most_reacted_count })}
                    </p>
                    <p className="text-sm text-foreground italic leading-relaxed">
                      « {recap.chat_awards.most_reacted_content} »
                    </p>
                    {recap.chat_awards.most_reacted_author && (
                      <p className="font-mono-label text-[10px] text-muted-foreground">
                        — {recap.chat_awards.most_reacted_author}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {current === 'culinary' && recap.culinary && (
            <div className="space-y-5">
              <div>
                <p className="font-mono-label text-accent mb-3 flex items-center gap-1.5">
                  <ChefHat size={12} /> {t('wrapped.culinaryKicker')}
                </p>
                <h2 className="text-3xl sm:text-5xl font-black tracking-tighter">
                  {t('wrapped.mealsServed', { count: recap.culinary.meals_count })}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                {recap.culinary.top_chef && (
                  <div className="border border-accent/50 bg-card p-5 space-y-2">
                    <p className="font-mono-label text-[10px] text-accent">{t('wrapped.topChef')}</p>
                    <p className="text-2xl font-black text-foreground">{recap.culinary.top_chef.username}</p>
                    <p className="font-mono-label text-xs text-muted-foreground inline-flex items-center gap-1.5">
                      <Heart size={12} className="fill-accent text-accent" />
                      {t('wrapped.topChefLikes', { count: recap.culinary.top_chef.count })}
                    </p>
                  </div>
                )}
                {recap.culinary.top_dish_title && (
                  <div className="border border-border bg-card overflow-hidden">
                    {recap.culinary.top_dish_photo_url && (
                      <img
                        src={recap.culinary.top_dish_photo_url}
                        alt={recap.culinary.top_dish_title}
                        className="w-full h-44 object-cover border-b border-border"
                      />
                    )}
                    <div className="p-4">
                      <p className="font-mono-label text-[10px] text-accent mb-1">{t('wrapped.signatureDish')}</p>
                      <p className="font-black text-foreground">{recap.culinary.top_dish_title}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {current === 'bingo' && recap.bingo && (
            <div className="space-y-5">
              <div>
                <p className="font-mono-label text-accent mb-3 flex items-center gap-1.5">
                  <Grid3x3 size={12} /> {t('wrapped.bingoKicker')}
                </p>
                <h2 className="text-3xl sm:text-5xl font-black tracking-tighter">
                  {t('wrapped.bingoTitle', {
                    validated: recap.bingo.validated_count,
                    total: recap.bingo.total_cells,
                  })}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-accent bg-accent/5 p-5">
                  <p className="font-mono-label text-[10px] text-muted-foreground mb-1">{t('wrapped.bingoLines')}</p>
                  <p className="text-4xl font-black tracking-tighter text-accent">{recap.bingo.lines_completed}</p>
                </div>
                {recap.bingo.top_claimer && (
                  <div className="border border-border bg-card p-5 space-y-1">
                    <p className="font-mono-label text-[10px] text-accent">{t('wrapped.bingoTopClaimer')}</p>
                    <p className="text-2xl font-black text-foreground">{recap.bingo.top_claimer.username}</p>
                    <p className="font-mono-label text-xs text-muted-foreground">
                      {t('wrapped.bingoClaimCount', { count: recap.bingo.top_claimer.count })}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {current === 'photo' && topPhoto && (
            <div className="border border-border bg-card overflow-hidden">
              <div className="px-5 py-3 border-b border-border flex items-center justify-between gap-3">
                <span className="font-mono-label text-accent">{t('wrapped.photoKicker')}</span>
                <span className="font-mono-label text-foreground">
                  {topPhoto.reactions.slice(0, 3).map((r) => r.emoji).join(' ')} {topPhoto.reaction_total}
                </span>
              </div>
              <div className="bg-black flex items-center justify-center max-h-[55dvh]">
                {topIsVideo ? (
                  <video
                    src={topPhoto.url}
                    poster={topPhoto.thumbnail_url ?? undefined}
                    controls
                    playsInline
                    autoPlay
                    muted
                    loop
                    className="max-h-[55dvh] w-auto max-w-full object-contain"
                  />
                ) : (
                  <img
                    src={topPhoto.url}
                    alt={topPhoto.caption || topPhoto.original_name}
                    className="max-h-[55dvh] w-auto max-w-full object-contain"
                  />
                )}
              </div>
              {topPhoto.caption && (
                <p className="px-5 py-3 border-t border-border text-sm text-muted-foreground">
                  {topPhoto.caption}
                </p>
              )}
            </div>
          )}

          {current === 'finale' && (
            <div className="border border-accent bg-card p-8 sm:p-10 text-center">
              <p className="font-mono-label text-accent mb-3">{t('wrapped.finaleKicker')}</p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tighter mb-3">
                {recap.event.title}
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground max-w-lg mx-auto mb-8">
                {t('wrapped.finaleDesc')}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button onClick={handleDownload} disabled={downloading}>
                  {downloadedFile ? <Check size={14} strokeWidth={2} /> : <Download size={14} strokeWidth={2} />}
                  {downloading
                    ? t('common.loading')
                    : downloadedFile
                      ? t('wrapped.downloaded')
                      : t('wrapped.downloadPng')}
                </Button>
                <Button variant="outline" onClick={() => setIndex(0)}>
                  <RotateCcw size={14} strokeWidth={2} />
                  {t('wrapped.replay')}
                </Button>
              </div>
              {downloadedFile && (
                <p
                  role="status"
                  className="mt-4 font-mono-label text-[11px] text-green-400"
                >
                  {t('wrapped.savedToDownloads', { filename: downloadedFile })}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom navigation bar */}
      <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-2 flex items-center justify-between gap-3">
        <Button variant="outline" onClick={prev} disabled={isFirst}>
          <ChevronLeft size={14} strokeWidth={2} />
          {t('wrapped.prev')}
        </Button>
        <span className="font-mono-label text-[10px] text-muted-foreground hidden sm:inline">
          {t('wrapped.hint')}
        </span>
        {isLast ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <Button onClick={next}>
            {t('wrapped.next')}
            <ChevronRight size={14} strokeWidth={2} />
          </Button>
        )}
      </div>
    </div>
  )
}
