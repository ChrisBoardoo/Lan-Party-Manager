import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSavedGame, loadSavedGame, saveGame } from './savedGame'

// The game kept on the device: read back only when it still reads as a game.
// lib/ runs on node (vite.config.ts): a storage in memory stands in for the browser's.

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
})

describe('savedGame', () => {
  beforeEach(() => store.clear())

  it('keeps a game per member and gives it back', () => {
    saveGame(7, { id: 5, botElo: 600, color: 'black', moves: ['e2e4', 'e7e5', 'e1g1', 'a7a8q'] })
    expect(loadSavedGame(7)).toEqual({ id: 5, botElo: 600, color: 'black', moves: ['e2e4', 'e7e5', 'e1g1', 'a7a8q'] })
    expect(loadSavedGame(8)).toBeNull()
    saveGame(7, { id: 5, botElo: 600, color: 'black', moves: ['e2e4'], end: 'resignation' })
    expect(loadSavedGame(7)?.end).toBe('resignation')
    clearSavedGame(7)
    expect(loadSavedGame(7)).toBeNull()
  })

  it('ignores what does not read as a game', () => {
    const put = (value: unknown) => localStorage.setItem('lpm.chess.bot.7', typeof value === 'string' ? value : JSON.stringify(value))
    const good = { id: 5, botElo: 600, color: 'white', moves: ['e2e4'] }
    for (const bad of [
      'not json',
      { ...good, id: '5' },
      { ...good, color: 'red' },
      { ...good, moves: 'e2e4' },
      { ...good, moves: ['e2e9'] },
      { ...good, moves: ['<script>'] },
      { ...good, moves: Array(1001).fill('e2e4') },
      { ...good, end: 'timeout' },
    ]) {
      put(bad)
      expect(loadSavedGame(7)).toBeNull()
    }
    put(good)
    expect(loadSavedGame(7)).toEqual(good)
  })
})
