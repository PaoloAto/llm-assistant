import { Worker } from 'node:worker_threads'
export { EvidenceScope } from './readiness.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { providers, observation, Problem, type Observation } from '@jarvis/contracts'

export function unknown(): Observation {
  return {
    installed: 'unknown',
    version: null,
    auth: 'unknown',
    plan: 'unknown',
    route: 'UNKNOWN',
    models: null,
    ordinaryUsage: null,
    diagnostic: 'unavailable',
  }
}

function discover(signal: AbortSignal) {
  return new Promise<Observation>((resolve) => {
    const worker = new Worker(new URL('./diagnose.ts', import.meta.url))
    let result = unknown()
    const stop = () => worker.postMessage('stop')
    signal.addEventListener('abort', stop, { once: true })
    worker.once('message', (value) => {
      result = observation.safeParse(value).data ?? unknown()
    })
    worker.once('error', () => {
      result = unknown()
    })
    worker.once('exit', (code) => {
      signal.removeEventListener('abort', stop)
      resolve(code === 0 ? result : unknown())
    })
  })
}

export interface Executor {
  stream(
    input: { conversationId: string; turnId: string; content: string },
    signal: AbortSignal,
  ): AsyncIterable<string>
}
const mock: Executor = {
  async *stream({ content }, signal) {
    const answer =
      content === '/fail'
        ? 'Simulating a failed response…'
        : 'This is a local simulation. I received your message and saved it in this conversation. You wrote “' +
          content +
          '”'
    // Split by code point so a partial response never ends inside a surrogate pair.
    const chunks = Array.from(answer)
    const size = Math.max(6, Math.ceil(chunks.length / 40))
    for (let i = 0; i < chunks.length; i += size) {
      await delay(110, undefined, { signal })
      yield chunks.slice(i, i + size).join('')
    }
    if (content === '/fail') throw new Problem('UNAVAILABLE')
  },
}

export class Registry {
  private current = unknown()
  private inspect: (signal: AbortSignal) => Promise<Observation>
  private active?: Promise<void>
  private controller = new AbortController()
  private next = 0
  constructor(inspect = discover) {
    this.inspect = inspect
  }
  executor(provider: string): Executor {
    if (provider !== 'mock') throw new Problem('ACCESS_DENIED')
    return mock
  }
  list() {
    return providers.parse([
      { id: 'mock', name: 'Mock', execution: 'enabled', stream: true, cancel: true },
      {
        id: 'codex',
        name: 'OpenAI Codex',
        execution: 'blocked',
        billing: 'unverified',
        observation: this.current,
      },
      { id: 'google', name: 'Antigravity / Gemini', execution: 'planned' },
      { id: 'claude', name: 'Claude', execution: 'planned' },
    ])
  }
  refresh(changed: () => void) {
    if (this.active || Date.now() < this.next || this.controller.signal.aborted)
      throw new Problem('BUSY')
    this.current = { ...unknown(), diagnostic: 'checking' }
    this.active = Promise.resolve()
      .then(() => (this.controller.signal.aborted ? unknown() : this.inspect(this.controller.signal)))
      .then((value) => {
        this.current = this.controller.signal.aborted ? unknown() : observation.parse(value)
      })
      .catch(() => {
        this.current = unknown()
      })
      .finally(() => {
        this.active = undefined
        this.next = Date.now() + 2000
        changed()
      })
    changed()
    return this.active
  }
  async close() {
    this.controller.abort()
    await this.active
  }
}
