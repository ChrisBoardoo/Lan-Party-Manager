// What the duel screens say about a game (components/duels, pages/DuelPage).
import type { TFunction } from 'i18next'
import type { Duel, DuelSide } from '../types'
import { remainingParts } from './chess'

/** The colour a member plays in this game, or null for a spectator. */
export function sideOf(duel: Duel, userId: number | undefined): DuelSide | null {
  if (userId === undefined) return null
  if (duel.white?.id === userId) return 'white'
  if (duel.black?.id === userId) return 'black'
  return null
}

export function remainingLabel(ms: number, t: TFunction): string {
  const { days, hours, minutes } = remainingParts(ms)
  if (days > 0) return t('duels.time.days', { d: days, h: hours })
  if (hours > 0) return t('duels.time.hours', { h: hours, m: minutes })
  if (minutes > 0) return t('duels.time.minutes', { m: minutes })
  return t('duels.time.soon')
}

/** "alice wins by checkmate", "Draw: stalemate". */
export function resultLabel(duel: Duel, t: TFunction): string {
  const reason = duel.end_reason ?? ''
  if (duel.result === 'draw') {
    const key = reason === 'abandoned' ? 'abandonedDraw' : reason
    return t('duels.result.draw', { why: t(`duels.endReason.${key}`, { defaultValue: reason }) })
  }
  const winner = duel.result === 'white' ? duel.white : duel.black
  return t('duels.result.win', {
    name: winner?.username ?? '?',
    why: t(`duels.endReason.${reason}`, { defaultValue: reason }),
  })
}
