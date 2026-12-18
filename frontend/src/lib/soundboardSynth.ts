/** Pure Web Audio API jingle synthesizer for the Kiosk Soundboard (1.7.0 Lot 4.1).
 *
 * Zero external audio assets, 100% offline, instant playback on Chrome/Safari/Edge.
 * Browsers require one user gesture on the Kiosk tab to unlock AudioContext.
 */

export type SoundboardId = 'airhorn' | 'victory' | 'dinner' | 'letsgo' | 'gg' | 'ready'

export interface SoundboardCue {
  id: SoundboardId
  emoji: string
}

export const SOUNDBOARD_CUES: readonly SoundboardCue[] = [
  { id: 'airhorn', emoji: '📯' },
  { id: 'victory', emoji: '🏆' },
  { id: 'dinner', emoji: '🍕' },
  { id: 'letsgo', emoji: '⚡' },
  { id: 'gg', emoji: '💀' },
  { id: 'ready', emoji: '🚨' },
] as const

let sharedCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new Ctor()
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {})
  }
  return sharedCtx
}

/** Call once from a click handler on the Kiosk screen to unlock Web Audio. */
export function unlockSoundboardAudio(): boolean {
  const ctx = getAudioContext()
  return !!ctx
}

function tone(
  ctx: AudioContext,
  freq: number,
  start: number,
  duration: number,
  type: OscillatorType,
  gainPeak = 0.22,
  endFreq?: number,
) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration)
  }
  gain.gain.setValueAtTime(0.001, start)
  gain.gain.linearRampToValueAtTime(gainPeak, start + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

export function playSoundboardJingle(id: SoundboardId): boolean {
  const ctx = getAudioContext()
  if (!ctx) return false
  const t = ctx.currentTime + 0.01

  switch (id) {
    case 'airhorn':
      // Classic triple-blast detuned sawtooth airhorn
      for (const offset of [0, 0.2, 0.4]) {
        const dur = offset === 0.4 ? 0.55 : 0.16
        tone(ctx, 415, t + offset, dur, 'sawtooth', 0.14)
        tone(ctx, 422, t + offset, dur, 'sawtooth', 0.12)
        tone(ctx, 554, t + offset, dur, 'sawtooth', 0.1)
      }
      return true

    case 'victory':
      // Bright heroic major arpeggio fanfare
      tone(ctx, 523.25, t, 0.16, 'triangle', 0.22)
      tone(ctx, 659.25, t + 0.14, 0.16, 'triangle', 0.22)
      tone(ctx, 783.99, t + 0.28, 0.18, 'triangle', 0.24)
      tone(ctx, 1046.5, t + 0.44, 0.55, 'sawtooth', 0.14)
      tone(ctx, 1046.5, t + 0.44, 0.55, 'triangle', 0.22)
      return true

    case 'dinner':
      // Warm 3-chime service bell ("À table !")
      tone(ctx, 880, t, 0.45, 'sine', 0.24)
      tone(ctx, 1760, t, 0.25, 'sine', 0.08)
      tone(ctx, 1108.73, t + 0.22, 0.55, 'sine', 0.24)
      tone(ctx, 1318.51, t + 0.44, 0.75, 'sine', 0.26)
      return true

    case 'letsgo':
      // Synthwave riser + punchy drop
      tone(ctx, 220, t, 0.35, 'sawtooth', 0.14, 660)
      tone(ctx, 110, t + 0.36, 0.45, 'square', 0.18, 55)
      tone(ctx, 440, t + 0.36, 0.35, 'sawtooth', 0.15)
      tone(ctx, 659.25, t + 0.36, 0.35, 'triangle', 0.16)
      return true

    case 'gg':
      // Classic descending sad trombone ("wah wah wah waaaah")
      tone(ctx, 311.13, t, 0.24, 'sawtooth', 0.14)
      tone(ctx, 293.66, t + 0.25, 0.24, 'sawtooth', 0.14)
      tone(ctx, 277.18, t + 0.5, 0.24, 'sawtooth', 0.14)
      tone(ctx, 261.63, t + 0.75, 0.65, 'sawtooth', 0.15, 240)
      return true

    case 'ready':
      // Crisp esports tournament ready double-ping
      tone(ctx, 740, t, 0.12, 'square', 0.14)
      tone(ctx, 987.77, t + 0.14, 0.16, 'square', 0.16)
      tone(ctx, 1479.98, t + 0.32, 0.38, 'triangle', 0.24)
      return true

    default:
      return false
  }
}

/** Synthesize a crisp dual-click camera shutter for Flash LAN photo drops. */
export function playCameraShutter(): boolean {
  const ctx = getAudioContext()
  if (!ctx) return false
  const t = ctx.currentTime + 0.01
  const dur = 0.045
  const bufSize = Math.floor(ctx.sampleRate * dur)
  const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < bufSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.28))
  }
  const src = ctx.createBufferSource()
  src.buffer = buf
  const filter = ctx.createBiquadFilter()
  filter.type = 'highpass'
  filter.frequency.setValueAtTime(1800, t)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.28, t)
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur)
  src.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  src.start(t)
  // Soft mechanical mirror snap right after
  tone(ctx, 180, t + 0.045, 0.04, 'triangle', 0.16, 95)
  return true
}
