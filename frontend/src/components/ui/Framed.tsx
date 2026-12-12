import type { ReactNode } from 'react'
import { useCosmetics } from '../../contexts/CosmeticsContext'
import { NAME_COLORS } from '../../lib/nameColors'
import type { FrameKey, NameColorKey } from '../../types'

/** An avatar in the frame its member wears (backend cosmetics.py), or as it is
 *  when they wear none. It wraps the avatar's own box: the frame is a foil ring
 *  around it whose colours slowly turn (`.lpm-frame` in index.css, one turn in
 *  12 s, still with reduced motion). `large` makes the ring thicker, for a big
 *  avatar. `frame` forces one: the shop's previews, the kiosk (no member
 *  session there, its summary carries it).
 *  `keepSpace`: in a list, a member without a frame keeps the frame's room
 *  (transparent) while frames are on — or always when `frame` is given, as on
 *  the kiosk — so the rows stay aligned. */
export function FramedAvatar({
  userId,
  frame,
  large = false,
  round = false,
  keepSpace = false,
  children,
}: {
  userId?: number | null
  frame?: FrameKey | null
  large?: boolean
  round?: boolean
  keepSpace?: boolean
  children: ReactNode
}) {
  const { active, styleOf } = useCosmetics()
  const worn = frame !== undefined ? frame : styleOf(userId)?.frame ?? null
  if (!worn && !(keepSpace && (active || frame !== undefined))) return <>{children}</>
  return (
    <span
      data-frame={worn ?? 'none'}
      className={`lpm-frame${large ? ' lpm-frame--lg' : ''}${round ? ' rounded-full' : ''}`}
    >
      {worn && (
        <span className="lpm-frame__foil" aria-hidden>
          <span />
        </span>
      )}
      {children}
    </span>
  )
}

/** A member's name in the colour they picked (unlocked by a frame they own), or
 *  as it is. `color` forces one (the shop's swatches). */
export function StyledName({
  userId,
  color,
  children,
}: {
  userId?: number | null
  color?: NameColorKey | null
  children: ReactNode
}) {
  const { styleOf } = useCosmetics()
  const worn = color !== undefined ? color : styleOf(userId)?.name_color ?? null
  const shade = worn ? NAME_COLORS[worn] : undefined
  if (!shade) return <>{children}</>
  return (
    <span data-color={worn} style={{ color: shade }}>
      {children}
    </span>
  )
}
