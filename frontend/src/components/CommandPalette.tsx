import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  CalendarDays, Gamepad2, ImageIcon, Layers, LayoutDashboard, MessageCircle,
  Search, Settings, Trophy, User as UserIcon, X,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { eventsApi, tournamentsApi, usersApi } from '../lib/api'
import type { LanEvent, Tournament, User } from '../types'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

interface PaletteItem {
  id: string
  group: 'nav' | 'players' | 'events' | 'tournaments'
  label: string
  sub?: string
  to: string
  icon: 'nav' | 'player' | 'event' | 'tournament'
}

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const config = useAppConfig()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [players, setPlayers] = useState<User[]>([])
  const [events, setEvents] = useState<LanEvent[]>([])
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    requestAnimationFrame(() => inputRef.current?.focus())
    if (!loaded && user) {
      setLoaded(true)
      Promise.allSettled([usersApi.getAll(), eventsApi.getAll(), tournamentsApi.getAll()]).then(
        ([uRes, eRes, tRes]) => {
          if (uRes.status === 'fulfilled') setPlayers(uRes.value)
          if (eRes.status === 'fulfilled') setEvents(eRes.value)
          if (tRes.status === 'fulfilled') setTournaments(tRes.value)
        },
      )
    }
  }, [open, loaded, user])

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { id: 'nav-hub', group: 'nav', label: t('nav.hub'), to: '/', icon: 'nav' },
      { id: 'nav-events', group: 'nav', label: t('nav.events'), to: '/events', icon: 'event' },
      { id: 'nav-arena', group: 'nav', label: t('nav.arena'), to: '/tournaments', icon: 'tournament' },
      { id: 'nav-media', group: 'nav', label: t('nav.media'), to: '/media', icon: 'nav' },
      { id: 'nav-profile', group: 'nav', label: t('nav.player'), to: '/profile', icon: 'player' },
    ]
    if (config.cravingChatEnabled) {
      items.push({ id: 'nav-chat', group: 'nav', label: t('nav.chat'), to: '/chat', icon: 'nav' })
    }
    if (config.gamesEnabled || config.lolStatsEnabled || config.gametimeEnabled) {
      items.push({ id: 'nav-games', group: 'nav', label: t('nav.games'), to: '/games', icon: 'nav' })
    }
    if (config.cardsEnabled) {
      items.push({ id: 'nav-collection', group: 'nav', label: t('nav.collection'), to: '/collection', icon: 'nav' })
    }
    if (config.achievementsEnabled) {
      items.push({
        id: 'nav-achievements',
        group: 'nav',
        label: t('achievements.title'),
        sub: t('nav.player'),
        to: '/profile#achievements',
        icon: 'tournament',
      })
    }
    if (user?.role === 'admin') {
      items.push({ id: 'nav-settings', group: 'nav', label: t('nav.settings'), to: '/settings', icon: 'nav' })
    }

    for (const ev of events.slice(0, 12)) {
      items.push({
        id: `ev-${ev.id}`,
        group: 'events',
        label: ev.title,
        sub: `${ev.start_date} → ${ev.end_date}`,
        to: `/events/${ev.id}`,
        icon: 'event',
      })
    }
    for (const tr of tournaments.slice(0, 15)) {
      items.push({
        id: `tr-${tr.id}`,
        group: 'tournaments',
        label: tr.game_name,
        sub: tr.status,
        to: `/tournaments?t=${tr.id}`,
        icon: 'tournament',
      })
    }
    for (const p of players) {
      items.push({
        id: `pl-${p.id}`,
        group: 'players',
        label: p.username,
        sub: p.is_online ? t('players.online') : undefined,
        to: p.id === user?.id ? '/profile' : `/players/${p.id}`,
        icon: 'player',
      })
    }
    return items
  }, [config, events, players, t, tournaments, user])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems.slice(0, 14)
    return allItems
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) || (it.sub ? it.sub.toLowerCase().includes(q) : false),
      )
      .slice(0, 16)
  }, [allItems, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  const go = (item: PaletteItem) => {
    onClose()
    navigate(item.to)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault()
      go(filtered[activeIndex])
    }
  }

  const renderIcon = (item: PaletteItem) => {
    if (item.id === 'nav-hub') return <LayoutDashboard size={14} className="text-accent shrink-0" />
    if (item.id === 'nav-chat') return <MessageCircle size={14} className="text-accent shrink-0" />
    if (item.id === 'nav-games') return <Gamepad2 size={14} className="text-accent shrink-0" />
    if (item.id === 'nav-media') return <ImageIcon size={14} className="text-accent shrink-0" />
    if (item.id === 'nav-collection') return <Layers size={14} className="text-accent shrink-0" />
    if (item.id === 'nav-settings') return <Settings size={14} className="text-accent shrink-0" />
    if (item.icon === 'event') return <CalendarDays size={14} className="text-accent shrink-0" />
    if (item.icon === 'tournament') return <Trophy size={14} className="text-accent shrink-0" />
    return <UserIcon size={14} className="text-accent shrink-0" />
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-background/80 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-3 sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.label')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="w-full max-w-lg bg-card border border-accent/60 shadow-[0_0_32px_rgba(255,61,0,0.16)] overflow-hidden"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-border bg-background/60">
          <Search size={15} className="text-accent shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.placeholder')}
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 border border-border font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1 text-muted-foreground hover:text-foreground"
          >
            <X size={14} />
          </button>
        </div>

        <ul className="max-h-[60vh] overflow-y-auto divide-y divide-border/50">
          {filtered.length === 0 ? (
            <li className="px-4 py-8 text-center font-mono-label text-xs text-muted-foreground">
              {t('palette.empty')}
            </li>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIndex
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => go(item)}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                      active ? 'bg-accent/15 text-foreground' : 'text-foreground/90 hover:bg-muted/40'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderIcon(item)}
                      <span className="text-sm font-semibold truncate">{item.label}</span>
                      {item.sub && (
                        <span className="font-mono-label text-[10px] text-muted-foreground truncate">
                          {item.sub}
                        </span>
                      )}
                    </div>
                    <span className="font-mono-label text-[9px] text-muted-foreground uppercase shrink-0">
                      {t(`palette.group.${item.group}`)}
                    </span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
      </div>
    </div>
  )
}
