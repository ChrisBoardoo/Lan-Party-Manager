import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import CollectionPage from './CollectionPage'
import type { CardCollection, CardItem } from '../types'

const { mockCollection } = vi.hoisted(() => {
  const makePlayerCard = (id: number, faceId: number, username: string, rarity: 'common' | 'epic' = 'common'): CardItem => ({
    id,
    face_id: faceId,
    rarity,
    obtained_at: '2026-12-01T12:00:00',
    acquired_from: null,
    face: {
      id: faceId,
      kind: 'player',
      user_id: faceId,
      username,
      image_url: null,
      departed: false,
      event_id: 1,
      event_title: 'LAN 2026',
      year: 2026,
      number: faceId,
      edition_size: 10,
      caption: null,
      title: null,
      trophy_label: null,
      withdrawn: false,
      trophies: [],
    },
  } as unknown as CardItem)

  const makeSouvenirCard = (id: number, faceId: number, num: number, title: string, deckTitle: string): CardItem => ({
    id,
    face_id: faceId,
    rarity: 'common',
    obtained_at: '2026-12-01T12:00:00',
    acquired_from: null,
    face: {
      id: faceId,
      kind: 'souvenir',
      user_id: null,
      username: null,
      image_url: null,
      departed: false,
      event_id: 2,
      event_title: deckTitle,
      year: 2026,
      number: num,
      edition_size: 2,
      caption: null,
      title,
      trophy_label: null,
      withdrawn: false,
      trophies: [],
    },
  } as unknown as CardItem)

  const collection: CardCollection = {
    owner_id: 1,
    collected: 2,
    crew_size: 5,
    total_cards: 5,
    epic_cards: 1,
    types: [],
    members: [
      {
        user_id: 10,
        username: 'Alice',
        image_url: null,
        departed: false,
        count: 2,
        epic_count: 1,
        cards: [
          makePlayerCard(101, 10, 'Alice', 'epic'),
          makePlayerCard(102, 10, 'Alice', 'common'),
        ],
      },
      {
        user_id: 11,
        username: 'Bob',
        image_url: null,
        departed: false,
        count: 1,
        epic_count: 0,
        cards: [makePlayerCard(103, 11, 'Bob', 'common')],
      },
    ],
    decks: [
      {
        deck_id: 20,
        event_id: 2,
        event_title: 'LAN 2027 #1',
        year: 2027,
        size: 2,
        collected: 1,
        slots: [
          { number: 1, withdrawn: false, count: 1, epic_count: 0, cards: [makeSouvenirCard(201, 200, 1, 'LAN Pizza', 'LAN 2027 #1')] },
          { number: 2, withdrawn: false, count: 0, epic_count: 0, cards: [] },
        ],
      },
      {
        deck_id: 19,
        event_id: 1,
        event_title: 'LAN 2026 #2',
        year: 2026,
        size: 2,
        collected: 2,
        slots: [
          { number: 1, withdrawn: false, count: 1, epic_count: 0, cards: [makeSouvenirCard(191, 190, 1, 'Setup Night', 'LAN 2026 #2')] },
          { number: 2, withdrawn: false, count: 1, epic_count: 0, cards: [makeSouvenirCard(192, 191, 2, 'Trophy Cup', 'LAN 2026 #2')] },
        ],
      },
    ],
  }
  return { mockCollection: collection }
})

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, username: 'CrossWax', role: 'admin' } }),
}))

vi.mock('../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ cardsTradingEnabled: false }),
}))

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ push: vi.fn() }),
}))

vi.mock('../contexts/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: vi.fn().mockResolvedValue(false) }),
}))

vi.mock('../components/quests/MonthlyContract', () => ({
  default: () => null,
}))

vi.mock('../lib/api', () => ({
  cardsApi: {
    collection: vi.fn().mockResolvedValue(mockCollection),
    me: vi.fn().mockResolvedValue(null),
    decks: vi.fn().mockResolvedValue([]),
  },
}))

describe('CollectionPage decks, shelf and Panini flip', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('flips through the whole Players deck in Zoom and lets you switch duplicate copies', async () => {
    render(
      <MemoryRouter initialEntries={['/collection']}>
        <CollectionPage />
      </MemoryRouter>,
    )

    // Wait for collection to render
    await screen.findAllByText('Alice')

    // Click Alice to open Panini deck viewer
    fireEvent.click(screen.getByRole('button', { name: /Alice/i }))
    expect(screen.getByRole('dialog', { name: 'Alice' })).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    // Alice has 2 copies (1 Epic + 1 Common): copy switcher is visible
    expect(screen.getByText(/Copies \(2\)/i)).toBeInTheDocument()

    // ArrowRight flips to the next card in the deck (Bob)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: 'Bob' })).toBeInTheDocument()
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
  })

  it('switches to Souvenir Albums, navigates the multi-LAN album shelf, and filters missing cards', async () => {
    render(
      <MemoryRouter initialEntries={['/collection']}>
        <CollectionPage />
      </MemoryRouter>,
    )

    const souvenirsTab = await screen.findByRole('tab', { name: /Souvenir Albums \(2\)/i })
    fireEvent.click(souvenirsTab)

    // Shelf shows both LAN albums; newest (LAN 2027 #1) is active by default
    expect(screen.getByRole('heading', { name: 'LAN 2027 #1' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'LAN 2026 #2' })).not.toBeInTheDocument()

    // Filter to Missing only shows slot #02
    fireEvent.click(screen.getByRole('button', { name: /Missing \(1\)/i }))
    expect(screen.getByText('#02')).toBeInTheDocument()
    expect(screen.queryByText('#01')).not.toBeInTheDocument()

    // Switch album on the shelf to LAN 2026 #2
    fireEvent.click(screen.getByRole('tab', { name: /LAN 2026 #2/i }))
    expect(screen.getByRole('heading', { name: 'LAN 2026 #2' })).toBeInTheDocument()

    // Flip through album opens Panini zoom at card 1/2 and advances to card 2/2
    fireEvent.click(screen.getByRole('button', { name: /Flip through deck/i }))
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
  })
})
