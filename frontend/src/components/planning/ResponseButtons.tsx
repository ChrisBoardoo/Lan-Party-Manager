import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'

/**
 * "Je joue" / "Pas dispo" on a proposal's slot. Pressing the answer already
 * given takes it back (null), so the pair works as a toggle in a list; the
 * details dialog also offers an explicit "take my answer back".
 */
export default function ResponseButtons({
  mine,
  onAnswer,
  disabled,
  disabledReason,
}: {
  mine: boolean | null
  onAnswer: (available: boolean | null) => void
  disabled?: boolean
  disabledReason?: string
}) {
  const { t } = useTranslation()
  const base =
    'min-h-[40px] px-3 flex items-center justify-center gap-1.5 font-mono-label text-[10px] border transition-colors ' +
    'disabled:opacity-40 disabled:pointer-events-none'

  return (
    <div className="flex gap-2" title={disabled ? disabledReason : undefined}>
      <button
        type="button"
        onClick={() => onAnswer(mine === true ? null : true)}
        aria-pressed={mine === true}
        disabled={disabled}
        className={`${base} ${
          mine === true
            ? 'bg-accent border-accent text-accent-foreground'
            : 'border-border text-muted-foreground hover:text-foreground hover:border-border-hover'
        }`}
      >
        <Check size={12} strokeWidth={2} /> {t('planning.answer.yes')}
      </button>
      <button
        type="button"
        onClick={() => onAnswer(mine === false ? null : false)}
        aria-pressed={mine === false}
        disabled={disabled}
        className={`${base} ${
          mine === false
            ? 'border-red-600 text-red-400 bg-red-950/30'
            : 'border-border text-muted-foreground hover:text-foreground hover:border-border-hover'
        }`}
      >
        <X size={12} strokeWidth={2} /> {t('planning.answer.no')}
      </button>
    </div>
  )
}
