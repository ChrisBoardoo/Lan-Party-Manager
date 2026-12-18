import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import i18n from '../../i18n'
import type { AlbumSlot, CardAlbum, CardItem, CardsMe } from '../../types'
import PlayerCard from './PlayerCard'
import SouvenirAlbum from './SouvenirAlbum'
import SouvenirCard from './SouvenirCard'
import { Boosters } from '../../pages/CollectionPage'

// Souvenir cards on screen (lot S2): a card shows what the deck's editor
// composed — and nothing a style attribute shouldn't carry; an album shows a
// number the member doesn't hold and nothing else; the shop buys a Players or a
// Souvenirs booster.

vi.mock('../../lib/api', () => ({ cardsApi: {} }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 1 } }) }))
vi.mock('../../contexts/AppConfigContext', () => ({ useAppConfig: () => ({ cardsTradingEnabled: false }) }))

function souvenir(over: Partial<CardItem['face']> = {}, rarity: CardItem['rarity'] = 'common'): CardItem {
  return {
    id: 9,
    face_id: 42,
    rarity,
    kind: 'pulled',
    slot: 0,
    source_type: 'souvenir',
    obtained_at: null,
    face: {
      kind: 'souvenir',
      user_id: null,
      username: null,
      image_url: '/uploads/cards/souvenir_1_7.jpg',
      xp_level: null,
      event_id: 1,
      event_title: 'LAN Oct',
      year: 2026,
      number: 7,
      edition_size: 24,
      trophies: [],
      departed: false,
      caption: 'Le carry 👑',
      emoji: '🔥⚔️',
      focus_x: 0.3,
      focus_y: 0.7,
      withdrawn: false,
      trophy: null,
      design: { frame: 'red', foil: 'holo', filter: 'noir', zoom: 1.5, flavor: 'Il restait 1 PV.', stat: '4/2' },
      ...over,
    },
  }
}

describe('SouvenirCard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('prints the card the editor composed', () => {
    const { container } = render(<SouvenirCard card={souvenir()} />)
    expect(screen.getByText('Le carry 👑')).toBeInTheDocument()
    expect(screen.getByText('Souvenir — LAN Oct')).toBeInTheDocument() // the default type line
    expect(screen.getByText('Il restait 1 PV.')).toBeInTheDocument()
    expect(screen.getByText('4/2')).toBeInTheDocument()
    expect([...container.querySelectorAll('.lpm-souvenir__mana')].map((m) => m.textContent)).toEqual(['🔥', '⚔️'])
    expect(screen.getByText('07/24 · 2026')).toBeInTheDocument()
    const card = container.querySelector('.lpm-souvenir')!
    expect(card).toHaveAttribute('data-frame', 'red')
    expect(card).toHaveAttribute('data-foil', 'holo')
    expect(card).not.toHaveClass('lpm-card--epic')
    const img = container.querySelector('img')!
    expect(img.style.objectPosition).toBe('30% 70%')
    expect(img.style.transform).toBe('scale(1.5)')
    expect(container.querySelector('[data-filter="noir"]')).not.toBeNull()
  })

  it('shows an Epic in its iridescent frame', () => {
    const { container } = render(<SouvenirCard card={souvenir({}, 'epic')} />)
    expect(container.querySelector('.lpm-souvenir')).toHaveClass('lpm-card--epic')
    expect(container.querySelector('.lpm-souvenir__gem--epic')).not.toBeNull()
  })

  it('shows a withdrawn card without its image, number kept', () => {
    const { container } = render(<SouvenirCard card={souvenir({ withdrawn: true, image_url: null })} />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('Withdrawn')).toBeInTheDocument()
    expect(screen.getByText('07/24 · 2026')).toBeInTheDocument()
  })

  it('applies #rrggbb text colours only', () => {
    const { container } = render(
      <SouvenirCard card={souvenir({ design: { frame: 'gold', foil: 'none', filter: 'none', zoom: 1, title_color: '#ffd700', flavor_color: 'red;background:url(x)' } })} />,
    )
    const card = container.querySelector<HTMLElement>('.lpm-souvenir')!
    expect(card.style.getPropertyValue('--sv-title')).toBe('#ffd700')
    expect(card.style.getPropertyValue('--sv-flavor')).toBe('')
    expect(container.querySelector('.lpm-souvenir__foil')).toBeNull() // no foil, no layer
  })

  it("shows a trophy card's winners, and its name once", () => {
    const trophy = { name: 'MVP', emoji: '🏆', winners: ['alice', 'bob'] }
    const { unmount } = render(<SouvenirCard card={souvenir({ caption: 'MVP', trophy })} />)
    expect(screen.getAllByText('MVP')).toHaveLength(1) // the title says it already
    expect(screen.getByText(/alice & bob/)).toBeInTheDocument()
    unmount()
    render(<SouvenirCard card={souvenir({ caption: 'Le boss', trophy })} />)
    expect(screen.getByText('MVP')).toBeInTheDocument() // renamed: the box keeps the trophy's name
  })

  it('is what PlayerCard shows for a Souvenir; a member card stays a member card', () => {
    const { container, unmount } = render(<PlayerCard card={souvenir()} />)
    expect(container.querySelector('.lpm-souvenir')).not.toBeNull()
    unmount()
    const member = souvenir({ kind: 'member', user_id: 3, username: 'carol', design: null, caption: null })
    const view = render(<PlayerCard card={member} />)
    expect(view.container.querySelector('.lpm-souvenir')).toBeNull()
    expect(screen.getByText('carol')).toBeInTheDocument()
  })
})

describe('SouvenirAlbum', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  const held: AlbumSlot = { number: 1, withdrawn: false, count: 2, epic_count: 1, cards: [souvenir({ number: 1 }, 'epic'), souvenir({ number: 1 })] }
  const missing: AlbumSlot = { number: 2, withdrawn: false, count: 0, epic_count: 0, cards: [] }
  const gone: AlbumSlot = { number: 3, withdrawn: true, count: 0, epic_count: 0, cards: [] }
  const album: CardAlbum = { deck_id: 5, event_id: 1, event_title: 'LAN Oct', year: 2026, size: 3, collected: 1, slots: [held, missing, gone] }

  it('shows what is held, and only the number of the rest', () => {
    const onOpen = vi.fn()
    const { container } = render(<SouvenirAlbum album={album} onOpen={onOpen} />)
    expect(screen.getByText(/1 \/ 3 cards/)).toBeInTheDocument()
    expect(container.querySelectorAll('.lpm-souvenir')).toHaveLength(1) // only the held slot shows a card
    expect(screen.getByRole('img', { name: 'Card 2: not in your album yet' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Card 3: withdrawn' })).toBeInTheDocument()
    expect(screen.getByText('×2')).toBeInTheDocument()
    fireEvent.click(screen.getByText('#01'))
    expect(onOpen).toHaveBeenCalledWith(held)
  })

  it('filters owned, missing and duplicate slots', () => {
    const { container } = render(<SouvenirAlbum album={album} onOpen={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Missing \(2\)/i }))
    expect(container.querySelectorAll('.lpm-souvenir')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /Duplicates \(1\)/i }))
    expect(container.querySelectorAll('.lpm-souvenir')).toHaveLength(1)
  })
})

describe('Boosters — the shop', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  const me: CardsMe = {
    boosters: [],
    xp_balance: 900,
    booster_price: 300,
    purchases_per_week: 2,
    purchases_left: 2,
    next_purchase_at: null,
  }
  const decks = [{ id: 5, event_id: 1, event_title: 'LAN Oct', year: 2026, size: 24, locked_at: null }]

  function shop(props: Partial<Parameters<typeof Boosters>[0]> = {}) {
    const handlers = { onOpen: vi.fn(), onBuy: vi.fn(), onDeck: vi.fn(), onRetryDecks: vi.fn() }
    render(<Boosters me={me} buying={false} decks={decks} deckId={null} decksError={null} {...handlers} {...props} />)
    return handlers
  }

  it('offers a Players booster or a Souvenirs one of any locked deck', () => {
    const { onDeck, onBuy } = shop()
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: /LAN Oct/i }))
    expect(onDeck).toHaveBeenCalledWith(5)
    fireEvent.click(screen.getByRole('radio', { name: /Players — latest LAN/i }))
    expect(onDeck).toHaveBeenLastCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: /Buy a booster/ }))
    expect(onBuy).toHaveBeenCalled()
  })

  it('keeps to Players when no deck is locked, and says when decks failed to load', () => {
    const { onRetryDecks } = shop({ decks: [], decksError: 'Network error' })
    expect(screen.queryByRole('radiogroup')).toBeNull()
    fireEvent.click(screen.getByText('Souvenir decks unavailable — retry'))
    expect(onRetryDecks).toHaveBeenCalled()
  })

  it("says what earns today's booster, that it's in, or that nothing is left", () => {
    const { unmount } = render(
      <Boosters me={{ ...me, daily: { status: 'waiting', size: 2 } }} buying={false} decks={decks} deckId={null}
        decksError={null} onOpen={vi.fn()} onBuy={vi.fn()} onDeck={vi.fn()} onRetryDecks={vi.fn()} />,
    )
    expect(screen.getByText('Daily booster')).toBeTruthy()
    expect(screen.getByText(/a message, a reaction, a photo, a vote, a chess move…\) and get 2 cards, drawn where you're missing the most: Souvenirs or Players/)).toBeTruthy()
    unmount()

    const earned = render(
      <Boosters me={{ ...me, daily: { status: 'earned', size: 2 } }} buying={false} decks={decks} deckId={null}
        decksError={null} onOpen={vi.fn()} onBuy={vi.fn()} onDeck={vi.fn()} onRetryDecks={vi.fn()} />,
    )
    expect(screen.getByText(/Today's is yours/)).toBeTruthy()
    earned.unmount()

    render(
      <Boosters me={{ ...me, daily: { status: 'complete', size: 2 } }} buying={false} decks={decks} deckId={null}
        decksError={null} onOpen={vi.fn()} onBuy={vi.fn()} onDeck={vi.fn()} onRetryDecks={vi.fn()} />,
    )
    expect(screen.getByText(/every Souvenir and Player card, Epics included/)).toBeTruthy()
  })

  it('offers to recycle the duplicates, says what it brings, and asks for the click', () => {
    const recycle = { xp_per_card: 25, per_month: 10, paid_left: 7 }
    const onRecycleAll = vi.fn()
    const props = {
      buying: false, decks, deckId: null, decksError: null,
      onOpen: vi.fn(), onBuy: vi.fn(), onDeck: vi.fn(), onRetryDecks: vi.fn(), onRecycleAll,
    }
    const first = render(<Boosters me={{ ...me, recycle }} duplicates={3} {...props} />)
    expect(screen.getByText('Duplicates')).toBeTruthy()
    expect(screen.getByText(/3 duplicates\. Recycled, a common duplicate brings 25 spendable XP \(7 more paid this month\)/)).toBeTruthy()
    fireEvent.click(screen.getByText('Recycle all 3'))
    expect(onRecycleAll).toHaveBeenCalled()
    first.unmount()

    // This month's paid ones are used: still offered, for no XP.
    const spent = render(<Boosters me={{ ...me, recycle: { ...recycle, paid_left: 0 } }} duplicates={1} {...props} />)
    expect(screen.getByText(/This month's 10 paid recycles are done/)).toBeTruthy()
    expect(screen.getByText('Recycle it')).toBeTruthy()
    spent.unmount()

    // Recycling off, or nothing to recycle: no line at all.
    const off = render(<Boosters me={{ ...me, recycle: null }} duplicates={3} {...props} />)
    expect(screen.queryByText('Duplicates')).toBeNull()
    off.unmount()
    render(<Boosters me={{ ...me, recycle }} duplicates={0} {...props} />)
    expect(screen.queryByText('Duplicates')).toBeNull()
  })

  it('says nothing about it before a deck is locked', () => {
    shop({ me: { ...me, daily: null } })
    expect(screen.queryByText('Daily booster')).toBeNull()
  })

  it('shows the exact local time when the weekly purchase limit is reached (today and future day)', () => {
    const laterToday = new Date()
    laterToday.setHours(23, 45, 0, 0)
    const todayView = render(
      <Boosters
        me={{ ...me, purchases_left: 0, next_purchase_at: laterToday.toISOString() }}
        buying={false} decks={decks} deckId={null} decksError={null}
        onOpen={vi.fn()} onBuy={vi.fn()} onDeck={vi.fn()} onRetryDecks={vi.fn()}
      />,
    )
    expect(screen.getByText(/Weekly limit reached — next purchase today at \d{1,2}:\d{2}/i)).toBeTruthy()
    todayView.unmount()

    const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    render(
      <Boosters
        me={{ ...me, purchases_left: 0, next_purchase_at: future.toISOString() }}
        buying={false} decks={decks} deckId={null} decksError={null}
        onOpen={vi.fn()} onBuy={vi.fn()} onDeck={vi.fn()} onRetryDecks={vi.fn()}
      />,
    )
    expect(screen.getByText(/Weekly limit reached — next purchase on .+ at \d{1,2}:\d{2}/i)).toBeTruthy()
  })
})
