import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, act, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../i18n'
import { ToastProvider } from './ToastContext'
import { ActivityFeedProvider } from './ActivityFeedContext'
import { useActivityFeed } from '../hooks/useActivityFeed'
import { MockWebSocket, liveSockets } from '../test/mockWebSocket'
import { trophiesApi } from '../lib/api'
import Dashboard from '../pages/Dashboard'
import TrophyVoteModal from '../components/trophies/TrophyVoteModal'
import type { ActivityLogEntry } from '../types'

// F-6 of the 2026-10-20 review: the Hub and the trophy vote modal (mounted in
// every page's layout) each opened their own /api/activity/ws — two sockets
// per tab, each a query every 2 s on the Pi. They now share the provider's.

const auth = vi.hoisted(() => ({ user: { id: 1, username: 'founder', role: 'user' } as { id: number; username: string; role: string } | null }))

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: auth.user, isAdmin: false, isTreasurer: false }),
}))
vi.mock('./AppConfigContext', () => ({
  useAppConfig: () => ({ currency: '€', trophiesEnabled: true, configLoaded: true }),
}))
vi.mock('./UpcomingEventContext', () => ({
  useUpcomingEvent: () => ({ nextEvent: null, chatEvent: null, refreshUpcomingEvent: async () => {} }),
}))
vi.mock('../lib/api', () => ({
  usersApi: { getAll: vi.fn(async () => []), getHubLayout: vi.fn(async () => null) },
  tournamentsApi: { getAll: vi.fn(async () => []), getHallOfFame: vi.fn(async () => []) },
  activityApi: { getAll: vi.fn(async () => []), react: vi.fn() },
  mediaApi: { getRecent: vi.fn(async () => []) },
  expensesApi: { getProRata: vi.fn(async () => ({ total_expenses: 0 })) },
  miniGamesApi: { listGames: vi.fn(async () => []) },
  xpApi: { crew: vi.fn(async () => []) },
  trophiesApi: { ballot: vi.fn(async () => null), editions: vi.fn(async () => []) },
}))

const entry = (id: number, action: string, description: string) =>
  ({ id, user_id: 2, action, entity_type: null, entity_id: null, description, created_at: '2026-11-11T20:00:00', user: { id: 2, username: 'Kiwi' }, media: null, reactions: [], reaction_total: 0 }) as unknown as ActivityLogEntry

const activitySockets = () => liveSockets('/api/activity/ws')

beforeEach(async () => {
  await i18n.changeLanguage('en')
  MockWebSocket.instances = []
  vi.stubGlobal('WebSocket', MockWebSocket)
  localStorage.setItem('token', 'test-token')
  auth.user = { id: 1, username: 'founder', role: 'user' }
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('ActivityFeedProvider: one activity socket per tab', () => {
  it('opens a single socket for the Hub and the trophy vote modal together, and feeds both', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <ActivityFeedProvider>
            <Dashboard />
            <TrophyVoteModal />
          </ActivityFeedProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
    // The Hub subscribes once its first load is done; the modal right away.
    await waitFor(() => expect(trophiesApi.ballot).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    await act(async () => {})
    expect(activitySockets()).toHaveLength(1)
    expect(MockWebSocket.instances.filter((s) => s.url.includes('/api/activity/ws'))).toHaveLength(1)

    // One frame reaches both: the Hub lists the entry, the modal re-reads the ballot.
    const ballotCalls = vi.mocked(trophiesApi.ballot).mock.calls.length
    act(() => activitySockets()[0].open())
    act(() => activitySockets()[0].emitMessage({ type: 'activity', items: [entry(7, 'trophy_vote_open', 'votes are open')] }))
    await waitFor(() => expect(vi.mocked(trophiesApi.ballot).mock.calls.length).toBeGreaterThan(ballotCalls))
    expect(await screen.findByText(/Trophy votes are open/)).toBeInTheDocument()
    expect(MockWebSocket.instances.filter((s) => s.url.includes('/api/activity/ws'))).toHaveLength(1)
  })
})

function Listener({ onItems }: { onItems: (items: ActivityLogEntry[]) => void }) {
  useActivityFeed(true, onItems)
  return null
}

function Harness({ initial }: { initial: number }) {
  const [count, setCount] = useState(initial)
  const [seen, setSeen] = useState<number[]>([])
  return (
    <>
      <button onClick={() => setCount((c) => c + 1)}>more</button>
      <button onClick={() => setCount((c) => c - 1)}>fewer</button>
      <output>{seen.join(',')}</output>
      {Array.from({ length: count }, (_, i) => (
        <Listener key={i} onItems={(items) => setSeen((prev) => [...prev, ...items.map((it) => it.id)])} />
      ))}
    </>
  )
}

describe('ActivityFeedProvider: subscribers and session', () => {
  it('opens no socket while nobody listens, and closes it when the last listener goes', () => {
    render(<ActivityFeedProvider><Harness initial={0} /></ActivityFeedProvider>)
    expect(MockWebSocket.instances).toHaveLength(0)

    act(() => screen.getByText('more').click())
    act(() => screen.getByText('more').click())
    act(() => screen.getByText('more').click())
    expect(activitySockets()).toHaveLength(1)

    act(() => screen.getByText('fewer').click())
    act(() => screen.getByText('fewer').click())
    expect(activitySockets()).toHaveLength(1)
    act(() => screen.getByText('fewer').click())
    expect(activitySockets()).toHaveLength(0)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('hands each batch to every listener, newest first', () => {
    render(<ActivityFeedProvider><Harness initial={2} /></ActivityFeedProvider>)
    act(() => activitySockets()[0].open())
    act(() => activitySockets()[0].emitMessage({ type: 'activity', items: [entry(1, 'x', 'a'), entry(2, 'x', 'b')] }))
    expect(screen.getByRole('status').textContent).toBe('2,1,2,1')
  })

  it('opens nothing without a session', () => {
    auth.user = null
    render(<ActivityFeedProvider><Harness initial={2} /></ActivityFeedProvider>)
    expect(MockWebSocket.instances).toHaveLength(0)
  })
})
