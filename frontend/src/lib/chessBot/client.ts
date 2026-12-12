// The page's side of bot.worker.ts: one Worker per game screen, one question at
// a time, terminated when the screen closes. A reply to a question the page no
// longer waits for is dropped; a worker that never answers is given up on.

import type { BotReply, BotRequest } from './bot.worker'
import type { Choice } from './engine'

/** The worker stops its own search at 2.5 s; this only catches a dead worker. */
const ANSWER_TIMEOUT_MS = 20_000

export interface BotClient {
  /** The bot's move after `moves` (UCI, from the start), at `elo`. */
  ask(moves: string[], elo: number): Promise<Choice>
  /** Ends the worker; a question still waiting is rejected. */
  dispose(): void
}

export function createBotClient(): BotClient {
  let worker: Worker | null = null
  let failed: Error | null = null
  let lastId = 0
  let waiting: { id: number; resolve: (c: Choice) => void; reject: (e: Error) => void; timer: number } | null = null

  const settle = (error: Error | null, choice?: Choice) => {
    const w = waiting
    if (!w) return
    waiting = null
    window.clearTimeout(w.timer)
    if (error) w.reject(error)
    else w.resolve(choice!)
  }

  const start = (): Worker => {
    const w = new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<BotReply>) => {
      if (!waiting || e.data.id !== waiting.id) return
      if ('error' in e.data) settle(new Error(e.data.error))
      else settle(null, e.data.choice)
    }
    // The script didn't load (or crashed outside a search): no answer will come.
    w.onerror = (e) => {
      e.preventDefault()
      failed = new Error(e.message || 'The computer could not start')
      settle(failed)
    }
    return w
  }

  return {
    ask(moves, elo) {
      if (failed) return Promise.reject(failed)
      settle(new Error('Superseded'))
      try {
        worker ??= start()
      } catch (e) {
        failed = e instanceof Error ? e : new Error(String(e))
        return Promise.reject(failed)
      }
      const id = ++lastId
      return new Promise<Choice>((resolve, reject) => {
        const timer = window.setTimeout(() => settle(new Error('The computer did not answer')), ANSWER_TIMEOUT_MS)
        waiting = { id, resolve, reject, timer }
        const request: BotRequest = { id, moves, elo }
        worker!.postMessage(request)
      })
    },
    dispose() {
      settle(new Error('Closed'))
      worker?.terminate()
      worker = null
    },
  }
}
