import { useEffect, useState } from 'react'
import { X, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { gamesApi, warmupsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import type { WarmUpSession } from '../../types'
import Button from '../ui/Button'

interface CreateWarmUpModalProps {
  open: boolean
  onClose: () => void
  onCreated: (session: WarmUpSession) => void
  defaultGame?: string
}

const DEFAULT_GAME_CHIPS = ['CS2', 'League of Legends', 'Rocket League', 'Valorant']
const TIME_PRESETS = [
  { id: 'now', labelKey: 'warmups.presetNow' },
  { id: '20:30', label: '20:30' },
  { id: '21:00', label: '21:00' },
  { id: '21:30', label: '21:30' },
  { id: '22:00', label: '22:00' },
] as const
const PLAYER_CAPS: (number | null)[] = [null, 2, 4, 5, 10]

function localHhMmForPreset(preset: string): string {
  if (preset === 'now') {
    const d = new Date(Date.now() + 5 * 60_000)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return preset
}

function toUtcIsoFromHhMm(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':')
  const now = new Date()
  const target = new Date(now)
  target.setHours(Number(hStr) || 0, Number(mStr) || 0, 0, 0)
  // If that clock time already passed by more than 15 minutes today, schedule tomorrow.
  if (target.getTime() < now.getTime() - 15 * 60_000) {
    target.setDate(target.getDate() + 1)
  }
  return target.toISOString()
}

/** Express 10-second modal to start a WAN Warmup from the Hub or Craving Chat. */
export default function CreateWarmUpModal({ open, onClose, onCreated, defaultGame = '' }: CreateWarmUpModalProps) {
  const { t } = useTranslation()
  const { gamesEnabled, pushEnabled } = useAppConfig()
  const { push } = useToast()
  useBodyScrollLock(open)

  const [gameName, setGameName] = useState(defaultGame)
  const [timeHhMm, setTimeHhMm] = useState(() => localHhMmForPreset('21:00'))
  const [selectedPreset, setSelectedPreset] = useState<string>('21:00')
  const [maxPlayers, setMaxPlayers] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [notifyCrew, setNotifyCrew] = useState(true)
  const [suggestedGames, setSuggestedGames] = useState<string[]>(DEFAULT_GAME_CHIPS)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    if (!open || !gamesEnabled) return
    let stale = false
    gamesApi.getMe()
      .then((res) => {
        if (stale) return
        const names = [...res.library]
          .sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite))
          .slice(0, 6)
          .map((g) => g.name)
        if (names.length > 0) setSuggestedGames(names)
      })
      .catch(() => {})
    return () => { stale = true }
  }, [open, gamesEnabled])

  if (!open) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = gameName.trim()
    if (!trimmed || submitting) return
    setSubmitting(true)
    try {
      const created = await warmupsApi.create({
        game_name: trimmed,
        note: note.trim() || null,
        starts_at: toUtcIsoFromHhMm(timeHhMm),
        max_players: maxPlayers,
        notify_crew: pushEnabled ? notifyCrew : false,
      })
      push(t('warmups.createdToast', { game: created.game_name }))
      onCreated(created)
      setGameName('')
      setNote('')
      setMaxPlayers(null)
      onClose()
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-background/85 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('warmups.createTitle')}
        className="w-full sm:max-w-md bg-card border border-border flex flex-col max-h-[90dvh]"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/40">
          <div className="flex items-center gap-2">
            <Zap size={14} strokeWidth={2} className="text-accent" aria-hidden="true" />
            <p className="font-mono-label text-[11px] text-accent">{t('warmups.createTitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1 text-muted-foreground hover:text-foreground"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={(e) => { void submit(e) }} className="p-4 space-y-4 overflow-y-auto">
          <div>
            <label className="font-mono-label text-[10px] text-muted-foreground block mb-1.5">
              {t('warmups.gameLabel')}
            </label>
            <input
              type="text"
              required
              maxLength={60}
              value={gameName}
              onChange={(e) => setGameName(e.target.value)}
              placeholder={t('warmups.gamePlaceholder')}
              className="w-full bg-muted border border-border px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {suggestedGames.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setGameName(name)}
                  className={`px-2 py-1 border font-mono-label text-[10px] transition-colors ${
                    gameName === name
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="font-mono-label text-[10px] text-muted-foreground block mb-1.5">
              {t('warmups.timeLabel')}
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {TIME_PRESETS.map((p) => {
                const label = 'labelKey' in p ? t(p.labelKey) : p.label
                const active = selectedPreset === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPreset(p.id)
                      setTimeHhMm(localHhMmForPreset(p.id))
                    }}
                    className={`min-h-[34px] px-2.5 border font-mono text-xs transition-colors ${
                      active
                        ? 'border-accent bg-accent text-accent-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
              <input
                type="time"
                value={timeHhMm}
                onChange={(e) => {
                  setSelectedPreset('custom')
                  setTimeHhMm(e.target.value)
                }}
                aria-label={t('warmups.timeLabel')}
                className="min-h-[34px] bg-muted border border-border px-2 text-sm text-foreground focus:border-accent outline-none"
              />
            </div>
          </div>

          <div>
            <label className="font-mono-label text-[10px] text-muted-foreground block mb-1.5">
              {t('warmups.maxPlayersLabel')}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PLAYER_CAPS.map((cap) => {
                const active = maxPlayers === cap
                return (
                  <button
                    key={cap ?? 'unlimited'}
                    type="button"
                    onClick={() => setMaxPlayers(cap)}
                    className={`min-h-[34px] px-3 border font-mono-label text-[10px] transition-colors ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {cap === null ? t('warmups.unlimited') : String(cap)}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label className="font-mono-label text-[10px] text-muted-foreground block mb-1.5">
              {t('warmups.noteLabel')}
            </label>
            <input
              type="text"
              maxLength={140}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('warmups.notePlaceholder')}
              className="w-full bg-muted border border-border px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
            />
          </div>

          {pushEnabled && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={notifyCrew}
                onChange={(e) => setNotifyCrew(e.target.checked)}
                className="accent-[#FF3D00]"
              />
              <span className="text-xs text-foreground">{t('warmups.notifyCrewLabel')}</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!gameName.trim() || submitting}>
              <Zap size={13} strokeWidth={2} />
              {submitting ? t('common.saving') : t('warmups.launchButton')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
