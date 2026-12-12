import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BEST_OF_CHOICES, winsNeeded } from '../lib/matchSeries'

export interface FormatValue {
  bestOf: number
  /** null = the final is played like the other matches. */
  finalBestOf: number | null
  allowDraws: boolean
}

export const DEFAULT_FORMAT: FormatValue = { bestOf: 1, finalBestOf: null, allowDraws: false }

/**
 * A tournament's match format (1.6.0): BO1/BO3/BO5, a different BO for the
 * final (elimination only), and draws (round-robin BO1 only, off by default —
 * for the games that can end level, FIFA and the like). A choice the format
 * makes meaningless is hidden; formatSettings() drops it from what is sent.
 * Shared by the create/edit modal and the quick tournament.
 */
export default function TournamentFormatFields({
  bracketType,
  value,
  onChange,
  disabled,
}: {
  bracketType: string
  value: FormatValue
  onChange: (next: FormatValue) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  const isRoundRobin = bracketType === 'round_robin'
  const groupLabel = 'font-mono-label text-muted-foreground block mb-1.5'

  return (
    <div className="space-y-4">
      <div role="group" aria-labelledby={`${id}-bo`}>
        <p id={`${id}-bo`} className={groupLabel}>{t('tournaments.format.bestOfLabel')}</p>
        <div className="grid grid-cols-3 gap-2">
          {BEST_OF_CHOICES.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={value.bestOf === n}
              onClick={() => onChange({ ...value, bestOf: n })}
              disabled={disabled}
              className={`h-11 border font-mono-label text-sm transition-colors disabled:opacity-40 ${
                value.bestOf === n
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-border text-muted-foreground hover:border-border-hover'
              }`}
            >
              {t('tournaments.format.bo', { n })}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground mt-1.5">
          {t('tournaments.format.bestOfHint', { count: winsNeeded(value.bestOf) })}
        </p>
      </div>

      {!isRoundRobin && (
        <label htmlFor={`${id}-final`} className="block">
          <span className={groupLabel}>{t('tournaments.format.finalLabel')}</span>
          <select
            id={`${id}-final`}
            aria-label={t('tournaments.format.finalLabel')}
            value={value.finalBestOf ?? ''}
            onChange={(e) => onChange({ ...value, finalBestOf: e.target.value ? Number(e.target.value) : null })}
            disabled={disabled}
            className="w-full h-12 px-4 bg-input border border-border text-foreground focus:border-accent outline-none text-sm"
          >
            <option value="">{t('tournaments.format.finalSame')}</option>
            {BEST_OF_CHOICES.map((n) => (
              <option key={n} value={n}>{t('tournaments.format.bo', { n })}</option>
            ))}
          </select>
        </label>
      )}

      {isRoundRobin && value.bestOf === 1 && (
        <div>
          <label htmlFor={`${id}-draws`} className="flex items-center gap-3 cursor-pointer min-h-[44px] text-sm text-foreground">
            <input
              id={`${id}-draws`}
              type="checkbox"
              aria-label={t('tournaments.format.drawsLabel')}
              checked={value.allowDraws}
              onChange={(e) => onChange({ ...value, allowDraws: e.target.checked })}
              disabled={disabled}
              className="w-4 h-4 flex-shrink-0"
            />
            {t('tournaments.format.drawsLabel')}
          </label>
          <p className="text-[11px] text-muted-foreground">{t('tournaments.format.drawsHint')}</p>
        </div>
      )}
    </div>
  )
}

/** "BO3 · final BO5 · draws allowed", for a tournament's header. */
export function formatSummary(
  tournament: { bracket_type: string; best_of: number; final_best_of: number | null; allow_draws: boolean },
  t: (k: string, o?: Record<string, unknown>) => string,
): string {
  const parts = [t('tournaments.format.bo', { n: tournament.best_of })]
  if (tournament.bracket_type !== 'round_robin' && tournament.final_best_of != null && tournament.final_best_of !== tournament.best_of) {
    parts.push(t('tournaments.format.finalIn', { n: tournament.final_best_of }))
  }
  if (tournament.bracket_type === 'round_robin' && tournament.allow_draws) parts.push(t('tournaments.format.drawsOn'))
  return parts.join(' · ')
}
