import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { AuthProvider, useAuth } from './AuthContext'

// F-20 of the 2026-11-29 review: the start-up refresh dropped the stored
// token on any failure. A member who opened the app while the Pi restarted
// (a 502), with the Wi-Fi gone, or behind a 429 had to type their password
// again. Only a 401 may sign them out now.

const api = vi.hoisted(() => ({ refresh: vi.fn() }))
const desktop = vi.hoisted(() => ({ login: vi.fn() }))

vi.mock('../lib/api', () => ({
  authApi: { refresh: api.refresh, login: vi.fn(), register: vi.fn(), me: vi.fn() },
}))
vi.mock('../lib/desktopBridge', () => ({ notifyDesktopLogin: desktop.login, notifyDesktopLogout: vi.fn() }))
vi.mock('../lib/push', () => ({ releasePushOnLogout: vi.fn(async () => {}) }))

const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig
const httpError = (status: number) =>
  new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, null, {
    status, statusText: '', headers: {}, config, data: {},
  } as AxiosResponse)
const networkError = () => new AxiosError('Network Error', 'ERR_NETWORK', config)
const refreshed = { access_token: 'fresh-token', token_type: 'bearer', user: { id: 1, username: 'Kiwi', role: 'user' } }

function Probe() {
  const { user, isLoading, sessionError, retrySession } = useAuth()
  const state = isLoading ? 'loading' : user ? `user:${user.username}` : sessionError ? 'unreachable' : 'signed-out'
  return (
    <>
      <span data-testid="state">{state}</span>
      <button type="button" onClick={retrySession}>retry</button>
    </>
  )
}

const renderAuth = () => render(<AuthProvider><Probe /></AuthProvider>)
const state = () => screen.getByTestId('state').textContent

beforeEach(() => {
  api.refresh.mockReset()
  desktop.login.mockReset()
  localStorage.clear()
  localStorage.setItem('token', 'stored-token')
})

describe('the start-up session check', () => {
  it.each([
    ['no network', networkError()],
    ['a 502 while the Pi restarts', httpError(502)],
    ['a 500', httpError(500)],
    ['a 429', httpError(429)],
  ])('keeps the token on %s and says the server is unreachable', async (_, error) => {
    api.refresh.mockRejectedValue(error)
    renderAuth()
    await waitFor(() => expect(state()).toBe('unreachable'))
    expect(localStorage.getItem('token')).toBe('stored-token')
  })

  it('signs out on a 401, the token being dead', async () => {
    api.refresh.mockRejectedValue(httpError(401))
    renderAuth()
    await waitFor(() => expect(state()).toBe('signed-out'))
    expect(localStorage.getItem('token')).toBeNull()
  })

  it('signs in with the fresh token once a retry gets through', async () => {
    api.refresh.mockRejectedValueOnce(httpError(502)).mockResolvedValue(refreshed)
    renderAuth()
    await waitFor(() => expect(state()).toBe('unreachable'))
    fireEvent.click(screen.getByText('retry'))
    await waitFor(() => expect(state()).toBe('user:Kiwi'))
    expect(localStorage.getItem('token')).toBe('fresh-token')
    expect(desktop.login).toHaveBeenCalledWith('fresh-token')
  })

  it('tries again by itself when the network comes back', async () => {
    api.refresh.mockRejectedValueOnce(networkError()).mockResolvedValue(refreshed)
    renderAuth()
    await waitFor(() => expect(state()).toBe('unreachable'))
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(state()).toBe('user:Kiwi'))
  })

  it('asks nothing of the server without a stored token', async () => {
    localStorage.clear()
    renderAuth()
    await waitFor(() => expect(state()).toBe('signed-out'))
    expect(api.refresh).not.toHaveBeenCalled()
  })
})
