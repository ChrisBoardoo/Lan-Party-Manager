import { useTranslation } from 'react-i18next'
import { CALENDAR_PALETTE, swatchFor } from '../../lib/calendarColors'

/**
 * A block's colour: "Auto" (null, derived from the game's name, so the same
 * game always lands on the same colour) or one of the 11 palette keys.
 * Swatches are 32 px, tappable on a phone.
 */
export default function ColorPicker({
  value,
  game,
  onChange,
  disabled,
}: {
  value: string | null
  game: string
  onChange: (key: string | null) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const auto = swatchFor(null, game)

  return (
    <fieldset disabled={disabled}>
      <legend className="font-mono-label text-muted-foreground block mb-1.5">{t('planning.color')}</legend>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-pressed={value === null}
          title={t('planning.form.colorAutoHint')}
          className={`h-8 px-2.5 flex items-center gap-1.5 border font-mono-label text-[10px] transition-colors ${
            value === null ? 'border-foreground text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          <span className="w-3 h-3 flex-shrink-0" style={{ backgroundColor: auto.hex }} aria-hidden />
          {t('planning.form.colorAuto')}
        </button>
        {CALENDAR_PALETTE.map((swatch) => (
          <button
            key={swatch.key}
            type="button"
            onClick={() => onChange(swatch.key)}
            title={t(`planning.colors.${swatch.key}`)}
            aria-label={t(`planning.colors.${swatch.key}`)}
            aria-pressed={value === swatch.key}
            className={`w-8 h-8 flex-shrink-0 transition-shadow ${
              value === swatch.key ? 'ring-2 ring-offset-2 ring-offset-card ring-foreground' : ''
            }`}
            style={{ backgroundColor: swatch.hex }}
          />
        ))}
      </div>
    </fieldset>
  )
}
