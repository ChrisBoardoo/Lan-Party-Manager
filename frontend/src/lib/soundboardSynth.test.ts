// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { SOUNDBOARD_CUES, playSoundboardJingle } from './soundboardSynth'

describe('soundboardSynth', () => {
  it('exposes the 6 curated jingles and handles missing Web Audio gracefully', () => {
    expect(SOUNDBOARD_CUES.map((c) => c.id)).toEqual([
      'airhorn',
      'victory',
      'dinner',
      'letsgo',
      'gg',
      'ready',
    ])
    // jsdom has no AudioContext by default -> returns false without throwing
    expect(playSoundboardJingle('airhorn')).toBe(false)
  })

  it('plays every jingle when AudioContext is available', () => {
    const start = vi.fn()
    const stop = vi.fn()
    class FakeAudioContext {
      state = 'running'
      currentTime = 0
      destination = {}
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          start,
          stop,
        }
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        }
      }
      resume() {
        return Promise.resolve()
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)
    for (const cue of SOUNDBOARD_CUES) {
      expect(playSoundboardJingle(cue.id)).toBe(true)
    }
    expect(start).toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
