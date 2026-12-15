import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeftRight, BookOpen, Camera, Check, Recycle, Users } from 'lucide-react'
import { cardsApi } from '../lib/api'
import { apiErrorMessage } from '../lib/apiError'
import { cardName, isRecentlyTraded, tradableOfMember, typeKey } from '../lib/cardTrades'
import { useLoad } from '../hooks/useLoad'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfig } from '../contexts/AppConfigContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import type { CardCollection, CardItem, CardsMe, SouvenirDeckSummary } from '../types'
import SouvenirAlbum from '../components/cards/SouvenirAlbum'
import BoosterOpening from '../components/cards/BoosterOpening'
import TradeModal, { type TradeTarget } from '../components/cards/TradeModal'
import { MarketPanel, TradeSuggestions, TradesPanel } from '../components/cards/TradePanels'
import MonthlyContract from '../components/quests/MonthlyContract'
import CollectionStack from '../components/cards/CollectionStack'
import CollectionZoomModal, { ListForm, WithdrawalRequest, type ZoomSlide } from '../components/cards/CollectionZoomModal'
import { Boosters } from '../components/cards/BoostersSection'

export { Boosters }
export type { ZoomSlide }

export default function CollectionPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { push } = useToast()
  const { confirm } = useConfirm()
  const params = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const ownerId = params.userId ? Number(params.userId) : user?.id
  const isMine = ownerId === user?.id
  const [collection, setCollection] = useState<CardCollection | null>(null)
  const [me, setMe] = useState<CardsMe | null>(null)
  const [error, setError] = useState(false)
  const [zoomed, setZoomed] = useState<{ slides: ZoomSlide[]; initialIndex: number } | null>(null)
  const [opening, setOpening] = useState<CardsMe['boosters'] | null>(null)
  const [buying, setBuying] = useState(false)
  // Players (a stack per member) or Souvenirs (an album shelf + active album).
  const [view, setView] = useState<'players' | 'souvenirs'>(() =>
    location.hash === '#souvenirs' || searchParams.get('view') === 'souvenirs' || searchParams.has('album')
      ? 'souvenirs'
      : 'players',
  )
  // Active Souvenir album when browsing multiple LAN decks (synced with ?album=<id>).
  const albumParam = searchParams.get('album')
  const [selectedAlbumId, setSelectedAlbumId] = useState<number | null>(() =>
    albumParam && Number.isFinite(Number(albumParam)) ? Number(albumParam) : null,
  )
  // The shop's choice: null = a Players booster of the latest LAN.
  const [deckId, setDeckId] = useState<number | null>(null)
  const decks = useLoad<SouvenirDeckSummary[]>(() => (isMine ? cardsApi.decks() : Promise.resolve([])), [isMine])
  const autoOpened = useRef(false)
  const { cardsTradingEnabled } = useAppConfig()
  const trading = cardsTradingEnabled && !!user
  // My page only: the collection, the crew's market, my offers. The Hub's
  // "offers waiting" banner lands on /collection#trades.
  const [tab, setTab] = useState<'collection' | 'market' | 'trades'>(() =>
    location.hash === '#trades' ? 'trades' : location.hash === '#market' ? 'market' : 'collection',
  )
  // A push notification tapped while this page is already open changes only
  // the hash (usePushBackground navigates in place): follow it.
  useEffect(() => {
    if (location.hash === '#trades') setTab('trades')
    else if (location.hash === '#market') setTab('market')
    if (location.hash === '#souvenirs') setView('souvenirs')
  }, [location.hash])
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null)
  const typeInfo = useMemo(() => new Map((collection?.types ?? []).map((ti) => [typeKey(ti), ti])), [collection])
  // Recyclable = what could be traded, commons only: every copy but one,
  // never the signature (backend cards.recycle follows the same rule).
  const duplicates = useMemo(
    () => (collection?.types ?? []).filter((ti) => ti.rarity === 'common').reduce((n, ti) => n + ti.tradable, 0),
    [collection],
  )
  const [recycling, setRecycling] = useState(false)

  const loadCollection = useCallback(() => {
    if (!ownerId) return
    cardsApi.collection(ownerId).then(setCollection).catch(() => setError(true))
  }, [ownerId])

  useEffect(() => {
    setCollection(null)
    setError(false)
    loadCollection()
  }, [loadCollection])

  useEffect(() => {
    if (!isMine) {
      setMe(null)
      return
    }
    cardsApi.me().then(setMe).catch(() => setMe(null))
  }, [isMine])

  // The Hub banner lands on /collection#open: go straight to the opening.
  useEffect(() => {
    if (!me || autoOpened.current || location.hash !== '#open') return
    autoOpened.current = true
    if (me.boosters.length > 0) setOpening(me.boosters)
    navigate(location.pathname, { replace: true })
  }, [me, location.hash, location.pathname, navigate])

  const closeOpening = () => {
    setOpening(null)
    cardsApi.me().then(setMe).catch(() => {})
    loadCollection()
  }

  const buy = async () => {
    setBuying(true)
    try {
      setMe(await cardsApi.buy(deckId))
      push(t('cards.bought'))
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setBuying(false)
    }
  }

  // The owner's own signature card carries their name; the API doesn't repeat it.
  const ownerName = collection?.members.find((m) => m.user_id === ownerId)?.username

  const refreshMe = () => cardsApi.me().then(setMe).catch(() => setMe(null))

  // faceId null: every common duplicate. The server keeps one copy of each.
  const recycle = async (faceId: number | null) => {
    setRecycling(true)
    try {
      const out = await cardsApi.recycle(faceId)
      setMe(out.me)
      push(out.xp > 0
        ? t('cards.recycle.done', { count: out.recycled, xp: out.xp })
        : t('cards.recycle.doneNoXp', { count: out.recycled }))
      loadCollection()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    } finally {
      setRecycling(false)
    }
  }

  const recycleAll = async () => {
    if (await confirm(t('cards.recycle.confirmAll', { count: duplicates }))) void recycle(null)
  }

  const listCard = async (card: CardItem, note: string) => {
    try {
      await cardsApi.createListing({ face_id: card.face_id, rarity: card.rarity, note: note || null })
      push(t('cards.market.listedToast'))
      loadCollection()
    } catch (e) {
      push(apiErrorMessage(e, t), 'error')
    }
  }

  // Under a zoomed card: where it came from, and what trading allows with it —
  // put my duplicate up in the market, or ask someone else for theirs; under a
  // Souvenir card, asking the admins to withdraw it.
  const zoomActions = (card: CardItem) => {
    const info = typeInfo.get(typeKey(card))
    const canTrade = trading && !!info && info.tradable > 0
    const canAsk = !!user && card.face.kind === 'souvenir' && !card.face.withdrawn
    const canRecycle = isMine && !!me?.recycle && card.rarity === 'common' && !!info && info.tradable > 0
    if (!card.acquired_from && !canTrade && !canAsk && !canRecycle) return null
    const recyclePays = me?.xp_balance != null && (me?.recycle?.paid_left ?? 0) > 0
    return (
      <div className="mt-6 flex flex-col items-center gap-3 text-center">
        {canAsk && <WithdrawalRequest key={card.face_id} card={card} />}
        {canRecycle && me?.recycle && (
          <button
            onClick={() => {
              setZoomed(null)
              void recycle(card.face_id)
            }}
            disabled={recycling}
            className="font-mono-label text-[11px] px-4 py-2 border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-2 disabled:opacity-40"
          >
            <Recycle size={12} />
            {recyclePays ? t('cards.recycle.one', { xp: me.recycle.xp_per_card }) : t('cards.recycle.oneNoXp')}
          </button>
        )}
        {card.acquired_from && (
          <p className="font-mono-label text-[10px] text-muted-foreground">{t('cards.trade.gotFrom', { name: card.acquired_from })}</p>
        )}
        {canTrade && info && (
          <>
            <p className="font-mono-label text-[10px] text-accent">{t('cards.trade.tradableBadge', { count: info.tradable })}</p>
            {isMine ? (
              info.listed ? (
                <p className="font-mono-label text-[10px] text-muted-foreground">{t('cards.market.listed')}</p>
              ) : (
                <ListForm onList={(note) => listCard(card, note)} />
              )
            ) : (
              card.face.user_id !== user?.id && ownerId && (
                <button
                  onClick={() => {
                    setZoomed(null)
                    setTradeTarget({ recipient: { id: ownerId, username: ownerName ?? '' }, take: [info.card_ids[0]] })
                  }}
                  className="font-mono-label text-[11px] px-4 py-2 bg-accent text-accent-foreground hover:bg-accent/90 flex items-center gap-2"
                >
                  <ArrowLeftRight size={12} /> {t('cards.trade.propose')}
                </button>
              )
            )}
          </>
        )}
      </div>
    )
  }

  const tabs = [
    { key: 'collection' as const, label: t('cards.tabs.collection') },
    { key: 'market' as const, label: t('cards.tabs.market') },
    { key: 'trades' as const, label: t('cards.tabs.trades'), count: me?.trades_pending ?? 0 },
  ]
  const showTabs = isMine && trading
  const current = showTabs ? tab : 'collection'

  return (
    <main className="max-w-6xl 2xl:max-w-[1440px] 3xl:max-w-[1600px] mx-auto px-6 py-12">
      <div className="flex flex-wrap items-end justify-between gap-6 mb-12">
        <div>
          <div className="font-mono-label text-accent mb-3">{t('cards.tagline')}</div>
          <h1 className="text-5xl lg:text-6xl font-black tracking-tighter text-foreground leading-none">
            {isMine ? t('cards.myCollection') : t('cards.collectionOf', { name: ownerName ?? '…' })}
          </h1>
        </div>
        {collection && (
          <div className="flex gap-px bg-border border border-border">
            {[
              { label: t('cards.statMembers'), value: `${collection.collected} / ${collection.crew_size}` },
              { label: t('cards.statCards'), value: String(collection.total_cards) },
              { label: t('cards.statEpic'), value: String(collection.epic_cards), accent: collection.epic_cards > 0 },
            ].map((s) => (
              <div key={s.label} className="bg-card px-5 py-3">
                <p className="font-mono-label text-muted-foreground text-[10px]">{s.label}</p>
                <p className={`text-2xl font-black tracking-tight tabular-nums ${s.accent ? 'text-accent' : 'text-foreground'}`}>{s.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {showTabs && (
        // Three equal columns, labels wrapping if they must: on a phone a
        // scrolling tab bar hid the third tab's pending count. The mono-label
        // look is spelled out in utilities (font-mono-label's size and
        // spacing win over any utility) so it can tighten below `sm`, where
        // "COLLECTION" would not fit a third of a 320px screen.
        <div className="grid grid-cols-3 gap-px bg-border border border-border mb-10" role="tablist">
          {tabs.map((tb) => (
            <button
              key={tb.key}
              role="tab"
              aria-selected={current === tb.key}
              onClick={() => setTab(tb.key)}
              className={`min-w-0 font-mono uppercase text-[11px] tracking-wide sm:text-xs sm:tracking-wider leading-tight px-1.5 sm:px-4 py-3 transition-colors ${
                current === tb.key ? 'bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {tb.label}
              {!!tb.count && <span className={current === tb.key ? '' : 'text-accent'}> ({tb.count})</span>}
            </button>
          ))}
        </div>
      )}

      {current === 'market' && user && (
        <>
          <TradeSuggestions onPropose={setTradeTarget} />
          <MarketPanel viewerId={user.id} onPropose={setTradeTarget} />
        </>
      )}

      {current === 'trades' && user && (
        <TradesPanel viewerId={user.id} onChanged={() => { loadCollection(); refreshMe() }} />
      )}

      {current === 'collection' && (
        <>
          {isMine && <MonthlyContract shopLink={false} className="mb-6" />}

          {isMine && me && (
            <Boosters
              me={me}
              onOpen={(from) => setOpening(me.boosters.slice(from))}
              onBuy={buy}
              buying={buying}
              decks={decks.data ?? []}
              deckId={deckId}
              onDeck={setDeckId}
              decksError={decks.error}
              onRetryDecks={decks.retry}
              duplicates={duplicates}
              onRecycleAll={recycleAll}
              recycling={recycling}
              playersProgress={collection ? { collected: collection.collected, total: collection.crew_size } : undefined}
              deckProgress={
                collection?.decks
                  ? new Map(collection.decks.map((a) => [a.deck_id, { collected: a.collected, total: a.size }]))
                  : undefined
              }
            />
          )}

          {showTabs && <TradeSuggestions onPropose={setTradeTarget} />}

          {collection && (collection.decks?.length ?? 0) > 0 && (() => {
            const albums = collection.decks ?? []
            const souvenirCollected = albums.reduce((sum, a) => sum + a.collected, 0)
            const souvenirTotal = albums.reduce((sum, a) => sum + a.size, 0)
            const playersPct = collection.crew_size ? Math.round((collection.collected / collection.crew_size) * 100) : 0
            const souvenirsPct = souvenirTotal ? Math.round((souvenirCollected / souvenirTotal) * 100) : 0
            const switchView = (next: 'players' | 'souvenirs') => {
              setView(next)
              const nextParams = new URLSearchParams(searchParams)
              if (next === 'souvenirs') {
                nextParams.set('view', 'souvenirs')
              } else {
                nextParams.delete('view')
                nextParams.delete('album')
              }
              setSearchParams(nextParams, { replace: true })
            }
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-border border border-border mb-10" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'players'}
                  onClick={() => switchView('players')}
                  className={`p-4 sm:p-5 text-left transition-colors flex items-center justify-between gap-4 ${
                    view === 'players'
                      ? 'bg-accent/10 text-foreground border-l-2 border-l-accent'
                      : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Users
                      size={18}
                      strokeWidth={1.6}
                      className={`mt-0.5 flex-shrink-0 ${view === 'players' ? 'text-accent' : 'text-muted-foreground'}`}
                    />
                    <div className="min-w-0">
                      <p className="font-black text-sm sm:text-base tracking-tight leading-tight">
                        {t('cards.souvenir.viewPlayers')}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {t('cards.souvenir.viewPlayersDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="font-mono-label text-[10px] tabular-nums">
                      {collection.collected}/{collection.crew_size}
                    </p>
                    <div className="mt-1 h-1 w-16 bg-border">
                      <div className="h-full bg-accent" style={{ width: `${playersPct}%` }} />
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'souvenirs'}
                  onClick={() => switchView('souvenirs')}
                  className={`p-4 sm:p-5 text-left transition-colors flex items-center justify-between gap-4 ${
                    view === 'souvenirs'
                      ? 'bg-accent/10 text-foreground border-l-2 border-l-accent'
                      : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted/30'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Camera
                      size={18}
                      strokeWidth={1.6}
                      className={`mt-0.5 flex-shrink-0 ${view === 'souvenirs' ? 'text-accent' : 'text-muted-foreground'}`}
                    />
                    <div className="min-w-0">
                      <p className="font-black text-sm sm:text-base tracking-tight leading-tight">
                        {t('cards.souvenir.viewSouvenirs', { count: albums.length })}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {t('cards.souvenir.viewSouvenirsDesc')}
                      </p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="font-mono-label text-[10px] tabular-nums">
                      {souvenirCollected}/{souvenirTotal}
                    </p>
                    <div className="mt-1 h-1 w-16 bg-border">
                      <div className="h-full bg-accent" style={{ width: `${souvenirsPct}%` }} />
                    </div>
                  </div>
                </button>
              </div>
            )
          })()}

          {error ? (
            <p className="font-mono-label text-muted-foreground">{t('cards.loadFailed')}</p>
          ) : !collection ? (
            <p className="font-mono-label text-muted-foreground animate-pulse">{t('common.loading')}</p>
          ) : view === 'souvenirs' && (collection.decks?.length ?? 0) > 0 ? (() => {
            const albums = collection.decks ?? []
            const activeAlbum = albums.find((a) => a.deck_id === selectedAlbumId) ?? albums[0]
            const selectAlbum = (id: number) => {
              setSelectedAlbumId(id)
              const nextParams = new URLSearchParams(searchParams)
              nextParams.set('view', 'souvenirs')
              nextParams.set('album', String(id))
              setSearchParams(nextParams, { replace: true })
            }
            const openSouvenirDeck = (startSlotNumber?: number | null) => {
              const collectedSlots = activeAlbum.slots.filter((s) => s.cards.length > 0)
              if (collectedSlots.length === 0) return
              const albumTitle =
                activeAlbum.year && !activeAlbum.event_title.includes(String(activeAlbum.year))
                  ? `${activeAlbum.event_title} · ${activeAlbum.year}`
                  : activeAlbum.event_title
              const slides: ZoomSlide[] = collectedSlots.map((s) => {
                const num = s.number == null ? '··' : String(s.number).padStart(2, '0')
                const name = cardName(s.cards[0])
                return {
                  cards: s.cards,
                  title: name ? `#${num} · ${name}` : `#${num}`,
                  subtitle: albumTitle,
                }
              })
              const startIdx = startSlotNumber != null
                ? Math.max(0, collectedSlots.findIndex((s) => s.number === startSlotNumber))
                : 0
              setZoomed({ slides, initialIndex: startIdx })
            }

            return (
              <div>
                {/* Multi-LAN Souvenir album shelf — scales cleanly as LANs accumulate */}
                {albums.length > 1 && (
                  <div className="mb-8">
                    <p className="font-mono-label text-[10px] text-muted-foreground mb-3">
                      {t('cards.souvenir.chooseAlbum', { count: albums.length })}
                    </p>
                    <div
                      className="flex gap-3 overflow-x-auto pb-2 snap-x"
                      role="tablist"
                      aria-label={t('cards.souvenir.chooseAlbum', { count: albums.length })}
                    >
                      {albums.map((album, idx) => {
                        const isSelected = album.deck_id === activeAlbum.deck_id
                        const pct = album.size ? Math.round((album.collected / album.size) * 100) : 0
                        const isComplete = album.size > 0 && album.collected >= album.size
                        return (
                          <button
                            key={album.deck_id}
                            type="button"
                            role="tab"
                            aria-selected={isSelected}
                            onClick={() => selectAlbum(album.deck_id)}
                            className={`snap-start flex-shrink-0 w-56 sm:w-64 p-4 border text-left transition-colors ${
                              isSelected
                                ? 'border-accent bg-accent/10 text-foreground'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span className="font-mono-label text-[9px] text-muted-foreground">
                                {album.year ?? t('cards.souvenir.albumTag')}
                              </span>
                              {isComplete ? (
                                <span className="font-mono-label text-[9px] text-green-400 flex items-center gap-1">
                                  <Check size={9} /> {t('cards.souvenir.completeBadge')}
                                </span>
                              ) : idx === 0 ? (
                                <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-accent text-accent-foreground">
                                  {t('cards.souvenir.latestBadge')}
                                </span>
                              ) : null}
                            </div>
                            <p className="font-bold text-sm text-foreground truncate mb-2.5">{album.event_title}</p>
                            <div className="flex items-center justify-between gap-2 font-mono-label text-[10px] tabular-nums mb-1">
                              <span>{album.collected}/{album.size}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-1 w-full bg-border">
                              <div
                                className={`h-full ${isComplete ? 'bg-green-500' : 'bg-accent'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <SouvenirAlbum
                  key={activeAlbum.deck_id}
                  album={activeAlbum}
                  onOpen={(slot) => openSouvenirDeck(slot.number)}
                  onBrowse={() => openSouvenirDeck()}
                  tradable={trading ? (slot) => tradableOfMember(collection, slot.cards) : undefined}
                />
              </div>
            )
          })() : collection.members.length === 0 ? (
            <div className="border border-border p-12 text-center">
              <p className="font-mono-label text-muted-foreground">{isMine ? t('cards.emptyMine') : t('cards.emptyOther')}</p>
            </div>
          ) : (() => {
            const playerSlides: ZoomSlide[] = collection.members.map((m) => ({
              cards: m.cards,
              title: m.username,
              subtitle: t('cards.souvenir.viewPlayers'),
            }))
            return (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                  <div>
                    <p className="font-mono-label text-accent text-[10px]">{t('cards.souvenir.viewPlayers')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{t('cards.souvenir.viewPlayersDesc')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setZoomed({ slides: playerSlides, initialIndex: 0 })}
                    className="inline-flex items-center gap-2 font-mono-label text-[11px] px-3.5 py-2 border border-accent text-accent hover:bg-accent hover:text-accent-foreground transition-colors"
                  >
                    <BookOpen size={13} strokeWidth={1.5} />
                    {t('cards.browseDeck')}
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-x-6 gap-y-10">
                  {collection.members.map((m, idx) => (
                    <CollectionStack
                      key={m.user_id}
                      member={m}
                      onOpen={() => setZoomed({ slides: playerSlides, initialIndex: idx })}
                      tradable={trading ? tradableOfMember(collection, m.cards) : 0}
                      fresh={isMine && m.cards.some((c) => isRecentlyTraded(c))}
                    />
                  ))}
                </div>
              </div>
            )
          })()}
        </>
      )}

      {zoomed && (
        <CollectionZoomModal
          slides={zoomed.slides}
          initialIndex={zoomed.initialIndex}
          onClose={() => setZoomed(null)}
          actions={zoomActions}
        />
      )}
      {tradeTarget && user && (
        <TradeModal
          viewerId={user.id}
          target={tradeTarget}
          onClose={() => setTradeTarget(null)}
          onSent={() => setTradeTarget(null)}
        />
      )}
      {opening && opening.length > 0 && (
        <BoosterOpening
          boosters={opening}
          onClose={closeOpening}
          onOpened={loadCollection}
          onShowCollection={() => {
            closeOpening()
            window.scrollTo({ top: 0 })
          }}
        />
      )}
    </main>
  )
}
