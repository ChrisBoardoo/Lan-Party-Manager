import { useTranslation } from 'react-i18next'
import type { CardItem } from '../../types'
import SouvenirCard from './SouvenirCard'
import { useCardTilt } from './useCardTilt'

// A crew card: the member's photo as it was at that LAN (a copy, so a later
// avatar change never touches it), their name, the edition, and — on an Epic —
// the trophies they won there, under a holographic sheen. The look lives in
// index.css (`.lpm-card*`), sized in cqw so the card scales with its width:
// give the wrapper a width, the card fills it. A Souvenir card goes to
// SouvenirCard: every place that shows a card (opening, collection, market,
// trades) shows both kinds.

interface CardProps {
  card: CardItem
  /** Tilt and light follow the pointer (mouse; touch only where the page doesn't scroll). */
  interactive?: boolean
  className?: string
}

export default function PlayerCard(props: CardProps) {
  return props.card.face.kind === 'souvenir' ? <SouvenirCard {...props} /> : <MemberCard {...props} />
}

function MemberCard({ card, interactive = true, className = '' }: CardProps) {
  const { t } = useTranslation()
  const { ref, move, leave } = useCardTilt(interactive)
  const { face } = card
  const epic = card.rarity === 'epic'
  const username = face.username ?? ''

  // "C'est La LAN 2026 #2" already says the year: don't print it twice.
  const edition = face.year && !face.event_title.includes(String(face.year)) ? `${face.event_title} · ${face.year}` : face.event_title
  const number = face.number ? `${String(face.number).padStart(2, '0')} / ${String(face.edition_size).padStart(2, '0')}` : ''
  const meta = face.departed
    ? t('cards.departed')
    : card.kind === 'signature'
      ? t('cards.signature')
      : face.xp_level != null
        ? t('cards.level', { level: face.xp_level })
        : face.year ?? ''

  return (
    <div className={`lpm-card-tilt ${className}`}>
      <div
        ref={ref}
        onPointerMove={move}
        onPointerLeave={leave}
        className={`lpm-card ${epic ? 'lpm-card--epic' : ''} ${face.departed ? 'lpm-card--departed' : ''}`}
        data-active="false"
        role="img"
        aria-label={t('cards.ariaLabel', {
          name: username,
          edition: face.event_title,
          rarity: t(`cards.rarity.${card.rarity}`),
        })}
      >
        <div className="lpm-card__inner">
          <div className="lpm-card__top">
            <span>{edition}</span>
            <span>{number}</span>
          </div>
          <div className="lpm-card__photo">
            {face.image_url ? (
              <img src={face.image_url} alt="" draggable={false} loading="lazy" decoding="async" />
            ) : (
              <span className="lpm-card__initial" aria-hidden="true">
                {username.charAt(0).toUpperCase()}
              </span>
            )}
          </div>
          <div className="lpm-card__name">{username}</div>
          <div className="lpm-card__meta">{meta}</div>
          {epic && face.trophies.length > 0 && (
            <div className="lpm-card__meta lpm-card__meta--accent">{face.trophies.join(' · ')}</div>
          )}
          <div className="lpm-card__foot">
            <span>Lan Party Manager</span>
            <span className={epic ? 'lpm-card__rarity' : ''}>{t(`cards.rarity.${card.rarity}`)}</span>
          </div>
        </div>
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

/** The face-down side, for the booster reveal. */
export function CardBack({ label, className = '' }: { label?: string; className?: string }) {
  return (
    <div className={`lpm-card-back ${className}`} aria-hidden="true">
      <span className="lpm-card-back__logo">LPM</span>
      {label && <span className="lpm-card-back__label">{label}</span>}
    </div>
  )
}
