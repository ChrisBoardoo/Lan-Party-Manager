import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_TICKER_DICTIONARY, pickTickerLine } from '../../lib/chatDictionary'

const MATRIX_GLYPHS = '01#@$%&*<>[]/_=+アイウエオカキクケコ'
const DECODE_DURATION_MS = 520
const ROTATE_INTERVAL_MS = 7500

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * Animated Matrix / terminal prompt bar sitting right above the chat composer.
 * Decodes each bilingual crew line left-to-right from Matrix glyphs into crisp
 * text, auto-cycles every ~7.5 s, and advances immediately on click/tap.
 */
export default function ChatMatrixTicker() {
  const { i18n, t } = useTranslation()
  const langKey = (i18n.resolvedLanguage ?? i18n.language)?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
  const [lineIndex, setLineIndex] = useState(() => pickTickerLine(langKey).index)
  const target = CHAT_TICKER_DICTIONARY[lineIndex][langKey]
  const [rendered, setRendered] = useState(target)
  const rafRef = useRef<number | null>(null)

  const cycle = useCallback(() => {
    setLineIndex((prev) => pickTickerLine(langKey, prev).index)
  }, [langKey])

  // Auto-rotate on an interval while the tab is visible.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') cycle()
    }, ROTATE_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [cycle])

  // Matrix left-to-right character decode whenever `target` changes.
  useEffect(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    if (prefersReducedMotion()) {
      setRendered(target)
      return
    }
    const chars = Array.from(target)
    const start = performance.now()
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / DECODE_DURATION_MS)
      const locked = Math.floor(progress * chars.length)
      let out = ''
      for (let i = 0; i < chars.length; i++) {
        if (i < locked || chars[i] === ' ') {
          out += chars[i]
        } else {
          out += MATRIX_GLYPHS[(Math.floor(now / 36) + i * 7) % MATRIX_GLYPHS.length]
        }
      }
      setRendered(out)
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step)
      } else {
        setRendered(target)
        rafRef.current = null
      }
    }
    rafRef.current = requestAnimationFrame(step)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [target])

  return (
    <button
      type="button"
      onClick={cycle}
      title={t('cravingChat.tickerNext')}
      aria-label={t('cravingChat.tickerNext')}
      className="w-full border-t border-border bg-background/90 px-3 py-1.5 flex items-center gap-2 text-left flex-shrink-0 hover:bg-muted/40 transition-colors overflow-hidden"
    >
      <span className="font-mono text-[11px] font-bold text-accent flex-shrink-0" aria-hidden>&gt;</span>
      <span className="font-mono text-[11px] text-muted-foreground truncate flex-1 min-w-0">
        {rendered}
        <span className="inline-block w-1.5 h-3 bg-accent/80 align-[-2px] ml-1 motion-safe:animate-pulse" aria-hidden />
      </span>
    </button>
  )
}
