import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Volume2, VolumeX } from 'lucide-react'
import { movePairs, type PieceColor, type PieceType } from '../../lib/chess'
import { chessSoundOn, setChessSound } from '../../lib/chessSound'
import type { DuelSide } from '../../types'
import { LIGHT_SQUARE, pieceSrc } from './ChessBoard'

// The pieces around a chessboard, shared by a duel between members (DuelPage)
// and a game against the computer (BotGamePage).

/** A player above or below the board: who, which colour, whose move, and the
 *  pieces they took. */
export function PlayerStrip({ avatar, name, side, toMove, isMe, taken }: {
  avatar: ReactNode
  name: string
  side: DuelSide
  toMove: boolean
  isMe: boolean
  /** The other side's pieces this player took. */
  taken: PieceType[]
}) {
  const { t } = useTranslation()
  const takenColor: PieceColor = side === 'white' ? 'b' : 'w'
  return (
    <div className={`flex items-center gap-3 px-2 py-2 border ${toMove ? 'border-accent' : 'border-transparent'}`}>
      {avatar}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-foreground truncate">
          {name}
          {isMe && <span className="font-normal text-muted-foreground"> ({t('duels.you')})</span>}
        </p>
        <p className="font-mono-label text-muted-foreground text-[10px]">{t(`duels.${side}`)}</p>
      </div>
      {taken.length > 0 && (
        <div role="img" aria-label={`${t('duels.taken')}: ${taken.length}`} className="flex flex-wrap justify-end max-w-[55%] px-1" style={{ background: LIGHT_SQUARE }}>
          {taken.map((type, i) => (
            <img key={i} src={pieceSrc({ color: takenColor, type })} alt="" className="w-4 h-4 sm:w-5 sm:h-5 -ml-1 first:ml-0" />
          ))}
        </div>
      )}
    </div>
  )
}

/** The board's sound, off unless turned on; remembered on this device. */
export function SoundSwitch() {
  const { t } = useTranslation()
  const [on, setOn] = useState(chessSoundOn)
  const Icon = on ? Volume2 : VolumeX
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => {
        setChessSound(!on)
        setOn(!on)
      }}
      className="shrink-0 inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0 font-mono-label text-[10px] text-muted-foreground hover:text-foreground"
    >
      <Icon size={14} aria-hidden="true" />
      {on ? t('duels.soundOn') : t('duels.soundOff')}
    </button>
  )
}

/** The game's moves in SAN, two to a line. */
export function MoveList({ sans }: { sans: string[] }) {
  const { t } = useTranslation()
  return (
    <div>
      <h2 className="font-mono-label text-muted-foreground mb-2">{t('duels.moves')}</h2>
      {sans.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('duels.noMoves')}</p>
      ) : (
        <ol className="border border-border max-h-64 overflow-y-auto text-sm font-mono divide-y divide-border">
          {movePairs(sans).map(([n, white, black]) => (
            <li key={n} className="grid grid-cols-[2.5rem_1fr_1fr] px-3 py-1">
              <span className="text-muted-foreground">{n}.</span>
              <span className="text-foreground">{white}</span>
              <span className="text-foreground">{black ?? ''}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
