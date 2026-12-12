import { ReactNode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'

/**
 * The frame of the planning's dialogs, same layout as MatchResultDialog and
 * QuickTournamentModal: full screen on a phone (a centred box leaves no room
 * for three selects and a keyboard at 390 px), a box from `sm` up, the body
 * scrolling between a fixed header and a fixed footer of actions. Escape
 * closes it unless a request is in flight.
 */
export default function PlanningDialog({
  label,
  header,
  onClose,
  busy = false,
  children,
  footer,
}: {
  label: string
  header: ReactNode
  onClose: () => void
  busy?: boolean
  children: ReactNode
  footer?: ReactNode
}) {
  const { t } = useTranslation()
  useBodyScrollLock(true)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  return (
    <div
      className="fixed inset-0 bg-background/90 z-50 flex items-stretch sm:items-center justify-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div className="bg-card sm:border border-border w-full sm:max-w-lg h-full sm:h-auto sm:max-h-[90dvh] flex flex-col overscroll-contain">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:pt-4 border-b border-border">
          <div className="min-w-0 flex-1">{header}</div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('common.close')}
            className="p-2 -m-2 text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">{children}</div>
        {footer && <div className="px-4 sm:px-6 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3 border-t border-border bg-card">{footer}</div>}
      </div>
    </div>
  )
}
