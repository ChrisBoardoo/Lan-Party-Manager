import { useTranslation } from 'react-i18next'
import { CalendarPlus, ChevronRight, Trash2 } from 'lucide-react'
import type { ScheduleBlock } from '../../types'
import { swatchFor } from '../../lib/calendarColors'
import { localeOf, slotLabel } from '../../lib/planningTime'
import ResponseButtons from './ResponseButtons'

/**
 * Under the calendar: the proposals waiting for answers (where a phone votes:
 * the calendar shows one day at a time, this list the whole LAN), and the
 * proposals from before 1.6.0 that have no time yet ("to place").
 */
export default function ProposalLists({
  pending,
  toPlace,
  busyIds,
  answerState,
  onOpen,
  onAnswer,
  onPlace,
  onDelete,
}: {
  pending: ScheduleBlock[]  // placed proposals, sorted by start
  toPlace: ScheduleBlock[]
  busyIds: ReadonlySet<number>
  answerState: (block: ScheduleBlock) => { allowed: boolean; reason?: string }
  onOpen: (block: ScheduleBlock) => void
  onAnswer: (block: ScheduleBlock, available: boolean | null) => void
  onPlace: (block: ScheduleBlock) => void
  onDelete: (block: ScheduleBlock) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = localeOf(i18n.language)
  const heading = 'font-mono-label text-muted-foreground mb-3 flex items-center gap-2'

  return (
    <div className="space-y-8 mt-8">
      <section aria-labelledby="planning-pending">
        <h2 id="planning-pending" className={heading}>
          {t('planning.pending.title')}
          <span className="text-accent">{pending.length}</span>
        </h2>
        {pending.length === 0 ? (
          <p className="border border-border bg-card px-4 py-6 text-sm text-muted-foreground">{t('planning.pending.empty')}</p>
        ) : (
          <ul className="space-y-2">
            {pending.map((block) => {
              const swatch = swatchFor(block.color, block.game)
              const state = answerState(block)
              return (
                <li key={block.id} className="border border-border bg-card flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onOpen(block)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                  >
                    <span className="w-1 self-stretch min-h-[36px] flex-shrink-0" style={{ backgroundColor: swatch.hex }} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-foreground truncate group-hover:text-accent transition-colors">{block.game}</span>
                      <span className="block font-mono-label text-[10px] text-muted-foreground mt-0.5">
                        {slotLabel(block.proposed_start!, block.proposed_end!, locale)}
                        <span className="text-accent"> · {t('planning.pending.counts', { yes: block.yes_count, no: block.no_count })}</span>
                      </span>
                    </span>
                    <ChevronRight size={14} className="text-muted-foreground flex-shrink-0 sm:hidden" aria-hidden />
                  </button>
                  <ResponseButtons
                    mine={block.my_response}
                    onAnswer={(value) => onAnswer(block, value)}
                    disabled={!state.allowed || busyIds.has(block.id)}
                    disabledReason={state.reason}
                  />
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {toPlace.length > 0 && (
        <section aria-labelledby="planning-to-place">
          <h2 id="planning-to-place" className={heading}>
            {t('planning.toPlace.title')}
            <span className="text-accent">{toPlace.length}</span>
          </h2>
          <p className="text-xs text-muted-foreground mb-3">{t('planning.toPlace.note')}</p>
          <ul className="space-y-2">
            {toPlace.map((block) => (
              <li key={block.id} className="border border-border bg-card flex items-center gap-3 px-4 py-3">
                <button type="button" onClick={() => onOpen(block)} className="min-w-0 flex-1 text-left group">
                  <span className="block font-bold text-foreground truncate group-hover:text-accent transition-colors">{block.game}</span>
                  {block.created_by_username && (
                    <span className="block font-mono-label text-[10px] text-muted-foreground mt-0.5">
                      {t('planning.details.by', { name: block.created_by_username })}
                    </span>
                  )}
                </button>
                {block.can_edit && (
                  <>
                    <button
                      type="button"
                      onClick={() => onPlace(block)}
                      disabled={busyIds.has(block.id)}
                      className="min-h-[40px] px-3 flex items-center gap-1.5 font-mono-label text-[10px] border border-border text-foreground hover:border-accent hover:text-accent transition-colors disabled:opacity-40"
                    >
                      <CalendarPlus size={12} /> {t('planning.toPlace.place')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(block)}
                      disabled={busyIds.has(block.id)}
                      aria-label={t('common.delete')}
                      title={t('common.delete')}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center text-muted-foreground hover:text-red-400 transition-colors disabled:opacity-40"
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
