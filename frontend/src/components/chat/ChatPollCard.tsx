import { Check, Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatPollRemaining } from '../../lib/chatThreadUtils'
import type { ChatPoll } from '../../types'

interface ChatPollCardProps {
  messageId: number
  isMine: boolean
  poll: ChatPoll
  pollClock: number
  votersExpanded: boolean
  onToggleVoters: () => void
  onVote: (messageId: number, optionId: number) => void
}

/** Interactive poll card embedded inside a chat message bubble. */
export default function ChatPollCard({
  messageId,
  isMine,
  poll,
  pollClock,
  votersExpanded,
  onToggleVoters,
  onVote,
}: ChatPollCardProps) {
  const { t } = useTranslation()
  const remaining = poll.expires_at ? formatPollRemaining(poll.expires_at, pollClock) : null
  const isClosed = Boolean(poll.closed || (poll.expires_at && remaining === null))
  const hasAnyVoters = poll.options.some((o) => (o.voters?.length ?? 0) > 0)
  const needsExpand = poll.options.some((o) => (o.voters?.length ?? 0) > 3)
  const maxCount = Math.max(0, ...poll.options.map((o) => o.count))

  return (
    <div className="mt-2 space-y-1.5 min-w-[13.5rem]">
      {poll.options.map((o) => {
        const share = poll.total ? Math.round((o.count / poll.total) * 100) : 0
        const chosen = poll.my_option_id === o.id
        const isWinner = isClosed && maxCount > 0 && o.count === maxCount
        const voters = o.voters ?? []
        const shownVoters = votersExpanded ? voters : voters.slice(0, 3)
        const extraVoters = voters.length - shownVoters.length
        return (
          <div key={o.id}>
            <button
              type="button"
              onClick={() => onVote(messageId, o.id)}
              disabled={isClosed}
              aria-pressed={chosen}
              className={`relative block w-full text-left text-xs border overflow-hidden bg-black/25 ${
                isClosed ? 'cursor-default opacity-90' : 'hover:bg-black/35'
              } ${
                chosen || isWinner ? 'border-accent' : 'border-white/25'
              }`}
            >
              <span
                className={`absolute inset-y-0 left-0 transition-[width] duration-300 ${
                  chosen || isWinner ? 'bg-accent/45' : 'bg-white/15'
                }`}
                style={{ width: `${share}%` }}
                aria-hidden
              />
              <span className="relative flex items-center gap-2 px-2 py-1.5">
                {chosen && <Check size={11} strokeWidth={2} className="flex-shrink-0" />}
                <span className="flex-1 min-w-0 break-words font-medium">{o.label}</span>
                <span className="font-mono text-[11px] tabular-nums flex-shrink-0">
                  {poll.total > 0 ? `${share}% · ` : ''}{o.count}
                </span>
              </span>
            </button>
            {shownVoters.length > 0 && (
              <p className={`text-[10px] mt-0.5 pl-1 leading-snug break-words ${isMine ? 'text-white/80' : 'text-muted-foreground'}`}>
                {shownVoters.join(', ')}{extraVoters > 0 ? ` +${extraVoters}` : ''}
              </p>
            )}
          </div>
        )
      })}
      <div className={`flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] ${isMine ? 'text-white/80' : 'text-muted-foreground'}`}>
        <span className="inline-flex items-center gap-2">
          <span>{t('cravingChat.pollVotes', { count: poll.total })}</span>
          {hasAnyVoters && needsExpand && (
            <button
              type="button"
              onClick={onToggleVoters}
              className="underline hover:text-white transition-colors"
            >
              {votersExpanded
                ? t('cravingChat.pollHideVoters')
                : t('cravingChat.pollShowVoters', { count: poll.total })}
            </button>
          )}
        </span>
        {(poll.expires_at || isClosed) && (
          <span className={`inline-flex items-center gap-1 font-mono-label text-[10px] ${isClosed ? 'opacity-80' : 'text-amber-300'}`}>
            <Clock size={10} strokeWidth={1.75} aria-hidden />
            {isClosed
              ? t('cravingChat.pollEnded')
              : t('cravingChat.pollTimeLeft', { time: remaining })}
          </span>
        )}
      </div>
    </div>
  )
}
