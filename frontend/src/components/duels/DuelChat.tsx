import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Send, X } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { duelsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { parseUtc } from '../../lib/formatDate'
import type { Duel, DuelMessage, User } from '../../types'
import Button from '../ui/Button'

// Mirrors duels.CHAT_MAX_LEN on the server, which checks it again.
export const MAX_LEN = 200
// The counter shows up this close to the limit.
const COUNT_FROM = 160

function timeLabel(iso: string, lang: string): string {
  const at = parseUtc(iso)
  const sameDay = at.toDateString() === new Date().toDateString()
  return sameDay
    ? at.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleString(lang, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** The players' chat under a game (backend duels.post_message): the two
 *  players write, the crew watching reads. New lines come with the board's
 *  poll, so nothing here polls on its own. */
export default function DuelChat({ duel, me, onChange }: {
  duel: Duel
  me: User | null
  onChange: (next: Duel) => void
}) {
  const { t, i18n } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLOListElement>(null)
  // Follow new lines unless the reader scrolled up to read older ones.
  const stickRef = useRef(true)
  const messages = duel.messages ?? []
  const isPlayer = me !== null && (me.id === duel.white?.id || me.id === duel.black?.id)
  const isAdmin = me?.role === 'admin'

  useLayoutEffect(() => {
    const list = listRef.current
    if (list && stickRef.current) list.scrollTop = list.scrollHeight
  }, [messages.length])

  // A game whose chat closes empties the box: nothing half-typed stays in it.
  useEffect(() => {
    if (!duel.can_chat) setDraft('')
  }, [duel.can_chat])

  if (messages.length === 0 && !duel.can_chat) return null

  const author = (m: DuelMessage) => (m.user_id === duel.white?.id ? duel.white : duel.black)

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const content = draft.trim()
    if (!content || sending) return
    setSending(true)
    try {
      stickRef.current = true
      onChange(await duelsApi.say(duel.id, content))
      setDraft('')
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    } finally {
      setSending(false)
    }
  }

  const remove = async (m: DuelMessage) => {
    if (m.user_id !== me?.id && !(await confirm({ message: t('duels.chat.deleteConfirm'), destructive: true }))) return
    try {
      onChange(await duelsApi.unsay(duel.id, m.id))
    } catch (err) {
      push(apiErrorMessage(err, t), 'error')
    }
  }

  return (
    <section aria-labelledby="duel-chat-title">
      <h2 id="duel-chat-title" className="font-mono-label text-muted-foreground mb-2">{t('duels.chat.title')}</h2>
      <div className="border border-border">
        {messages.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">{t('duels.chat.empty')}</p>
        ) : (
          <ol
            ref={listRef}
            aria-live="polite"
            onScroll={(e) => {
              const el = e.currentTarget
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
            }}
            className="max-h-64 overflow-y-auto divide-y divide-border"
          >
            {messages.map((m) => {
              const who = author(m)
              const mine = m.user_id === me?.id
              const side = m.user_id === duel.white?.id ? 'white' : 'black'
              return (
                <li key={m.id} className="group flex items-start gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className={`text-xs font-bold ${mine ? 'text-accent' : 'text-foreground'}`}>
                        {who?.username ?? '?'}
                      </span>
                      <span className="font-mono-label text-[10px] text-muted-foreground">
                        {t(`duels.${side}`)} · <time dateTime={m.created_at}>{timeLabel(m.created_at, i18n.language)}</time>
                      </span>
                    </p>
                    <p className="text-sm text-foreground break-words">{m.content}</p>
                  </div>
                  {(mine || isAdmin) && (
                    <button
                      type="button"
                      onClick={() => remove(m)}
                      title={t('duels.chat.delete')}
                      aria-label={t('duels.chat.delete')}
                      className="flex-shrink-0 p-1 text-muted-foreground hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                    >
                      <X size={14} />
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        )}

        {duel.can_chat ? (
          <form onSubmit={send} className="flex items-stretch gap-2 border-t border-border p-2">
            <input
              aria-label={t('duels.chat.placeholder')}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={MAX_LEN}
              autoComplete="off"
              placeholder={t('duels.chat.placeholder')}
              className="min-w-0 flex-1 h-10 px-3 bg-input border border-border text-foreground text-base placeholder:text-muted-foreground focus:border-accent outline-none"
            />
            {draft.length >= COUNT_FROM && (
              <span className="self-center font-mono-label text-[10px] text-muted-foreground tabular-nums">
                {MAX_LEN - draft.length}
              </span>
            )}
            <Button type="submit" size="sm" disabled={sending || !draft.trim()} aria-label={t('duels.chat.send')}>
              <Send size={14} />
              <span className="hidden sm:inline">{t('duels.chat.send')}</span>
            </Button>
          </form>
        ) : (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {isPlayer ? t('duels.chat.closed') : t('duels.chat.playersOnly')}
          </p>
        )}
      </div>
    </section>
  )
}
