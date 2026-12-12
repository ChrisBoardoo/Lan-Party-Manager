import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../i18n'
import DuelRecordCard from './DuelRecordCard'
import { duelsApi } from '../../lib/api'

// A member's chess on their page (lot E.6.3): the duels' record, and apart
// from it the Elo against the computer, whose games count nowhere else. A
// member who only played the computer still gets the card.

vi.mock('../../lib/api', () => ({ duelsApi: { record: vi.fn(), history: vi.fn() } }))

const none = { wins: 0, draws: 0, losses: 0 }
const t = (key: string, options: Record<string, unknown>) => i18n.t(key, options)
const renderCard = () => render(<MemoryRouter><DuelRecordCard userId={3} username="carol" /></MemoryRouter>)

describe('DuelRecordCard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(duelsApi.history).mockResolvedValue([])
  })

  it('shows the Elo against the computer of a member who never played a duel', async () => {
    vi.mocked(duelsApi.record).mockResolvedValue({
      ...none, versus_me: none, bot: { rating: 640, provisional: true, best_win: 600 },
    })
    renderCard()
    expect(await screen.findByText('Elo 640')).toBeInTheDocument()
    expect(screen.getByText(/Against the computer/)).toBeInTheDocument()
    expect(screen.getByText('provisional')).toBeInTheDocument()
    expect(screen.getByText(/Best win: the 600 bot/)).toBeInTheDocument()
    expect(screen.queryByText(t('duels.record', none))).not.toBeInTheDocument() // no empty duels record
  })

  it('shows both when the member played both', async () => {
    vi.mocked(duelsApi.record).mockResolvedValue({
      wins: 2, draws: 1, losses: 0, versus_me: none, bot: { rating: 1012, provisional: false, best_win: null },
    })
    renderCard()
    expect(await screen.findByText('Elo 1012')).toBeInTheDocument()
    expect(screen.getByText(t('duels.record', { wins: 2, draws: 1, losses: 0 }))).toBeInTheDocument()
    expect(screen.queryByText('provisional')).not.toBeInTheDocument()
    expect(screen.queryByText(/Best win/)).not.toBeInTheDocument()
  })

  it('shows nothing for a member who played neither', async () => {
    vi.mocked(duelsApi.record).mockResolvedValue({ ...none, versus_me: none, bot: null })
    const { container } = renderCard()
    await act(async () => {}) // the load has landed: an empty card, not a pending one
    expect(duelsApi.record).toHaveBeenCalledWith(3)
    expect(container).toBeEmptyDOMElement()
  })
})
