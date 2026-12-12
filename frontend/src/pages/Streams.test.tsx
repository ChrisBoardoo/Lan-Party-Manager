import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import { ToastProvider } from '../contexts/ToastContext'
import Streams from './Streams'
import { streamsApi } from '../lib/api'

// A page whose backend doesn't answer (the Pi rebooting mid-LAN) used to sit
// on its skeleton for ever (F-1 of the 2026-10-20 review). With useLoad it
// says so and offers a retry that actually refetches.

const auth = vi.hoisted(() => ({ user: { id: 1, role: 'user' }, isAdmin: false }))

vi.mock('../lib/api', () => ({
  streamsApi: { getAll: vi.fn(), getLiveStatus: vi.fn(), create: vi.fn(), update: vi.fn() },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => auth,
}))

describe('Streams: a dead backend ends the skeleton with a message and a retry', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.mocked(streamsApi.getAll).mockReset()
    vi.mocked(streamsApi.getLiveStatus).mockResolvedValue({})
  })

  it('shows the network sentence, then recovers on retry', async () => {
    vi.mocked(streamsApi.getAll)
      .mockRejectedValueOnce({ isAxiosError: true, message: 'Network Error' })
      .mockResolvedValueOnce([])
    render(<ToastProvider><Streams /></ToastProvider>)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/server isn't answering/)
    expect(document.querySelector('.animate-pulse')).toBeNull()  // the skeleton is gone

    await userEvent.setup().click(screen.getByRole('button', { name: /retry/i }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(streamsApi.getAll).toHaveBeenCalledTimes(2)
  })
})

// F-22 of the 2026-11-29 review: a refused save closed nothing and said
// nothing. It now says why, and the modal keeps what was typed.
describe('Streams: a refused save says why', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    auth.isAdmin = true
    auth.user = { id: 1, role: 'admin' }
    vi.mocked(streamsApi.getAll).mockReset().mockResolvedValue([])
    vi.mocked(streamsApi.getLiveStatus).mockResolvedValue({})
    vi.mocked(streamsApi.create).mockReset()
  })

  it('keeps the modal open with the server sentence in a toast', async () => {
    vi.mocked(streamsApi.create).mockRejectedValue({
      isAxiosError: true, response: { status: 409, data: { detail: 'This channel is already listed' } },
    })
    const user = userEvent.setup()
    render(<ToastProvider><Streams /></ToastProvider>)

    await user.click(await screen.findByRole('button', { name: /add stream/i }))
    const channel = document.querySelector<HTMLInputElement>('input[name="channel_name"]')!
    await user.type(channel, 'kiwi_tv')
    const submit = screen.getAllByRole('button', { name: /add stream/i }).find((b) => b.getAttribute('type') === 'submit')!
    await user.click(submit)

    expect(await screen.findByText('This channel is already listed')).toBeInTheDocument()
    expect(document.querySelector<HTMLInputElement>('input[name="channel_name"]')?.value).toBe('kiwi_tv')
    expect(streamsApi.getAll).toHaveBeenCalledTimes(1)  // no reload: nothing was saved
  })
})
