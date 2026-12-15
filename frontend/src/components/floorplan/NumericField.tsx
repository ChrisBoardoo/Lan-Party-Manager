import { useEffect, useState } from 'react'

interface Props {
  value: number
  min: number
  max: number
  step?: number
  integer?: boolean
  onCommit: (next: number) => void
  className?: string
  'aria-label'?: string
  placeholder?: string
}

/**
 * Ergonomic decimal/integer input that lets users freely erase the whole field
 * (e.g. clear "2.8" and type "1.4" or "1,4") without premature per-keystroke
 * clamping snapping back to `min`. Commits the clamped number on blur or Enter.
 */
export default function NumericField({
  value,
  min,
  max,
  step = 0.1,
  integer = false,
  onCommit,
  className = '',
  'aria-label': ariaLabel,
  placeholder,
}: Props) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) {
      setText(String(value))
    }
  }, [value, focused])

  const commit = (raw: string) => {
    const normalized = raw.trim().replace(',', '.')
    const parsed = integer ? parseInt(normalized, 10) : parseFloat(normalized)
    if (Number.isNaN(parsed)) {
      setText(String(value))
      return
    }
    const clamped = Math.max(min, Math.min(max, parsed))
    const rounded = integer ? Math.round(clamped) : Math.round(clamped * 100) / 100
    setText(String(rounded))
    if (rounded !== value) onCommit(rounded)
  }

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={(e) => {
        setFocused(true)
        e.currentTarget.select()
      }}
      onChange={(e) => {
        const next = e.target.value
        // Allow empty, digits, optional single decimal separator (dot or comma)
        const pattern = integer ? /^\d*$/ : /^\d*[.,]?\d*$/
        if (pattern.test(next)) {
          setText(next)
        }
      }}
      onBlur={() => {
        setFocused(false)
        commit(text)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit(text)
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          setText(String(value))
          e.currentTarget.blur()
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const dir = e.key === 'ArrowUp' ? 1 : -1
          const base = Number.isNaN(parseFloat(text.replace(',', '.'))) ? value : parseFloat(text.replace(',', '.'))
          const next = Math.max(min, Math.min(max, Math.round((base + dir * step) * 100) / 100))
          setText(String(next))
          onCommit(next)
        }
      }}
      className={className}
    />
  )
}
