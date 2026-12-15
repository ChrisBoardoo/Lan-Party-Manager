import type { ReactNode, MouseEvent as ReactMouseEvent, RefObject, TouchEvent as ReactTouchEvent } from 'react'
import { ArrowLeft, Bell, BellOff, ChevronDown, ChevronUp, Pin, Search, WifiOff, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SocketStatus } from '../../hooks/useAuthedSocket'
import { quoteText, type ChatOnlineMember, type SpellLang } from '../../lib/chatThreadUtils'
import type { PinnedMessage } from '../../types'

interface ChatHeaderBarProps {
  isMobilePage: boolean
  onBack?: () => void
  subtitle?: ReactNode
  onlineUsers?: ChatOnlineMember[]
  socketStatus?: SocketStatus
  typingText: string | null
  searchInputRef: RefObject<HTMLInputElement>
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
  searchQuery: string
  setSearchQuery: (q: string) => void
  normalizedSearch: string
  searchMatchIds: number[]
  searchMatchIdx: number
  stepSearchMatch: (delta: -1 | 1) => void
  spellLang: SpellLang
  toggleSpellLang: () => void
  notifyAll: boolean
  toggleNotify: () => void
  pinned: PinnedMessage | null
  isAdmin: boolean
  onJumpToMessage: (id: number) => void
  onUnpin: () => void
}

/** Chat search/header bar (compact native mobile bar or desktop toolbar) + pinned message banner. */
export default function ChatHeaderBar({
  isMobilePage,
  onBack,
  subtitle,
  onlineUsers,
  socketStatus,
  typingText,
  searchInputRef,
  searchOpen,
  setSearchOpen,
  searchQuery,
  setSearchQuery,
  normalizedSearch,
  searchMatchIds,
  searchMatchIdx,
  stepSearchMatch,
  spellLang,
  toggleSpellLang,
  notifyAll,
  toggleNotify,
  pinned,
  isAdmin,
  onJumpToMessage,
  onUnpin,
}: ChatHeaderBarProps) {
  const { t } = useTranslation()
  const onlineCount = onlineUsers?.length ?? 0

  return (
    <>
      {isMobilePage ? (
        <>
          <div className="border-b border-border px-1.5 py-1 flex items-center gap-1 flex-shrink-0 bg-background/95">
            <button
              type="button"
              onClick={onBack}
              aria-label={t('common.back')}
              title={t('common.back')}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-muted-foreground active:text-foreground flex-shrink-0"
            >
              <ArrowLeft size={20} strokeWidth={1.75} />
            </button>
            <div className="min-w-0 flex-1 pr-1">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-sm font-black tracking-tight text-foreground truncate leading-tight">
                  {t('cravingChat.blockTitle')}
                </h1>
                {onlineCount > 0 && (
                  <div
                    className="flex items-center -space-x-1.5 flex-shrink-0"
                    title={onlineUsers!.map((u) => u.username).join(', ')}
                    aria-hidden="true"
                  >
                    {onlineUsers!.slice(0, 3).map((u) => (
                      <span
                        key={u.id}
                        className="w-4 h-4 rounded-full border border-background bg-muted overflow-hidden inline-flex items-center justify-center"
                      >
                        {u.avatar_url ? (
                          <img src={u.avatar_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[7px] font-black text-muted-foreground">
                            {u.username[0]?.toUpperCase()}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="text-[10px] font-mono-label text-muted-foreground truncate leading-tight mt-0.5 flex items-center gap-1.5">
                {socketStatus === 'reconnecting' ? (
                  <span className="inline-flex items-center gap-1 text-accent">
                    <WifiOff size={10} strokeWidth={2} /> {t('cravingChat.reconnecting')}
                  </span>
                ) : typingText ? (
                  <span className="text-accent animate-pulse">{typingText}</span>
                ) : (
                  <>
                    {onlineCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-emerald-400 flex-shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" aria-hidden="true" />
                        {t('cravingChat.onlineCount', { count: onlineCount })}
                      </span>
                    )}
                    {onlineCount > 0 && subtitle && <span aria-hidden="true">·</span>}
                    {subtitle && <span className="truncate">{subtitle}</span>}
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (searchOpen) {
                  setSearchOpen(false)
                  setSearchQuery('')
                } else {
                  setSearchOpen(true)
                  requestAnimationFrame(() => searchInputRef.current?.focus())
                }
              }}
              aria-label={t('cravingChat.openSearch')}
              aria-expanded={searchOpen || !!searchQuery}
              title={t('cravingChat.openSearch')}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center flex-shrink-0 ${
                searchOpen || searchQuery ? 'text-accent' : 'text-muted-foreground active:text-foreground'
              }`}
            >
              <Search size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={toggleNotify}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center flex-shrink-0 ${
                notifyAll ? 'text-accent' : 'text-muted-foreground active:text-foreground'
              }`}
              title={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
              aria-label={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
              aria-pressed={notifyAll}
            >
              {notifyAll ? <Bell size={18} strokeWidth={1.75} /> : <BellOff size={18} strokeWidth={1.75} />}
            </button>
          </div>
          {(searchOpen || searchQuery) && (
            <div className="border-b border-border px-3 py-1.5 flex items-center gap-1.5 flex-shrink-0 bg-muted/40">
              <Search size={14} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMatchIds.length > 0) {
                    e.preventDefault()
                    stepSearchMatch(e.shiftKey ? 1 : -1)
                  }
                }}
                placeholder={t('cravingChat.searchPlaceholder')}
                aria-label={t('cravingChat.searchPlaceholder')}
                className="flex-1 min-w-0 bg-transparent text-base text-foreground placeholder:text-muted-foreground outline-none"
              />
              {normalizedSearch && (
                <>
                  <span className="font-mono-label text-muted-foreground text-[10px] tabular-nums flex-shrink-0">
                    {searchMatchIds.length > 0
                      ? `${searchMatchIdx + 1}/${searchMatchIds.length}`
                      : '0/0'}
                  </span>
                  <button
                    type="button"
                    onClick={() => stepSearchMatch(-1)}
                    disabled={searchMatchIds.length === 0}
                    className="min-w-[30px] min-h-[30px] flex items-center justify-center text-muted-foreground active:text-foreground disabled:opacity-30 flex-shrink-0"
                    title={t('cravingChat.searchPrev')}
                    aria-label={t('cravingChat.searchPrev')}
                  >
                    <ChevronUp size={15} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepSearchMatch(1)}
                    disabled={searchMatchIds.length === 0}
                    className="min-w-[30px] min-h-[30px] flex items-center justify-center text-muted-foreground active:text-foreground disabled:opacity-30 flex-shrink-0"
                    title={t('cravingChat.searchNext')}
                    aria-label={t('cravingChat.searchNext')}
                  >
                    <ChevronDown size={15} strokeWidth={2} />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => { setSearchQuery(''); setSearchOpen(false) }}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center text-muted-foreground active:text-foreground flex-shrink-0"
                title={t('cravingChat.searchClear')}
                aria-label={t('cravingChat.searchClear')}
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="border-b border-border px-3 py-1.5 flex items-center gap-2 flex-shrink-0">
          <Search size={12} strokeWidth={1.5} className="text-muted-foreground flex-shrink-0" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchMatchIds.length > 0) {
                e.preventDefault()
                stepSearchMatch(e.shiftKey ? 1 : -1)
              }
            }}
            placeholder={t('cravingChat.searchPlaceholder')}
            aria-label={t('cravingChat.searchPlaceholder')}
            className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />
          {socketStatus === 'reconnecting' && (
            <span className="inline-flex items-center gap-1 font-mono-label text-[10px] text-accent flex-shrink-0">
              <WifiOff size={11} strokeWidth={1.75} /> {t('cravingChat.reconnecting')}
            </span>
          )}
          <button
            type="button"
            onClick={toggleSpellLang}
            className="font-mono-label text-[10px] px-1.5 py-0.5 border border-border text-muted-foreground hover:text-foreground hover:border-foreground flex-shrink-0 transition-colors"
            title={t('cravingChat.spellLangTitle', { lang: spellLang.toUpperCase() })}
            aria-label={t('cravingChat.spellLangTitle', { lang: spellLang.toUpperCase() })}
          >
            {spellLang.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={toggleNotify}
            className={`flex-shrink-0 ${notifyAll ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
            title={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
            aria-label={notifyAll ? t('cravingChat.notifyAllOn') : t('cravingChat.notifyAllOff')}
            aria-pressed={notifyAll}
          >
            {notifyAll ? <Bell size={12} strokeWidth={1.5} /> : <BellOff size={12} strokeWidth={1.5} />}
          </button>
          {normalizedSearch && (
            <>
              <span className="font-mono-label text-muted-foreground text-[10px] tabular-nums flex-shrink-0">
                {searchMatchIds.length > 0
                  ? `${searchMatchIdx + 1}/${searchMatchIds.length}`
                  : '0/0'}
              </span>
              <button
                type="button"
                onClick={() => stepSearchMatch(-1)}
                disabled={searchMatchIds.length === 0}
                className="text-muted-foreground hover:text-foreground disabled:opacity-30 flex-shrink-0"
                title={t('cravingChat.searchPrev')}
                aria-label={t('cravingChat.searchPrev')}
              >
                <ChevronUp size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => stepSearchMatch(1)}
                disabled={searchMatchIds.length === 0}
                className="text-muted-foreground hover:text-foreground disabled:opacity-30 flex-shrink-0"
                title={t('cravingChat.searchNext')}
                aria-label={t('cravingChat.searchNext')}
              >
                <ChevronDown size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-muted-foreground hover:text-foreground flex-shrink-0"
                title={t('cravingChat.searchClear')}
                aria-label={t('cravingChat.searchClear')}
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </>
          )}
        </div>
      )}
      {pinned && (
        <div className="border-b border-border bg-accent/5 px-3 py-2 flex items-center gap-2 flex-shrink-0">
          <Pin size={12} strokeWidth={1.5} className="text-accent flex-shrink-0" />
          <button
            type="button"
            onClick={() => onJumpToMessage(pinned.id)}
            title={t('cravingChat.jumpToMessage')}
            className="min-w-0 flex-1 text-left hover:opacity-90 transition-opacity"
          >
            <p className="font-mono-label text-accent text-[10px]">{t('cravingChat.pinnedLabel')}</p>
            <p className="text-xs text-foreground truncate">
              <span className="font-bold">{pinned.username}</span>: {quoteText(pinned.content, pinned.has_image, t('cravingChat.photo'))}
            </p>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={onUnpin}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title={t('cravingChat.unpin')}
              aria-label={t('cravingChat.unpin')}
            >
              <X size={13} strokeWidth={1.5} />
            </button>
          )}
        </div>
      )}
    </>
  )
}

export type TouchHandlerProps = {
  onTouchStart: (e: ReactTouchEvent) => void
  onTouchMove: (e: ReactTouchEvent) => void
  onTouchEnd: (e: ReactTouchEvent) => void
  onTouchCancel: () => void
  onContextMenu: (e: ReactMouseEvent) => void
}
