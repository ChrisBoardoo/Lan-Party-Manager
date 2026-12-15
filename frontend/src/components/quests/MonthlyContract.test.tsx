import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MonthlyContract from './MonthlyContract'
import { ToastProvider } from '../../contexts/ToastContext'

const currentMock = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}))

vi.mock('../../contexts/AppConfigContext', () => ({
  useAppConfig: () => ({ questsEnabled: true }),
}))

vi.mock('../../lib/api', () => ({
  questsApi: { current: () => currentMock() },
}))

const baseContract = {
  month: '2026-12',
  days_left: 10,
  required: 2,
  xp: 100,
  done: true,
  objectives: [
    { code: 'chat_days', target: 3, progress: 3, done: true },
    { code: 'rsvp_next', target: 1, progress: 1, done: true },
  ],
}

describe('MonthlyContract', () => {
  beforeEach(() => {
    localStorage.clear()
    currentMock.mockReset()
  })

  it('auto-collapses into a compact bar when completed and expands on click', async () => {
    currentMock.mockResolvedValue(baseContract)
    render(
      <MemoryRouter>
        <ToastProvider>
          <MonthlyContract />
        </ToastProvider>
      </MemoryRouter>,
    )

    // Compact mode by default when done
    const expandBtn = await screen.findByText('quests.expand')
    expect(expandBtn).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()

    // Clicking expand reveals the full objective list
    fireEvent.click(expandBtn)
    expect(screen.getByRole('list')).toBeInTheDocument()
    expect(screen.getByText('quests.collapse')).toBeInTheDocument()
  })

  it('starts expanded while in progress and can be collapsed manually', async () => {
    currentMock.mockResolvedValue({ ...baseContract, done: false })
    render(
      <MemoryRouter>
        <ToastProvider>
          <MonthlyContract />
        </ToastProvider>
      </MemoryRouter>,
    )

    const collapseBtn = await screen.findByText('quests.collapse')
    expect(screen.getByRole('list')).toBeInTheDocument()

    fireEvent.click(collapseBtn)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByText('quests.expand')).toBeInTheDocument()
  })
})
