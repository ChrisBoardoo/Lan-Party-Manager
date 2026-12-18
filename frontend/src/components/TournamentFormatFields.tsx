import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BEST_OF_CHOICES, winsNeeded } from '../lib/matchSeries'
import type { Tournament } from '../types'

export const BRACKET_TYPE_CHOICES = [
  { value: 'single_elimination', labelKey: 'tournaments.modal.bracketSingleElim' },
  { value: 'round_robin', labelKey: 'tournaments.modal.bracketRoundRobin' },
  { value: 'groups_then_knockout', labelKey: 'tournaments.modal.bracketGroupsKnockout' },
  { value: 'double_elimination', labelKey: 'tournaments.modal.bracketDoubleElim' },
  { value: 'swiss', labelKey: 'tournaments.modal.bracketSwiss' },
  { value: 'ffa_points', labelKey: 'tournaments.modal.bracketFfaPoints' },
] as const

export interface FormatValue {
  bestOf: number
  /** null = the final is played like the other matches. */
  finalBestOf: number | null
  allowDraws: boolean
  thirdPlaceMatch?: boolean
  groupCount?: 2 | 4
  swissRounds?: number
  ffaRounds?: number
  allowBracketReset?: boolean
}

export const DEFAULT_FORMAT: FormatValue = {
  bestOf: 1,
  finalBestOf: null,
  allowDraws: false,
  thirdPlaceMatch: false,
  groupCount: 2,
  swissRounds: 3,
  ffaRounds: 4,
  allowBracketReset: true,
}

export function formatValueFromTournament(t: Tournament): FormatValue {
  return {
    bestOf: t.best_of,
    finalBestOf: t.final_best_of,
    allowDraws: t.allow_draws,
    thirdPlaceMatch: !!t.third_place_match,
    groupCount: t.group_count === 4 ? 4 : 2,
    swissRounds: t.swiss_rounds ?? 3,
    ffaRounds: t.ffa_rounds ?? 4,
    allowBracketReset: t.allow_bracket_reset ?? true,
  }
}

export function extraFormatPayload(bracketType: string, v: FormatValue) {
  return {
    third_place_match:
      bracketType === 'single_elimination' || bracketType === 'groups_then_knockout'
        ? !!v.thirdPlaceMatch
        : false,
    group_count: bracketType === 'groups_then_knockout' ? (v.groupCount ?? 2) : null,
    swiss_rounds: bracketType === 'swiss' ? (v.swissRounds ?? 3) : null,
    ffa_rounds: bracketType === 'ffa_points' ? (v.ffaRounds ?? 4) : null,
    allow_bracket_reset: bracketType === 'double_elimination' ? (v.allowBracketReset ?? true) : true,
  }
}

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
  const isFfa = bracketType === 'ffa_points'
  const hasFinal =
    bracketType === 'single_elimination' ||
    bracketType === 'groups_then_knockout' ||
    bracketType === 'double_elimination'
  const supportsDraws =
    bracketType === 'round_robin' ||
    bracketType === 'groups_then_knockout' ||
    bracketType === 'swiss'
  const supportsThirdPlace =
    bracketType === 'single_elimination' || bracketType === 'groups_then_knockout'
  const groupLabel = 'font-mono-label text-muted-foreground block mb-1.5'

  return (
    <div className="space-y-4">
      {!isFfa && (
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
      )}

      {hasFinal && (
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

      {supportsThirdPlace && (
        <label htmlFor={`${id}-bronze`} className="flex items-center gap-3 cursor-pointer min-h-[40px] text-sm text-foreground">
          <input
            id={`${id}-bronze`}
            type="checkbox"
            checked={!!value.thirdPlaceMatch}
            onChange={(e) => onChange({ ...value, thirdPlaceMatch: e.target.checked })}
            disabled={disabled}
            className="w-4 h-4 flex-shrink-0"
          />
          {t('tournaments.format.thirdPlaceLabel')}
        </label>
      )}

      {bracketType === 'groups_then_knockout' && (
        <div>
          <span className={groupLabel}>{t('tournaments.format.groupCountLabel')}</span>
          <div className="grid grid-cols-2 gap-2">
            {([2, 4] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => onChange({ ...value, groupCount: cnt })}
                disabled={disabled}
                className={`h-10 border font-mono-label text-xs transition-colors ${
                  (value.groupCount ?? 2) === cnt
                    ? 'border-accent text-accent bg-accent/10'
                    : 'border-border text-muted-foreground hover:border-border-hover'
                }`}
              >
                {t('tournaments.format.groupsOption', { count: cnt })}
              </button>
            ))}
          </div>
        </div>
      )}

      {bracketType === 'swiss' && (
        <div>
          <span className={groupLabel}>{t('tournaments.format.swissRoundsLabel')}</span>
          <div className="grid grid-cols-3 gap-2">
            {([3, 4, 5] as const).map((rn) => (
              <button
                key={rn}
                type="button"
                onClick={() => onChange({ ...value, swissRounds: rn })}
                disabled={disabled}
                className={`h-10 border font-mono-label text-xs transition-colors ${
                  (value.swissRounds ?? 3) === rn
                    ? 'border-accent text-accent bg-accent/10'
                    : 'border-border text-muted-foreground hover:border-border-hover'
                }`}
              >
                {t('tournaments.format.roundsCount', { count: rn })}
              </button>
            ))}
          </div>
        </div>
      )}

      {bracketType === 'ffa_points' && (
        <label htmlFor={`${id}-ffa-rounds`} className="block">
          <span className={groupLabel}>{t('tournaments.format.ffaRoundsLabel')}</span>
          <input
            id={`${id}-ffa-rounds`}
            type="number"
            min={1}
            max={12}
            value={value.ffaRounds ?? 4}
            onChange={(e) => onChange({ ...value, ffaRounds: Math.max(1, Math.min(12, Number(e.target.value) || 4)) })}
            disabled={disabled}
            className="w-full h-11 px-4 bg-input border border-border text-foreground focus:border-accent outline-none text-sm"
          />
          <p className="text-[11px] text-muted-foreground mt-1">{t('tournaments.format.ffaHint')}</p>
        </label>
      )}

      {bracketType === 'double_elimination' && (
        <label htmlFor={`${id}-reset`} className="flex items-center gap-3 cursor-pointer min-h-[40px] text-sm text-foreground">
          <input
            id={`${id}-reset`}
            type="checkbox"
            checked={value.allowBracketReset ?? true}
            onChange={(e) => onChange({ ...value, allowBracketReset: e.target.checked })}
            disabled={disabled}
            className="w-4 h-4 flex-shrink-0"
          />
          {t('tournaments.format.bracketResetLabel')}
        </label>
      )}

      {supportsDraws && value.bestOf === 1 && (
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
  tournament: {
    bracket_type: string
    best_of: number
    final_best_of: number | null
    allow_draws: boolean
    ffa_rounds?: number | null
  },
  t: (k: string, o?: Record<string, unknown>) => string,
): string {
  if (tournament.bracket_type === 'ffa_points') {
    return t('tournaments.format.roundsCount', { count: tournament.ffa_rounds ?? 4 })
  }
  const hasFinal =
    tournament.bracket_type === 'single_elimination' ||
    tournament.bracket_type === 'groups_then_knockout' ||
    tournament.bracket_type === 'double_elimination'
  const supportsDraws =
    tournament.bracket_type === 'round_robin' ||
    tournament.bracket_type === 'groups_then_knockout' ||
    tournament.bracket_type === 'swiss'
  const parts = [t('tournaments.format.bo', { n: tournament.best_of })]
  if (hasFinal && tournament.final_best_of != null && tournament.final_best_of !== tournament.best_of) {
    parts.push(t('tournaments.format.finalIn', { n: tournament.final_best_of }))
  }
  if (supportsDraws && tournament.allow_draws) parts.push(t('tournaments.format.drawsOn'))
  return parts.join(' · ')
}
