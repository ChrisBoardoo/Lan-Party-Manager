import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { CardItem } from '../../types'
import { costSymbols, inkVariables, withDefaults } from '../../lib/souvenirDesign'
import { useCardTilt } from './useCardTilt'

// A Souvenir card: a moment of the LAN — a photo, a trophy — printed like a
// Magic: The Gathering card (CrossWax's idea, 2026-10-30): a coloured frame, the
// title bar and its "mana cost" (the emotes), the art box, the type line, the
// text box (the trophy, the flavor text) and the stat box in the corner. Its
// look comes from `face.design` (lib/souvenirDesign.ts), the CSS from index.css
// (`.lpm-souvenir*`), sized in cqw like the crew cards. Each zone carries
// `data-zone`: the deck's editor uses it to pick what to edit on the card.

export type SouvenirZone = 'title' | 'cost' | 'art' | 'type' | 'text' | 'stat'

const pad = (n: number) => String(n).padStart(2, '0')

export default function SouvenirCard({
  card,
  interactive = true,
  className = '',
  imageUrl,
}: {
  card: CardItem
  interactive?: boolean
  className?: string
  /** The editor's preview of a draft card (its photo, before the lock copies it). */
  imageUrl?: string | null
}) {
  const { t } = useTranslation()
  const { ref, move, leave } = useCardTilt(interactive)
  const { face } = card
  const epic = card.rarity === 'epic'
  const design = withDefaults(face.design)
  const image = imageUrl !== undefined ? imageUrl : face.image_url
  const fx = Math.round((face.focus_x ?? 0.5) * 1000) / 10
  const fy = Math.round((face.focus_y ?? 0.5) * 1000) / 10
  const trophy = face.trophy
  const title = face.caption || trophy?.name || t('cards.souvenir.untitled')
  const typeLine = design.type_line || t('cards.souvenir.typeLine', { event: face.event_title })
  const flavor = design.flavor
  const symbols = costSymbols(face.emoji)
  const long = (flavor?.length ?? 0) + (trophy ? 40 : 0) > 110
  const number = face.number ? `${pad(face.number)}/${pad(face.edition_size)}` : ''

  return (
    <div className={`lpm-card-tilt ${className}`}>
      <div
        ref={ref}
        onPointerMove={move}
        onPointerLeave={leave}
        className={`lpm-card lpm-souvenir ${epic ? 'lpm-card--epic' : ''} ${face.withdrawn ? 'lpm-souvenir--withdrawn' : ''}`}
        data-frame={design.frame}
        data-foil={design.foil}
        data-active="false"
        role="img"
        aria-label={t('cards.souvenir.ariaLabel', {
          title,
          edition: face.event_title,
          rarity: t(`cards.rarity.${card.rarity}`),
        })}
        style={inkVariables(design) as CSSProperties}
      >
        <div className="lpm-souvenir__frame">
          <div className="lpm-souvenir__bar lpm-souvenir__title">
            <span className="lpm-souvenir__name" data-zone="title">{title}</span>
            <span className="lpm-souvenir__cost" data-zone="cost">
              {symbols.map((s, i) => (
                <span key={i} className="lpm-souvenir__mana">{s}</span>
              ))}
            </span>
          </div>
          <div className="lpm-souvenir__art" data-zone="art" data-filter={design.filter}>
            {face.withdrawn ? (
              <span className="lpm-souvenir__gone">{t('cards.souvenir.withdrawn')}</span>
            ) : image ? (
              <img
                src={image}
                alt=""
                draggable={false}
                loading="lazy"
                decoding="async"
                style={{
                  objectPosition: `${fx}% ${fy}%`,
                  transformOrigin: `${fx}% ${fy}%`,
                  transform: design.zoom > 1 ? `scale(${design.zoom})` : undefined,
                }}
              />
            ) : (
              <span className="lpm-souvenir__placeholder" aria-hidden="true">
                {symbols[0] ?? trophy?.emoji ?? '✦'}
              </span>
            )}
          </div>
          <div className="lpm-souvenir__bar lpm-souvenir__type">
            <span className="lpm-souvenir__typeline" data-zone="type">{typeLine}</span>
            <span className={`lpm-souvenir__gem ${epic ? 'lpm-souvenir__gem--epic' : ''}`} aria-hidden="true" />
          </div>
          <div
            className={`lpm-souvenir__box ${long ? 'lpm-souvenir__box--long' : ''} ${design.stat ? 'lpm-souvenir__box--stat' : ''}`}
            data-zone="text"
          >
            {trophy && (
              // The trophy's name only when the title doesn't already say it.
              <p>
                {trophy.emoji && <span>{trophy.emoji} </span>}
                {title !== trophy.name && <strong>{trophy.name}</strong>}
                {title !== trophy.name && trophy.winners.length > 0 && ' — '}
                {trophy.winners.join(' & ')}
              </p>
            )}
            {trophy && flavor && <hr />}
            {flavor && <p className="lpm-souvenir__flavor">{flavor}</p>}
          </div>
          {design.stat && (
            <div className="lpm-souvenir__stat" data-zone="stat">{design.stat}</div>
          )}
        </div>
        <div className="lpm-souvenir__foot">
          <span>{[number, face.year].filter(Boolean).join(' · ')}</span>
          <span>LPM · {t(`cards.rarity.${card.rarity}`)}</span>
        </div>
        {design.foil !== 'none' && <div className="lpm-souvenir__foil" aria-hidden="true" />}
        {epic && (
          <>
            <div className="lpm-card__holo" aria-hidden="true" />
            <div className="lpm-card__glitter" aria-hidden="true" />
          </>
        )}
        <div className="lpm-card__glare" aria-hidden="true" />
      </div>
    </div>
  )
}
