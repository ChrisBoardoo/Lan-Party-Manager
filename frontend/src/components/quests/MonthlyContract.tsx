import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ChevronRight, ChevronUp, ScrollText } from 'lucide-react'
import { useAppConfig } from '../../contexts/AppConfigContext'
import { useToast } from '../../contexts/ToastContext'
import { questsApi } from '../../lib/api'
import type { QuestContract } from '../../types'

// Where each objective gets done.
const WHERE: Record<string, string> = {
  lol_squad: '/games-finder',
  minigame: '/minigames',
  chat_days: '/craving-chat',
  rsvp_next: '/events',
  planning_vote: '/planning',
}

/** Toast once a month, the first time a page sees the contract met. Storage
 *  can be missing or throw (private window): then no toast, never an error. */
function sayMetOnce(month: string, say: () => void) {
  const key = `lpm.quests.met.${month}`
  try {
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, '1')
  } catch {
    return
  }
  say()
}

function readCollapsedPref(month: string, defaultCollapsed: boolean): boolean {
  try {
    const stored = localStorage.getItem(`lpm.quests.collapsed.${month}`)
    if (stored === '1') return true
    if (stored === '0') return false
  } catch {
    // Private window or storage blocked
  }
  return defaultCollapsed
}

function writeCollapsedPref(month: string, collapsed: boolean) {
  try {
    localStorage.setItem(`lpm.quests.collapsed.${month}`, collapsed ? '1' : '0')
  } catch {
    // Ignore storage errors
  }
}

/**
 * The month's contract (quests.py): two objectives out of three for some XP.
 * Loads itself and stays silent on error — the endpoint is gated by the
 * feature, and a 404 must never blank the page around it.
 *
 * Once the contract is met, it auto-collapses into a compact one-line bar so
 * it doesn't monopolize vertical space on the Hub for the rest of the month.
 */
export default function MonthlyContract({ shopLink = true, className = '' }: { shopLink?: boolean; className?: string }) {
  const { t, i18n } = useTranslation()
  const { questsEnabled } = useAppConfig()
  const { push } = useToast()
  const [contract, setContract] = useState<QuestContract | null>(null)
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    if (!questsEnabled) {
      setContract(null)
      return
    }
    let cancelled = false
    questsApi
      .current()
      .then((c) => {
        if (cancelled) return
        setContract(c)
        setCollapsed(readCollapsedPref(c.month, c.done))
        if (c.done) sayMetOnce(c.month, () => push(t('quests.metToast', { xp: c.xp })))
      })
      .catch(() => setContract(null))
    return () => {
      cancelled = true
    }
  }, [questsEnabled, push, t])

  if (!contract || contract.objectives.length === 0) return null

  const [year, month] = contract.month.split('-').map(Number)
  const monthName = new Date(year, month - 1, 1).toLocaleDateString(i18n.language, { month: 'long' })

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      writeCollapsedPref(contract.month, next)
      return next
    })
  }

  if (collapsed) {
    return (
      <section className={`border bg-card px-4 py-3 ${contract.done ? 'border-accent/60' : 'border-border'} ${className}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-4 h-4 flex-shrink-0 border flex items-center justify-center ${
                contract.done ? 'bg-accent border-accent text-accent-foreground' : 'border-border text-accent'
              }`}
            >
              {contract.done ? <Check size={11} strokeWidth={2.5} /> : <ScrollText size={10} strokeWidth={1.8} />}
            </span>
            <p className="font-mono-label text-[11px] text-foreground truncate">
              {t('quests.title', { month: monthName })}
              {contract.done && (
                <span className="text-accent ml-2">· {t('quests.compactDone', { xp: contract.xp })}</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            {contract.done && shopLink && (
              <Link
                to="/collection"
                className="inline-flex items-center gap-1 font-mono-label text-[10px] text-accent hover:underline"
              >
                {t('quests.toShop')} <ChevronRight size={11} />
              </Link>
            )}
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-expanded={false}
              className="inline-flex items-center gap-1 font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              {t('quests.expand')} <ChevronDown size={12} />
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className={`border bg-card p-6 ${contract.done ? 'border-accent' : 'border-border'} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
        <p className="font-mono-label text-accent flex items-center gap-1.5">
          <ScrollText size={12} strokeWidth={1.5} /> {t('quests.title', { month: monthName })}
        </p>
        <div className="flex items-center gap-3">
          <p className="font-mono-label text-[10px] text-muted-foreground">
            {contract.days_left <= 1 ? t('quests.lastDay') : t('quests.daysLeft', { count: contract.days_left })}
          </p>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-expanded={true}
            className="inline-flex items-center gap-1 font-mono-label text-[10px] text-muted-foreground hover:text-foreground transition-colors"
          >
            {t('quests.collapse')} <ChevronUp size={12} />
          </button>
        </div>
      </div>
      <p className="text-sm text-foreground mb-5">
        {contract.done
          ? t('quests.met', { xp: contract.xp })
          : t('quests.goal', { count: contract.required, total: contract.objectives.length, xp: contract.xp })}
      </p>

      <ul className="border border-border">
        {contract.objectives.map((o) => (
          <li key={o.code} className="border-b border-border last:border-0">
            <Link
              to={WHERE[o.code] ?? '/'}
              className="flex items-center gap-4 px-4 py-3 hover:bg-muted/40 transition-colors"
            >
              <span
                className={`w-5 h-5 flex-shrink-0 border flex items-center justify-center ${
                  o.done ? 'bg-accent border-accent text-accent-foreground' : 'border-border'
                }`}
                aria-label={o.done ? t('quests.objectiveDone') : undefined}
              >
                {o.done && <Check size={12} strokeWidth={2.5} />}
              </span>
              <span className="flex-1 min-w-0">
                <span className={`block text-sm ${o.done ? 'text-muted-foreground' : 'text-foreground'}`}>
                  {t(`quests.objective.${o.code}`, {
                    count: o.target,
                    event: o.event_title ?? t('quests.nextLan'),
                    defaultValue: o.code,
                  })}
                </span>
                {o.min_runs && o.min_runs.length > 0 && (
                  <span className="block text-xs text-muted-foreground mt-0.5">
                    {o.min_runs.map((r) => t('quests.minRun', { score: r.score, game: r.game })).join(' · ')}
                  </span>
                )}
                {o.target > 1 && (
                  <span className="mt-1.5 flex items-center gap-3">
                    <span
                      className="h-1 bg-muted flex-1"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={o.target}
                      aria-valuenow={o.progress}
                    >
                      <span className="block h-full bg-accent" style={{ width: `${(o.progress / o.target) * 100}%` }} />
                    </span>
                    <span className="font-mono-label text-[10px] text-muted-foreground tabular-nums">
                      {o.progress}/{o.target}
                    </span>
                  </span>
                )}
              </span>
              <ChevronRight size={14} className="text-muted-foreground flex-shrink-0" />
            </Link>
          </li>
        ))}
      </ul>

      {contract.done && shopLink && (
        <Link
          to="/collection"
          className="mt-4 inline-flex items-center gap-1.5 font-mono-label text-[11px] text-accent hover:underline"
        >
          {t('quests.toShop')} <ChevronRight size={12} />
        </Link>
      )}
    </section>
  )
}
