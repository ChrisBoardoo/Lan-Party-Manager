// The duel board's sound, synthesised with Web Audio like boosterSound.ts: no
// audio file. Off unless the viewer turns it on (remembered per device). The
// browser allows audio once the page has had a gesture: the switch is one, and
// a move played on the board is another; the opponent's move arriving before
// either stays silent.

const KEY = 'lpm.chess.sound'

let ctx: AudioContext | null = null
let master: GainNode | null = null
// What the switch said in this page, for when localStorage can't keep it.
let memory: boolean | null = null

export function chessSoundOn(): boolean {
  if (memory !== null) return memory
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setChessSound(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // Private mode: the switch holds until the page is left.
  }
  memory = on
  if (on) playChessMove(false)
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !chessSoundOn()) return null
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
      master = ctx.createGain()
      master.gain.value = 0.5
      master.connect(ctx.destination)
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // No gesture yet: this move is silent, the next one after a touch won't be.
      })
    }
    return ctx
  } catch {
    return null
  }
}

/** A wooden "tock" as a piece lands; a lower, fuller one when it takes. */
export function playChessMove(capture: boolean) {
  const ac = audio()
  if (!ac) return
  const t = ac.currentTime
  const out = master!

  const len = 0.09
  const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3
  const click = ac.createBufferSource()
  click.buffer = buf
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = capture ? 900 : 1500
  band.Q.value = 1.2
  click.connect(band)
  band.connect(out)
  click.start(t)

  const body = ac.createOscillator()
  const g = ac.createGain()
  body.type = 'sine'
  body.frequency.setValueAtTime(capture ? 190 : 260, t)
  body.frequency.exponentialRampToValueAtTime(capture ? 80 : 140, t + 0.12)
  g.gain.setValueAtTime(capture ? 0.5 : 0.3, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14)
  body.connect(g)
  g.connect(out)
  body.start(t)
  body.stop(t + 0.16)
}
