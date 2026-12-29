import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

interface CollapsibleCardProps {
  id?: string
  storageKey: string
  title: ReactNode
  icon?: ReactNode
  summary?: ReactNode
  actions?: ReactNode
  defaultOpen?: boolean
  className?: string
  children: ReactNode
}

function readStoredOpen(storageKey: string, defaultOpen: boolean): boolean {
  try {
    const raw = localStorage.getItem(`lpm_sec_${storageKey}`)
    if (raw === '1') return true
    if (raw === '0') return false
  } catch {
    // private mode / quota: ignore
  }
  return defaultOpen
}

/**
 * Reusable Tron-brutalist collapsible card for the LAN Detail "Mission Control"
 * page. Persists each user's expand/collapse choice in localStorage while
 * keeping a live KPI summary visible in the header when collapsed.
 */
export default function CollapsibleCard({
  id,
  storageKey,
  title,
  icon,
  summary,
  actions,
  defaultOpen = true,
  className = '',
  children,
}: CollapsibleCardProps) {
  const [open, setOpen] = useState(() => readStoredOpen(storageKey, defaultOpen))

  useEffect(() => {
    setOpen(readStoredOpen(storageKey, defaultOpen))
  }, [storageKey, defaultOpen])

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(`lpm_sec_${storageKey}`, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

  return (
    <section
      id={id}
      className={`border border-border bg-card transition-colors duration-150 ${
        open ? '' : 'hover:border-accent/60'
      } ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex-1 min-w-0 flex items-center gap-2 text-left group"
        >
          <span className="font-mono-label text-accent flex items-center gap-1.5 truncate">
            {icon}
            <span className="truncate">{title}</span>
          </span>
          {summary && (
            <span className="font-mono text-[11px] text-muted-foreground border border-border bg-background/70 px-2 py-0.5 truncate max-w-[55%]">
              {summary}
            </span>
          )}
          <span className="ml-auto text-muted-foreground group-hover:text-accent transition-colors flex-shrink-0 pl-1">
            {open ? <ChevronUp size={15} strokeWidth={1.75} /> : <ChevronDown size={15} strokeWidth={1.75} />}
          </span>
        </button>

        {actions && (
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full w-full sm:w-auto">
            {actions}
          </div>
        )}
      </div>

      {open && (
        <div className="px-4 sm:px-6 pb-5 pt-1 border-t border-border/60">
          {children}
        </div>
      )}
    </section>
  )
}
