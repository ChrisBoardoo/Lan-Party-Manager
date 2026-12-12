import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Layers, Lock, Pencil, Plus, Trash2, Wand2, X } from 'lucide-react'
import { cardsApi } from '../../lib/api'
import { apiErrorMessage } from '../../lib/apiError'
import { formatDate, parseUtc } from '../../lib/formatDate'
import { useLoad } from '../../hooks/useLoad'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import type { CardItem, LanEvent, SouvenirDeck, SouvenirEditorCard, SouvenirSuggestions } from '../../types'
import Button from '../ui/Button'
import LoadError from '../ui/LoadError'
import SouvenirCard from './SouvenirCard'
import SouvenirStudio from './SouvenirStudio'

// The LAN's Souvenir deck, for admins (md/2.features/cards/cards_souvenirs.md
// §6): on the event page, where it stands; in the workshop, full screen, its
// making — the LAN's photos (most reacted first) and revealed trophies on one
// side, the deck on the other, each card opening in the studio (the "mini
// Canva"). Then "Lock": final, numbered 1 to N, a Souvenirs booster for every
// attendee. Once locked, the list never changes: an admin can still restyle a
// card, or withdraw it (on a member's request, which shows here).

/** A server timestamp (naive UTC) as a day. */
const day = (iso: string) => formatDate(parseUtc(iso).toISOString())

/** A deck card as the album shows it — what members will see. */
export function asCardItem(card: SouvenirEditorCard): CardItem {
  return {
    id: card.face_id,
    face_id: card.face_id,
    rarity: 'common',
    kind: 'pulled',
    slot: 0,
    source_type: 'souvenir',
    obtained_at: null,
    face: card,
  }
}

export default function SouvenirDeckSection({ event }: { event: LanEvent }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { data: deck, loading, error, retry, setData } = useLoad(() => cardsApi.deck(event.id), [event.id])
  const [workshop, setWorkshop] = useState(false)
  const [busy, setBusy] = useState(false)

  const create = async () => {
    setBusy(true)
    try {
      setData(await cardsApi.createDeck(event.id))
      setWorkshop(true)
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  const count = deck?.cards.length ?? 0
  return (
    <div className="border border-border bg-card p-6 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="font-mono-label text-accent flex items-center gap-1.5">
          <Layers size={12} strokeWidth={1.5} /> {t('souvenirDeck.blockTitle')}
        </p>
        {deck && (
          <Button size="sm" variant="outline" onClick={() => setWorkshop(true)}>
            <Wand2 size={12} /> {t('souvenirDeck.openWorkshop')}
          </Button>
        )}
      </div>
      {loading ? (
        <div className="h-16 bg-muted animate-pulse" />
      ) : error ? (
        <LoadError message={error} onRetry={retry} />
      ) : !deck ? (
        <>
          <p className="text-sm text-muted-foreground mb-4 max-w-2xl">{t('souvenirDeck.intro')}</p>
          <Button size="sm" onClick={create} disabled={busy}>
            <Plus size={12} /> {t('souvenirDeck.create')}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-foreground">
            {deck.status === 'draft'
              ? t('souvenirDeck.draftStatus', { count, min: deck.min_cards, max: deck.max_cards })
              : t('souvenirDeck.lockedStatus', { count, date: deck.locked_at ? day(deck.locked_at) : '' })}
          </p>
          {deck.requests.length > 0 && (
            <p className="font-mono-label text-[10px] text-accent mt-2">{t('souvenirDeck.requestsPending', { count: deck.requests.length })}</p>
          )}
          {count > 0 && (
            <div className="grid grid-cols-4 sm:grid-cols-6 xl:grid-cols-8 gap-2 mt-4">
              {deck.cards.slice(0, 8).map((c, i) => (
                <button
                  key={c.face_id}
                  type="button"
                  onClick={() => setWorkshop(true)}
                  className={`text-left ${i >= 6 ? 'hidden xl:block' : i >= 4 ? 'hidden sm:block' : ''}`}
                  aria-label={t('souvenirDeck.openWorkshop')}
                >
                  <SouvenirCard card={asCardItem(c)} imageUrl={c.image_url ?? c.thumbnail_url ?? c.preview_url} interactive={false} />
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {workshop && deck && <Workshop deck={deck} onChange={setData} onClose={() => setWorkshop(false)} />}
    </div>
  )
}

function Workshop({ deck, onChange, onClose }: { deck: SouvenirDeck; onChange: (deck: SouvenirDeck) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const draft = deck.status === 'draft'
  const sources = useLoad<SouvenirSuggestions | null>(
    () => (draft ? cardsApi.deckSuggestions(deck.event_id) : Promise.resolve(null)),
    [deck.event_id, draft],
  )
  const [studio, setStudio] = useState<number | null>(null)
  const [confirmLock, setConfirmLock] = useState(false)
  const [showSources, setShowSources] = useState(true)
  const [busy, setBusy] = useState(false)
  const count = deck.cards.length
  const inDeck = useMemo(() => new Set(deck.cards.map((c) => c.media_id).filter((id) => id != null)), [deck.cards])
  const trophiesIn = useMemo(() => new Set(deck.cards.map((c) => c.event_trophy_id).filter((id) => id != null)), [deck.cards])
  const studioCard = deck.cards.find((c) => c.face_id === studio) ?? null

  // The page stays still; Escape leaves (the studio, when open, takes it first).
  useBodyScrollLock()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && studio == null && !confirmLock) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [studio, confirmLock, onClose])

  const run = async (write: () => Promise<SouvenirDeck | unknown>, done?: string) => {
    setBusy(true)
    try {
      const result = await write()
      // Every deck write answers with the deck; dismissing a request doesn't.
      const next = result && typeof result === 'object' && 'cards' in result ? (result as SouvenirDeck) : await cardsApi.deck(deck.event_id)
      if (next) onChange(next)
      if (done) push(done)
      return true
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
      return false
    } finally {
      setBusy(false)
    }
  }

  const photos = sources.data?.photos ?? []
  const available = photos.filter((p) => !inDeck.has(p.media_id))
  const room = deck.max_cards - count
  // Up to the minimum first, then by eight.
  const bulk = Math.max(0, Math.min(available.length, room, count < deck.min_cards ? deck.min_cards - count : 8))
  const ready = count >= deck.min_cards

  const lock = async () => {
    if (await run(() => cardsApi.lockDeck(deck.event_id), t('souvenirDeck.lockedToast'))) setConfirmLock(false)
  }

  return (
    <div className="fixed inset-0 z-50 bg-background overflow-y-auto" role="dialog" aria-modal="true" aria-label={t('souvenirDeck.workshop')}>
      <header className="sticky top-0 z-10 bg-background/95 backdrop-blur border-b border-border">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono-label text-[10px] text-accent">{t('souvenirDeck.workshop')}</p>
            <p className="font-bold text-foreground truncate">{deck.event_title}</p>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className={`font-mono-label text-[10px] ${ready ? 'text-green-400' : 'text-muted-foreground'}`}>
                {draft ? t('souvenirDeck.counter', { count, min: deck.min_cards, max: deck.max_cards }) : t('souvenirDeck.lockedBadge', { count })}
              </p>
              {draft && (
                <div className="mt-1 h-1 w-32 bg-border">
                  <div className={`h-full ${ready ? 'bg-green-500' : 'bg-accent'}`} style={{ width: `${Math.min(100, (count / deck.min_cards) * 100)}%` }} />
                </div>
              )}
            </div>
            {draft && (
              <Button size="sm" onClick={() => setConfirmLock(true)} disabled={!ready || busy} title={ready ? undefined : t('souvenirDeck.notReady', { count: deck.min_cards - count })}>
                <Lock size={12} /> {t('souvenirDeck.lock')}
              </Button>
            )}
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground p-1.5" aria-label={t('common.close')}>
              <X size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className={`max-w-[1600px] mx-auto px-4 sm:px-6 py-6 grid gap-8 ${draft ? 'lg:grid-cols-[minmax(320px,420px)_1fr]' : ''}`}>
        {draft && (
          <aside className="space-y-8 lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto lg:pr-2">
            <button
              type="button"
              onClick={() => setShowSources((s) => !s)}
              aria-expanded={showSources}
              className="lg:hidden w-full flex items-center justify-between font-mono-label text-accent"
            >
              {t('souvenirDeck.sources')} <ChevronDown size={14} className={`transition-transform ${showSources ? 'rotate-180' : ''}`} />
            </button>
            <div className={`space-y-8 ${showSources ? '' : 'hidden lg:block'}`}>
              {sources.loading ? (
                <div className="h-40 bg-muted animate-pulse" />
              ) : sources.error ? (
                <LoadError message={sources.error} onRetry={sources.retry} />
              ) : (
                <>
                  <section>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <p className="font-mono-label text-accent">{t('souvenirDeck.photos', { count: photos.length })}</p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={bulk === 0 || busy}
                        onClick={() => run(() => cardsApi.addPhotos(deck.event_id, available.slice(0, bulk).map((p) => p.media_id)))}
                      >
                        <Plus size={12} /> {t('souvenirDeck.addTop', { count: bulk })}
                      </Button>
                    </div>
                    {photos.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t('souvenirDeck.noPhotos')}</p>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-3 gap-2">
                        {photos.map((p) => {
                          const taken = inDeck.has(p.media_id)
                          return (
                            <button
                              key={p.media_id}
                              type="button"
                              disabled={taken || busy || room <= 0}
                              onClick={() => run(() => cardsApi.addSouvenir(deck.event_id, { media_id: p.media_id }))}
                              className="relative aspect-square overflow-hidden border border-border bg-muted group disabled:cursor-default"
                              aria-label={taken ? t('souvenirDeck.inDeck') : t('souvenirDeck.addPhoto')}
                              title={p.caption ?? undefined}
                            >
                              <img src={p.thumbnail_url ?? p.url} alt="" loading="lazy" decoding="async" className={`w-full h-full object-cover transition-transform duration-300 ${taken ? 'opacity-35' : 'group-hover:scale-105'}`} />
                              {p.reactions > 0 && (
                                <span className="absolute left-1 bottom-1 font-mono-label text-[9px] px-1 bg-background/80 text-foreground">♥ {p.reactions}</span>
                              )}
                              <span className={`absolute right-1 top-1 w-6 h-6 grid place-items-center ${taken ? 'bg-green-600 text-white' : 'bg-background/80 text-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`}>
                                {taken ? <Check size={12} /> : <Plus size={12} />}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </section>

                  <section>
                    <p className="font-mono-label text-accent mb-3">{t('souvenirDeck.trophies')}</p>
                    {(sources.data?.trophies.length ?? 0) === 0 ? (
                      <p className="text-sm text-muted-foreground">{t('souvenirDeck.noTrophies')}</p>
                    ) : (
                      <div className="space-y-2">
                        {sources.data?.trophies.map((tr) => {
                          const taken = trophiesIn.has(tr.event_trophy_id)
                          return (
                            <div key={tr.event_trophy_id} className="flex items-center justify-between gap-3 border border-border px-3 py-2">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-foreground truncate">{tr.emoji} {tr.name}</p>
                                <p className="font-mono-label text-[10px] text-muted-foreground truncate">
                                  {tr.winners.map((w) => w.username).join(' & ') || '—'}
                                </p>
                              </div>
                              <Button
                                size="sm"
                                variant={taken ? 'ghost' : 'outline'}
                                disabled={taken || busy || room <= 0}
                                onClick={() => run(() => cardsApi.addSouvenir(deck.event_id, { event_trophy_id: tr.event_trophy_id }))}
                                aria-label={taken ? t('souvenirDeck.inDeck') : t('souvenirDeck.addTrophy', { name: tr.name })}
                              >
                                {taken ? <Check size={12} /> : <Plus size={12} />}
                              </Button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground mt-2">{t('souvenirDeck.trophyHint')}</p>
                  </section>
                </>
              )}
            </div>
          </aside>
        )}

        <div>
          {deck.requests.length > 0 && (
            <section className="mb-8 border border-accent bg-accent/5 p-4">
              <p className="font-mono-label text-accent mb-3">{t('souvenirDeck.requestsTitle', { count: deck.requests.length })}</p>
              <div className="space-y-3">
                {deck.requests.map((r) => (
                  <div key={r.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="text-sm text-foreground">
                        <span className="font-mono-label text-[10px] text-muted-foreground mr-2">#{String(r.number ?? '').padStart(2, '0')}</span>
                        {r.caption || t('cards.souvenir.untitled')}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {t('souvenirDeck.requestBy', { name: r.requester.username, date: r.created_at ? day(r.created_at) : '' })}
                        {r.reason && <> — « {r.reason} »</>}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <Button size="sm" variant="danger" disabled={busy} onClick={() => run(() => cardsApi.withdrawSouvenir(r.face_id), t('souvenirDeck.withdrawnToast'))}>
                        {t('souvenirDeck.withdraw')}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => cardsApi.dismissRequest(r.id), t('souvenirDeck.keptToast'))}>
                        {t('souvenirDeck.keep')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <p className="font-mono-label text-accent mb-1">{draft ? t('souvenirDeck.theDeck') : t('souvenirDeck.lockedTitle')}</p>
          <p className="text-xs text-muted-foreground mb-5">{draft ? t('souvenirDeck.deckHint') : t('souvenirDeck.lockedHint')}</p>
          {count === 0 ? (
            <div className="border border-dashed border-border p-10 text-center">
              <p className="font-mono-label text-muted-foreground">{t('souvenirDeck.empty')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-x-4 gap-y-6">
              {deck.cards.map((c, i) => (
                <div key={c.face_id}>
                  <button type="button" onClick={() => setStudio(c.face_id)} className="block w-full text-left group" aria-label={t('souvenirDeck.edit', { n: c.number })}>
                    <SouvenirCard
                      card={asCardItem(c)}
                      imageUrl={c.image_url ?? c.thumbnail_url ?? c.preview_url}
                      interactive={false}
                      className="transition-transform duration-200 group-hover:-translate-y-1"
                    />
                  </button>
                  <div className="flex items-center justify-between gap-1 mt-2">
                    <span className="font-mono-label text-[10px] text-muted-foreground">#{String(c.number ?? i + 1).padStart(2, '0')}</span>
                    <div className="flex items-center">
                      <IconButton label={t('souvenirDeck.edit', { n: c.number })} onClick={() => setStudio(c.face_id)}>
                        <Pencil size={13} />
                      </IconButton>
                      {draft ? (
                        <>
                          <IconButton
                            label={t('souvenirDeck.moveEarlier')}
                            disabled={busy || i === 0}
                            onClick={() => run(() => cardsApi.updateSouvenir(c.face_id, { position: i }))}
                          >
                            <ArrowLeft size={13} />
                          </IconButton>
                          <IconButton
                            label={t('souvenirDeck.moveLater')}
                            disabled={busy || i === count - 1}
                            onClick={() => run(() => cardsApi.updateSouvenir(c.face_id, { position: i + 2 }))}
                          >
                            <ArrowRight size={13} />
                          </IconButton>
                          <IconButton
                            label={t('souvenirDeck.remove')}
                            disabled={busy}
                            onClick={async () => {
                              if (await confirm({ message: t('souvenirDeck.removeConfirm'), destructive: true })) {
                                void run(() => cardsApi.deleteSouvenir(c.face_id))
                              }
                            }}
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        </>
                      ) : (
                        !c.withdrawn && (
                          <IconButton
                            label={t('souvenirDeck.withdraw')}
                            disabled={busy}
                            onClick={async () => {
                              if (await confirm({ message: t('souvenirDeck.withdrawConfirm', { n: c.number }), destructive: true })) {
                                void run(() => cardsApi.withdrawSouvenir(c.face_id), t('souvenirDeck.withdrawnToast'))
                              }
                            }}
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        )
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {confirmLock && (
        <div className="fixed inset-0 z-[60] bg-background/90 backdrop-blur-sm flex items-center justify-center p-6" role="alertdialog" aria-modal="true" aria-label={t('souvenirDeck.lockTitle')}>
          <div className="w-full max-w-md border border-border bg-card p-6">
            <p className="font-mono-label text-accent mb-3 flex items-center gap-1.5">
              <Lock size={12} /> {t('souvenirDeck.lockTitle')}
            </p>
            <p className="text-sm text-foreground mb-2">{t('souvenirDeck.lockBody', { count })}</p>
            <p className="text-sm text-muted-foreground mb-6">{t('souvenirDeck.lockFinal')}</p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmLock(false)} disabled={busy}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" onClick={lock} disabled={busy}>
                <Lock size={12} /> {t('souvenirDeck.lockConfirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {studioCard && (
        <SouvenirStudio
          card={studioCard}
          photos={draft ? photos.filter((p) => !inDeck.has(p.media_id) || p.media_id === studioCard.media_id) : undefined}
          onClose={() => setStudio(null)}
          onSaved={(next) => {
            onChange(next)
            setStudio(null)
          }}
        />
      )}
    </div>
  )
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:pointer-events-none"
    >
      {children}
    </button>
  )
}
