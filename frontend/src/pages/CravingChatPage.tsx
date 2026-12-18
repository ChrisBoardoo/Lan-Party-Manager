import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, MessageCircle } from 'lucide-react'
import { useUpcomingEvent } from '../contexts/UpcomingEventContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { usersApi } from '../lib/api'
import CravingChatSection, { type ChatOnlineMember } from '../components/CravingChatSection'
import EventCountdown from '../components/ui/EventCountdown'
import { formatDate } from '../lib/formatDate'

/**
 * Standalone Craving Chat page.
 * - On phones (< sm): runs as a true full-screen native-style messenger overlay
 *   tracking `window.visualViewport` so the header stays pinned and the composer
 *   sits flush above the iOS/Android soft keyboard without double-scrolling.
 * - On desktop (sm+): renders inside the regular Layout with generous width.
 */
export default function CravingChatPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { nextEvent } = useUpcomingEvent()
  const { cravingChatEnabled, minigamesEnabled, duelsEnabled, serversEnabled, warmupsEnabled } = useAppConfig()
  const isDesktop = useMediaQuery('(min-width: 640px)')
  const mobileFullScreen = !isDesktop && cravingChatEnabled
  const [viewportStyle, setViewportStyle] = useState<{ top: number; height: number } | null>(null)
  const [onlineUsers, setOnlineUsers] = useState<ChatOnlineMember[]>([])

  useBodyScrollLock(mobileFullScreen)

  // Fetch online crew presence for the mobile Discord/WhatsApp-style header.
  useEffect(() => {
    if (!mobileFullScreen) return
    let stale = false
    const loadOnline = () => {
      if (document.visibilityState === 'hidden') return
      usersApi.getAll()
        .then((list) => {
          if (stale) return
          setOnlineUsers(
            list
              .filter((u) => u.is_online)
              .map((u) => ({ id: u.id, username: u.username, avatar_url: u.avatar_url ?? null })),
          )
        })
        .catch(() => {})
    }
    loadOnline()
    const id = window.setInterval(loadOnline, 60_000)
    document.addEventListener('visibilitychange', loadOnline)
    return () => {
      stale = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', loadOnline)
    }
  }, [mobileFullScreen])

  // Keep the mobile messenger frame locked to the visual viewport when the
  // virtual keyboard opens/closes on iOS Safari and Android Chrome.
  useEffect(() => {
    if (!mobileFullScreen || typeof window === 'undefined' || !window.visualViewport) {
      setViewportStyle(null)
      return
    }
    const vv = window.visualViewport
    const sync = () => setViewportStyle({ top: vv.offsetTop, height: vv.height })
    sync()
    vv.addEventListener('resize', sync)
    vv.addEventListener('scroll', sync)
    return () => {
      vv.removeEventListener('resize', sync)
      vv.removeEventListener('scroll', sync)
    }
  }, [mobileFullScreen])

  const goBack = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate('/')
  }

  const keyboardOpen = !!viewportStyle && typeof window !== 'undefined' && viewportStyle.height < window.innerHeight - 100

  if (mobileFullScreen) {
    return (
      <div
        className={`fixed inset-x-0 top-0 z-50 bg-background flex flex-col pt-[env(safe-area-inset-top)] ${
          keyboardOpen ? 'pb-0' : 'pb-[env(safe-area-inset-bottom)]'
        } overflow-hidden overscroll-none`}
        style={viewportStyle ? { top: `${viewportStyle.top}px`, height: `${viewportStyle.height}px` } : { bottom: 0 }}
      >
        <CravingChatSection
          mode="page"
          onBack={goBack}
          subtitle={nextEvent ? <EventCountdown startDate={nextEvent.start_date} format="compact" /> : undefined}
          onlineUsers={onlineUsers}
          keyboardOpen={keyboardOpen}
          viewportHeight={viewportStyle?.height ?? null}
          heightClassName="flex-1 min-h-0"
          activeEventId={nextEvent?.id ?? null}
          duelsEnabled={minigamesEnabled && duelsEnabled}
          serversEnabled={serversEnabled}
          warmupsEnabled={warmupsEnabled}
        />
      </div>
    )
  }

  return (
    // Desktop / tablet (sm+): fills most of the screen, capped at 1600px.
    <main className="px-4 sm:px-[10%] pt-6 sm:pt-12 pb-6 sm:pb-[10vh]">
      <div className="max-w-[1600px] mx-auto">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-2 font-mono-label text-muted-foreground hover:text-foreground transition-colors mb-8"
        >
          <ArrowLeft size={12} /> {t('common.back')}
        </button>

        <div className="flex items-center gap-2 mb-1">
          <MessageCircle size={18} strokeWidth={1.5} className="text-accent" />
          <h1 className="text-2xl font-black tracking-tight text-foreground">{t('cravingChat.blockTitle')}</h1>
        </div>

        {cravingChatEnabled ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6 min-h-[1.25rem]">
              {nextEvent && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {nextEvent.title} · {formatDate(nextEvent.start_date)}
                    {nextEvent.start_date !== nextEvent.end_date && <> → {formatDate(nextEvent.end_date)}</>}
                  </p>
                  <EventCountdown startDate={nextEvent.start_date} format="full" />
                </>
              )}
            </div>
            <CravingChatSection
              mode="page"
              heightClassName="h-[70vh]"
              activeEventId={nextEvent?.id ?? null}
              duelsEnabled={minigamesEnabled && duelsEnabled}
              serversEnabled={serversEnabled}
              warmupsEnabled={warmupsEnabled}
            />
          </>
        ) : (
          <div className="border border-border bg-card p-6 text-center mt-6">
            <p className="font-mono-label text-muted-foreground text-xs">{t('cravingChat.closed')}</p>
          </div>
        )}
      </div>
    </main>
  )
}
