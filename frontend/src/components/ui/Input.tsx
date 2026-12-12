import { InputHTMLAttributes, forwardRef, ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff } from 'lucide-react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  suffix?: ReactNode
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, suffix, className = '', id, type, ...props }, ref) => {
    const { t } = useTranslation()
    const autoId = useId()
    const inputId = id ?? autoId
    const errorId = `${inputId}-error`
    const [revealed, setRevealed] = useState(false)
    const canReveal = type === 'password' && !suffix
    const resolvedType = canReveal && revealed ? 'text' : type

    return (
      <div className="flex flex-col gap-1.5">
        {label && (
          <label htmlFor={inputId} className="font-mono-label text-muted-foreground">
            {label}
          </label>
        )}
        <div className="relative flex items-center">
          <input
            ref={ref}
            id={inputId}
            type={resolvedType}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={`w-full h-12 px-4 bg-input border border-border text-foreground text-base placeholder:text-muted-foreground focus:border-accent outline-none transition-colors duration-150 ${
              suffix || canReveal ? 'pr-12' : ''
            } ${className}`}
            {...props}
          />
          {suffix && (
            <div className="absolute right-4 text-muted-foreground">{suffix}</div>
          )}
          {canReveal && (
            <button
              type="button"
              onClick={() => setRevealed((v) => !v)}
              aria-label={revealed ? t('common.hidePassword') : t('common.showPassword')}
              aria-pressed={revealed}
              className="absolute right-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
            >
              {revealed ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
            </button>
          )}
        </div>
        {error && (
          <span id={errorId} role="alert" className="font-mono-label text-red-500">
            {error}
          </span>
        )}
      </div>
    )
  },
)

Input.displayName = 'Input'
export default Input
