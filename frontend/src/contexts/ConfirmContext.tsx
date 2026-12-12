import { createContext, ReactNode, useCallback, useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import Modal from '../components/ui/Modal'

export interface ConfirmOptions {
  message: string
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  /** When set, the user must type this exact string to unlock confirmation. */
  requireText?: string
}

export interface SecretOptions {
  title?: string
  message: string
  secret: string
}

interface ConfirmContextType {
  confirm: (options: string | ConfirmOptions) => Promise<boolean>
  showSecret: (options: SecretOptions) => Promise<void>
}

const ConfirmContext = createContext<ConfirmContextType | null>(null)

type DialogState =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: 'secret'; options: SecretOptions; resolve: () => void }

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [state, setState] = useState<DialogState | null>(null)
  const [typed, setTyped] = useState('')
  const [copied, setCopied] = useState(false)
  const pendingRef = useRef<DialogState | null>(null)

  const settleCurrent = useCallback((accepted: boolean) => {
    const cur = pendingRef.current
    pendingRef.current = null
    setState(null)
    setTyped('')
    setCopied(false)
    if (!cur) return
    if (cur.kind === 'confirm') cur.resolve(accepted)
    else cur.resolve()
  }, [])

  const confirm = useCallback((raw: string | ConfirmOptions): Promise<boolean> => {
    const options: ConfirmOptions = typeof raw === 'string' ? { message: raw } : raw
    return new Promise<boolean>((resolve) => {
      if (pendingRef.current) {
        if (pendingRef.current.kind === 'confirm') pendingRef.current.resolve(false)
        else pendingRef.current.resolve()
      }
      const next: DialogState = { kind: 'confirm', options, resolve }
      pendingRef.current = next
      setTyped('')
      setState(next)
    })
  }, [])

  const showSecret = useCallback((options: SecretOptions): Promise<void> => {
    return new Promise<void>((resolve) => {
      if (pendingRef.current) {
        if (pendingRef.current.kind === 'confirm') pendingRef.current.resolve(false)
        else pendingRef.current.resolve()
      }
      const next: DialogState = { kind: 'secret', options, resolve }
      pendingRef.current = next
      setCopied(false)
      setState(next)
    })
  }, [])

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked: the user can still select the monospace box manually.
    }
  }

  const confirmDisabled =
    state?.kind === 'confirm' &&
    state.options.requireText !== undefined &&
    typed !== state.options.requireText

  return (
    <ConfirmContext.Provider value={{ confirm, showSecret }}>
      {children}

      {state?.kind === 'confirm' && (
        <Modal
          open
          onClose={() => settleCurrent(false)}
          title={state.options.title ?? t('common.confirm')}
          zIndexClassName="z-[90]"
          footer={
            <>
              <button
                type="button"
                onClick={() => settleCurrent(false)}
                className="font-mono-label text-xs px-4 py-2.5 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
              >
                {state.options.cancelLabel ?? t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={confirmDisabled}
                onClick={() => settleCurrent(true)}
                className={`font-mono-label text-xs px-4 py-2.5 border transition-colors disabled:opacity-40 ${
                  state.options.destructive
                    ? 'border-red-500 bg-red-600 text-white hover:bg-red-500'
                    : 'border-accent bg-accent text-accent-foreground hover:opacity-90'
                }`}
              >
                {state.options.confirmLabel ?? t('common.confirm')}
              </button>
            </>
          }
        >
          <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">
            {state.options.message}
          </p>
          {state.options.requireText !== undefined && (
            <div className="mt-4">
              <label htmlFor="lpm-confirm-typed" className="block font-mono-label text-[10px] text-muted-foreground mb-1.5">
                {t('common.typeToConfirm', { value: state.options.requireText })}
                <input
                  id="lpm-confirm-typed"
                  type="text"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !confirmDisabled) settleCurrent(true)
                  }}
                  placeholder={state.options.requireText}
                  className="mt-1.5 w-full bg-input border border-border px-3 py-2 text-base sm:text-sm font-sans normal-case tracking-normal text-foreground focus:border-accent outline-none"
                  autoComplete="off"
                />
              </label>
            </div>
          )}
        </Modal>
      )}

      {state?.kind === 'secret' && (
        <Modal
          open
          onClose={() => settleCurrent(true)}
          title={state.options.title ?? t('common.confirm')}
          zIndexClassName="z-[90]"
          footer={
            <button
              type="button"
              onClick={() => settleCurrent(true)}
              className="font-mono-label text-xs px-4 py-2.5 bg-accent text-accent-foreground hover:opacity-90 transition-opacity"
            >
              {t('common.close')}
            </button>
          }
        >
          <p className="text-sm text-foreground mb-4 leading-relaxed">{state.options.message}</p>
          <div className="flex items-center gap-2 border border-border bg-input px-3 py-2.5">
            <code className="font-mono text-sm text-accent flex-1 min-w-0 break-all select-all">
              {state.options.secret}
            </code>
            <button
              type="button"
              onClick={() => void copySecret(state.options.secret)}
              className="min-w-[36px] min-h-[36px] px-2.5 flex items-center gap-1.5 border border-border text-xs font-mono-label text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex-shrink-0"
            >
              {copied ? <><Check size={13} /> {t('common.copied')}</> : <><Copy size={13} /> {t('common.copy')}</>}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  )
}

/**
 * Brutalist replacement for `window.confirm` and `window.prompt`.
 * Outside `<ConfirmProvider>` (e.g. isolated unit tests), gracefully falls back
 * to the native browser dialog so existing test mocks keep working unchanged.
 */
export function useConfirm(): ConfirmContextType {
  const ctx = useContext(ConfirmContext)
  if (ctx) return ctx
  return {
    confirm: async (raw) => {
      const opts = typeof raw === 'string' ? { message: raw } : raw
      if (opts.requireText !== undefined) {
        const typed = window.prompt(opts.message)
        return typed === opts.requireText
      }
      return window.confirm(opts.message)
    },
    showSecret: async (opts) => {
      window.prompt(opts.message, opts.secret)
    },
  }
}
