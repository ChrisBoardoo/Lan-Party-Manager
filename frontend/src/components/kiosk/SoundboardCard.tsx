import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Volume2, Headphones } from 'lucide-react'
import { soundboardApi } from '../../lib/api'
import { SOUNDBOARD_CUES, SoundboardId, playSoundboardJingle } from '../../lib/soundboardSynth'
import { SoundboardStatus } from '../../types'
import { useToast } from '../../contexts/ToastContext'
import { apiErrorMessage } from '../../lib/apiError'

export default function SoundboardCard() {
  const { t } = useTranslation()
  const { push } = useToast()
  const [status, setStatus] = useState<SoundboardStatus | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [busy, setBusy] = useState<SoundboardId | null>(null)

  useEffect(() => {
    soundboardApi
      .status()
      .then((s) => {
        setStatus(s)
        setRemaining(s.remaining_s)
      })
      .catch(() => setStatus(null))
  }, [])

  useEffect(() => {
    if (remaining <= 0) return
    const timer = window.setInterval(() => {
      setRemaining((r) => (r <= 1 ? 0 : r - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [remaining])

  const handlePlay = async (id: SoundboardId) => {
    if (busy || remaining > 0) return
    setBusy(id)
    try {
      const next = await soundboardApi.play(id)
      setStatus(next)
      setRemaining(next.remaining_s)
      push(t('soundboard.sentToast', { sound: t(`soundboard.cue.${id}`) }), 'success')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  if (!status) return null

  return (
    <section className="border border-border bg-card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono-label text-accent flex items-center gap-1.5">
          <Volume2 size={12} strokeWidth={1.6} /> {t('soundboard.title')}
        </p>
        {remaining > 0 ? (
          <span className="font-mono-label text-[10px] text-amber-400 tabular-nums">
            {t('soundboard.cooldown', { s: remaining })}
          </span>
        ) : status.last ? (
          <span className="font-mono-label text-[10px] text-muted-foreground">
            {t('soundboard.lastPlayed', {
              user: status.last.triggered_by,
              sound: t(`soundboard.cue.${status.last.sound_id}`),
            })}
          </span>
        ) : (
          <span className="font-mono-label text-[10px] text-muted-foreground">
            {t('soundboard.readyHint')}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {SOUNDBOARD_CUES.map((cue) => (
          <div key={cue.id} className="flex border border-border bg-background hover:border-accent hover:shadow-[0_0_10px_rgba(255,61,0,0.18)] transition-[border-color,box-shadow] duration-200">
            <button
              type="button"
              disabled={remaining > 0 || busy !== null}
              onClick={() => handlePlay(cue.id)}
              className="flex-1 min-h-[42px] px-2.5 py-2 text-left flex items-center gap-2 disabled:opacity-50"
            >
              <span className="text-base leading-none">{cue.emoji}</span>
              <span className="font-mono-label text-[10px] text-foreground truncate">
                {t(`soundboard.cue.${cue.id}`)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => playSoundboardJingle(cue.id)}
              title={t('soundboard.previewLocal')}
              aria-label={t('soundboard.previewLocal')}
              className="px-2 border-l border-border text-muted-foreground hover:text-accent flex items-center justify-center"
            >
              <Headphones size={12} />
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
