import type { ChangeEvent, Dispatch, KeyboardEvent, RefObject, SetStateAction } from 'react'
import { Clock, ImagePlus, Plus, Send, Smile, Vote, X, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  CHAT_IMAGE_TYPES,
  POLL_DURATION_PRESETS,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_OPTION_MAX_LEN,
  quoteText,
  type SpellLang,
} from '../../lib/chatThreadUtils'
import type { ChatMember, ChatMessage, GameServer } from '../../types'
import ChatEmojiPicker from './ChatEmojiPicker'
import ChatMatrixTicker from './ChatMatrixTicker'
import ChatQuickActions from './ChatQuickActions'

interface ChatComposerProps {
  isMobilePage: boolean
  typingText: string | null
  replyingTo: ChatMessage | null
  editingId: number | null
  onCancelComposerMode: () => void
  compressingImage: boolean
  image: { file: File; url: string } | null
  onClearImage: () => void
  sending: boolean
  pollOptions: string[] | null
  setPollOptions: Dispatch<SetStateAction<string[] | null>>
  pollDurationMinutes: number | null
  setPollDurationMinutes: Dispatch<SetStateAction<number | null>>
  showMatrixTicker: boolean
  canWrite: boolean
  fileRef: RefObject<HTMLInputElement>
  onPickImage: (file: File | undefined) => void
  composerSheetOpen: boolean
  setComposerSheetOpen: Dispatch<SetStateAction<boolean>>
  onTogglePoll: () => void
  quickActionsOpen: boolean
  setQuickActionsOpen: Dispatch<SetStateAction<boolean>>
  resolvedEventId: number | null
  duelsEnabled: boolean
  serversEnabled: boolean
  warmupsEnabled?: boolean
  onExpressPoll: () => void
  onStartWarmup?: () => void
  onChessChallenge: () => void
  onShareServer: (server: GameServer) => void
  emojiPickerOpen: boolean
  setEmojiPickerOpen: Dispatch<SetStateAction<boolean>>
  mentionQuery: string | null
  mentionMatches: ChatMember[]
  mentionIndex: number
  onInsertMention: (attendee: ChatMember) => void
  emoteQuery: string | null
  emoteMatches: { code: string; emoji: string }[]
  emoteIndex: number
  onInsertEmote: (emote: { code: string; emoji: string }) => void
  onInsertEmoji: (emoji: string) => void
  composerRef: RefObject<HTMLTextAreaElement>
  draft: string
  onDraftChange: (e: ChangeEvent<HTMLTextAreaElement>) => void
  onComposerKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  spellLang: SpellLang
  hideInlineEmoji: boolean
  filledOptionsCount: number
  onSend: () => void
}

/** Chat composer area: typing banner, reply/edit preview, image/poll builder, matrix ticker, and message input. */
export default function ChatComposer({
  isMobilePage,
  typingText,
  replyingTo,
  editingId,
  onCancelComposerMode,
  compressingImage,
  image,
  onClearImage,
  sending,
  pollOptions,
  setPollOptions,
  pollDurationMinutes,
  setPollDurationMinutes,
  showMatrixTicker,
  canWrite,
  fileRef,
  onPickImage,
  composerSheetOpen,
  setComposerSheetOpen,
  onTogglePoll,
  quickActionsOpen,
  setQuickActionsOpen,
  resolvedEventId,
  duelsEnabled,
  serversEnabled,
  warmupsEnabled = false,
  onExpressPoll,
  onStartWarmup,
  onChessChallenge,
  onShareServer,
  emojiPickerOpen,
  setEmojiPickerOpen,
  mentionQuery,
  mentionMatches,
  mentionIndex,
  onInsertMention,
  emoteQuery,
  emoteMatches,
  emoteIndex,
  onInsertEmote,
  onInsertEmoji,
  composerRef,
  draft,
  onDraftChange,
  onComposerKeyDown,
  spellLang,
  hideInlineEmoji,
  filledOptionsCount,
  onSend,
}: ChatComposerProps) {
  const { t } = useTranslation()

  return (
    <>
      {typingText && !isMobilePage && (
        <div className="px-3 pt-1.5 flex-shrink-0">
          <p className="font-mono-label text-muted-foreground text-[10px] animate-pulse">
            {typingText}
          </p>
        </div>
      )}

      {(replyingTo || editingId != null) && (
        <div className="border-t border-border px-3 py-2 flex items-center justify-between gap-2 bg-muted/50 flex-shrink-0">
          <div className="min-w-0 text-xs text-muted-foreground">
            {editingId != null ? (
              <span className="font-mono-label">{t('cravingChat.editingLabel')}</span>
            ) : (
              <>
                <span className="font-mono-label">{t('cravingChat.replyingLabel')}</span>{' '}
                <span className="truncate">
                  {replyingTo?.username}: {replyingTo && quoteText(replyingTo.content, !!replyingTo.image_url, t('cravingChat.photo'))}
                </span>
              </>
            )}
          </div>
          <button type="button" onClick={onCancelComposerMode} className="text-muted-foreground hover:text-foreground flex-shrink-0">
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {compressingImage && (
        <div className="border-t border-border px-3 py-2 bg-muted/50 flex-shrink-0">
          <p className="font-mono-label text-[10px] text-accent animate-pulse">
            {t('cravingChat.compressingImage')}
          </p>
        </div>
      )}

      {image && (
        <div className="border-t border-border px-3 py-2 flex items-center gap-3 bg-muted/50 flex-shrink-0">
          <img src={image.url} alt="" className="h-14 w-14 object-cover border border-border flex-shrink-0" />
          <p className="flex-1 min-w-0 text-xs text-muted-foreground truncate">
            {sending ? t('cravingChat.sending') : image.file.name}
          </p>
          <button
            type="button"
            onClick={onClearImage}
            disabled={sending}
            className="text-muted-foreground hover:text-foreground flex-shrink-0"
            title={t('cravingChat.removeImage')}
            aria-label={t('cravingChat.removeImage')}
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {pollOptions && !isMobilePage && (
        <div className="border-t border-border px-3 py-2 space-y-1.5 bg-muted/50 flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono-label text-[10px] text-muted-foreground">{t('cravingChat.pollLabel')}</p>
            <button
              type="button"
              onClick={() => setPollOptions(null)}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title={t('cravingChat.pollCancel')}
              aria-label={t('cravingChat.pollCancel')}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
          {pollOptions.map((option, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={option}
                onChange={(e) => setPollOptions((prev) => prev && prev.map((o, j) => (j === i ? e.target.value : o)))}
                placeholder={t('cravingChat.pollOption', { n: i + 1 })}
                aria-label={t('cravingChat.pollOption', { n: i + 1 })}
                maxLength={POLL_OPTION_MAX_LEN}
                className="flex-1 min-w-0 bg-muted border border-border px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:border-accent outline-none"
              />
              {pollOptions.length > POLL_MIN_OPTIONS && (
                <button
                  type="button"
                  onClick={() => setPollOptions((prev) => prev && prev.filter((_, j) => j !== i))}
                  className="text-muted-foreground hover:text-foreground flex-shrink-0"
                  title={t('cravingChat.pollRemoveOption')}
                  aria-label={t('cravingChat.pollRemoveOption')}
                >
                  <X size={12} strokeWidth={1.5} />
                </button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {pollOptions.length < POLL_MAX_OPTIONS ? (
              <button
                type="button"
                onClick={() => setPollOptions((prev) => prev && [...prev, ''])}
                className="font-mono-label text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                <Plus size={11} strokeWidth={1.5} /> {t('cravingChat.pollAddOption')}
              </button>
            ) : <span />}
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label={t('cravingChat.pollDuration')}>
              <Clock size={11} strokeWidth={1.5} className="text-muted-foreground mr-0.5" aria-hidden />
              {POLL_DURATION_PRESETS.map((preset) => {
                const active = pollDurationMinutes === preset.value
                return (
                  <button
                    key={preset.labelKey}
                    type="button"
                    onClick={() => setPollDurationMinutes(preset.value)}
                    aria-pressed={active}
                    className={`font-mono-label text-[10px] px-1.5 py-0.5 border transition-colors ${
                      active
                        ? 'border-accent text-accent bg-accent/10'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t(preset.labelKey)}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {showMatrixTicker && <ChatMatrixTicker />}

      <div className="border-t border-border p-2 sm:p-3 flex items-end gap-1.5 sm:gap-2 flex-shrink-0">
        {editingId == null && canWrite && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept={CHAT_IMAGE_TYPES.join(',')}
              className="hidden"
              aria-label={t('cravingChat.addImage')}
              onChange={(e) => { onPickImage(e.target.files?.[0]); e.target.value = '' }}
            />
            {isMobilePage ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setEmojiPickerOpen(false)
                  setComposerSheetOpen((v) => !v)
                }}
                disabled={sending || compressingImage}
                className={`min-w-[40px] min-h-[40px] flex items-center justify-center border flex-shrink-0 transition-all ${
                  composerSheetOpen || image || pollOptions
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border bg-muted/60 text-muted-foreground active:text-foreground'
                }`}
                title={t('cravingChat.composerActions')}
                aria-label={t('cravingChat.composerActions')}
                aria-expanded={composerSheetOpen}
              >
                <Plus
                  size={20}
                  strokeWidth={2}
                  className={`transition-transform duration-150 ${composerSheetOpen ? 'rotate-45' : ''}`}
                />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={sending || compressingImage}
                  className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 flex-shrink-0 ${image ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
                  title={t('cravingChat.addImage')}
                  aria-label={t('cravingChat.addImage')}
                >
                  <ImagePlus size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
                </button>
                <button
                  type="button"
                  onClick={onTogglePoll}
                  disabled={sending}
                  className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 flex-shrink-0 ${pollOptions ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
                  title={t('cravingChat.addPoll')}
                  aria-label={t('cravingChat.addPoll')}
                  aria-pressed={!!pollOptions}
                >
                  <Vote size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
                </button>
                <div className="relative flex-shrink-0">
                  {quickActionsOpen && (
                    <ChatQuickActions
                      eventId={resolvedEventId}
                      duelsEnabled={duelsEnabled}
                      serversEnabled={serversEnabled}
                      warmupsEnabled={warmupsEnabled}
                      onExpressPoll={onExpressPoll}
                      onStartWarmup={onStartWarmup}
                      onChessChallenge={onChessChallenge}
                      onShareServer={onShareServer}
                      onClose={() => setQuickActionsOpen(false)}
                    />
                  )}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setEmojiPickerOpen(false)
                      setQuickActionsOpen((v) => !v)
                    }}
                    disabled={sending}
                    className={`min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1.5 ${quickActionsOpen ? 'text-accent' : 'text-muted-foreground hover:text-foreground'}`}
                    title={t('cravingChat.quickActions')}
                    aria-label={t('cravingChat.quickActions')}
                    aria-expanded={quickActionsOpen}
                  >
                    <Zap size={18} strokeWidth={1.5} className="sm:w-4 sm:h-4" />
                  </button>
                </div>
              </>
            )}
          </>
        )}
        <div className="flex-1 min-w-0 relative">
          {mentionQuery !== null && mentionMatches.length > 0 && (
            <div className="absolute bottom-full left-0 mb-1 w-full max-w-xs bg-card border border-border shadow-md z-20 text-xs text-foreground">
              {mentionMatches.map((a, i) => (
                <button
                  key={a.user_id}
                  type="button"
                  // Fires before the input's blur, so clicking a suggestion
                  // doesn't collapse the selection/close the dropdown first.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertMention(a)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${i === mentionIndex ? 'bg-muted' : 'hover:bg-muted'}`}
                >
                  <div className="w-5 h-5 rounded-full bg-muted border border-border overflow-hidden flex-shrink-0">
                    {a.avatar_url ? (
                      <img src={a.avatar_url} alt={a.username} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <span className="text-[8px] font-black text-muted-foreground">
                          {a.username[0].toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                  <span className="font-bold">{a.username}</span>
                </button>
              ))}
            </div>
          )}
          {emoteQuery !== null && emoteMatches.length > 0 && (
            <div className="absolute bottom-full left-0 mb-1 w-full max-w-xs bg-card border border-border shadow-md z-20 text-xs text-foreground">
              {emoteMatches.map((em, i) => (
                <button
                  key={em.code}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertEmote(em)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${i === emoteIndex ? 'bg-muted' : 'hover:bg-muted'}`}
                >
                  <span className="text-base">{em.emoji}</span>
                  <span className="font-mono-label">:{em.code}:</span>
                </button>
              ))}
            </div>
          )}
          {emojiPickerOpen && (
            <ChatEmojiPicker onPick={onInsertEmoji} onClose={() => setEmojiPickerOpen(false)} />
          )}
          <textarea
            ref={composerRef}
            rows={1}
            value={draft}
            onChange={onDraftChange}
            onKeyDown={onComposerKeyDown}
            aria-label={t('cravingChat.placeholder')}
            spellCheck
            lang={spellLang}
            autoCorrect="on"
            autoCapitalize="sentences"
            onPaste={(e) => {
              // Lot 3: a picture pasted in the box goes with the message.
              const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'))
              if (file && editingId == null) {
                e.preventDefault()
                onPickImage(file)
              }
            }}
            placeholder={
              !canWrite
                ? t('cravingChat.noLanYet')
                : image
                  ? t('cravingChat.captionPlaceholder')
                  : pollOptions
                    ? t('cravingChat.pollQuestionPlaceholder')
                    : t('cravingChat.placeholderShort')
            }
            disabled={!canWrite}
            maxLength={2000}
            className={`block w-full bg-muted border border-border pl-3 ${hideInlineEmoji ? 'pr-3' : 'pr-10'} py-2 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-accent outline-none resize-none leading-snug max-h-32 ${
              draft ? 'overflow-y-auto' : 'whitespace-nowrap overflow-hidden'
            }`}
          />
          {canWrite && !hideInlineEmoji && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuickActionsOpen(false)
                setEmojiPickerOpen((v) => !v)
              }}
              aria-label={t('cravingChat.emojiPicker')}
              aria-expanded={emojiPickerOpen}
              title={t('cravingChat.emojiPicker')}
              className={`absolute right-1 bottom-1 w-8 h-8 flex items-center justify-center transition-colors ${
                emojiPickerOpen ? 'text-accent' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Smile size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSend}
          disabled={
            sending || compressingImage || !canWrite
            || (pollOptions ? !draft.trim() || filledOptionsCount < POLL_MIN_OPTIONS : !draft.trim() && !image)
          }
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2.5 sm:p-2 bg-accent text-accent-foreground disabled:opacity-40 transition-opacity flex-shrink-0"
          title={t('cravingChat.sendButton')}
          aria-label={t('cravingChat.sendButton')}
        >
          <Send size={16} strokeWidth={1.5} className="sm:w-3.5 sm:h-3.5" />
        </button>
      </div>
    </>
  )
}
