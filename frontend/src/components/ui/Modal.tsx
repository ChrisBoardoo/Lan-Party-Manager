import { ReactNode, useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface ModalProps {
  open?: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  maxWidthClassName?: string
  children: ReactNode
  footer?: ReactNode
  zIndexClassName?: string
}

/**
 * Shared brutalist dialog primitive (`0px` radius, 1px border, dark card):
 * handles `role="dialog"`, `aria-modal`, `aria-labelledby`, Escape, backdrop
 * click, body scroll lock, safe-area bottom inset, focus trap and focus restore.
 */
export default function Modal({
  open = true,
  onClose,
  title,
  subtitle,
  maxWidthClassName = 'max-w-md',
  children,
  footer,
  zIndexClassName = 'z-[80]',
}: ModalProps) {
  const { t } = useTranslation()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useBodyScrollLock(open)

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current

    // Move focus into the dialog on open if focus isn't already inside it.
    if (dialog && !dialog.contains(document.activeElement)) {
      const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      ;(first ?? dialog).focus()
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab' || !dialog) return
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      if (focusables.length === 0) {
        e.preventDefault()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className={`fixed inset-0 ${zIndexClassName} flex items-end sm:items-center justify-center sm:p-4`}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-background/80 backdrop-blur-[2px] cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative w-full ${maxWidthClassName} bg-card border-t sm:border border-border max-h-[calc(100dvh-2rem)] flex flex-col overscroll-contain outline-none pb-[env(safe-area-inset-bottom)] sm:pb-0`}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border flex-shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-black tracking-tight text-foreground leading-snug">
              {title}
            </h2>
            {subtitle && (
              <p className="font-mono-label text-[10px] text-muted-foreground mt-1">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-w-[44px] min-h-[44px] -m-2.5 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto flex-1 min-h-0">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-border bg-muted/30 flex items-center justify-end gap-2 flex-shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
