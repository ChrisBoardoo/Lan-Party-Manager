import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HUB_GREETING_DICTIONARY, pickHubGreetingIndex } from '../../lib/hubGreetingDictionary'

const ROTATE_INTERVAL_MS = 7000

/**
 * Claude / Gemini-inspired "thinking" rotating greeting for the Hub header.
 * Lives on its own fixed-height row above the username/role/streak bar so that
 * varying phrase lengths NEVER shift the username or streak badge horizontally.
 */
export default function HubThinkingGreeting() {
  const { i18n } = useTranslation()
  const langKey = (i18n.resolvedLanguage ?? i18n.language)?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
  const [index, setIndex] = useState(() => pickHubGreetingIndex())
  const [cycleTick, setCycleTick] = useState(0)

  const cycle = useCallback(() => {
    setIndex((prev) => pickHubGreetingIndex(prev))
    setCycleTick((c) => c + 1)
  }, [])

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) return

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        cycle()
      }
    }, ROTATE_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [cycle])

  const entry = HUB_GREETING_DICTIONARY[index] ?? HUB_GREETING_DICTIONARY[0]
  const text = entry[langKey]

  return (
    <div className="min-h-[24px] flex items-center">
      <button
        type="button"
        onClick={cycle}
        className="inline-flex items-center gap-2 text-left group focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <span className="lpm-thinking-spark text-xs leading-none select-none flex-shrink-0" aria-hidden="true">
          ✦
        </span>
        <span
          key={`${index}-${cycleTick}-${langKey}`}
          className="lpm-thinking-text lpm-thinking-line text-sm sm:text-base font-medium tracking-tight"
        >
          {text}
        </span>
      </button>
    </div>
  )
}
