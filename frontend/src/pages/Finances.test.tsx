import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import Finances from './Finances'
import { expensesApi, eventsApi, usersApi } from '../lib/api'

// The expenses tab listed every expense ever, under a total that added up
// every LAN: a new edition opened on the last one's receipts. It now follows
// the event in the picker, like the pro-rata tab.

vi.mock('../lib/api', () => ({
  expensesApi: {
    getAll: vi.fn(), getProRata: vi.fn(), getUnassignedCount: vi.fn(),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  },
  eventsApi: { getAll: vi.fn() },
  usersApi: { getAll: vi.fn() },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'admin' }, isTreasurer: true }),
}))
vi.mock('../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ currency: '€' }),
}))

const member = { id: 1, username: 'alfred' }
const expense = (id: number, description: string, amount: number, event_id: number | null) => ({
  id, description, amount, event_id, category: 'general', date: '2026-10-18',
  created_by: 1, paid_by: 1, created_at: '2026-10-18T10:00:00', creator: member, payer: member,
})
const prorata = (event_id: number, event_title: string) => ({
  total_expenses: 0, event_id, event_title, event_start: '2027-03-01', event_end: '2027-03-05',
  total_nights: 0, total_person_nights: 0, shares: [], settlements: [],
})

describe('Finances: the expenses follow the event in the picker', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(expensesApi.getAll).mockResolvedValue([
      expense(1, 'Tireuse', 168, 1),
      expense(2, 'Pizzas', 50, 2),
      expense(3, 'Rallonges', 12, null),
    ] as never)
    vi.mocked(eventsApi.getAll).mockResolvedValue([
      { id: 1, title: 'LAN octobre 2026' }, { id: 2, title: 'LAN mars 2027' },
    ] as never)
    vi.mocked(usersApi.getAll).mockResolvedValue([member] as never)
    vi.mocked(expensesApi.getUnassignedCount).mockResolvedValue(1)
    vi.mocked(expensesApi.getProRata).mockImplementation(async (id?: number) =>
      (id === 1 ? prorata(1, 'LAN octobre 2026') : prorata(2, 'LAN mars 2027')) as never)
  })

  it('opens on the server-picked event, without the previous LAN, and switches with the picker', async () => {
    render(<ToastProvider><Finances /></ToastProvider>)

    expect((await screen.findAllByText('Pizzas')).length).toBeGreaterThan(0)
    expect(screen.queryAllByText('Tireuse')).toHaveLength(0)
    expect(screen.getAllByText(/^50\.00/).length).toBeGreaterThan(0)  // March's total only

    // Untagged expenses stay findable, in their own section.
    const untaggedTitle = screen.getByText(/not counted in any split/i, { selector: 'p.mb-3' })
    expect(within(untaggedTitle.parentElement!).getAllByText('Rallonges').length).toBeGreaterThan(0)

    await userEvent.setup().selectOptions(screen.getByLabelText('Event'), '1')
    expect((await screen.findAllByText('Tireuse')).length).toBeGreaterThan(0)
    expect(screen.queryAllByText('Pizzas')).toHaveLength(0)
    expect(expensesApi.getProRata).toHaveBeenLastCalledWith(1)
  })
})
