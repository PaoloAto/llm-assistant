import { randomUUID } from 'node:crypto'
import type { Controlled } from './experiment.ts'
import { z } from 'zod'
import { RpcError, validate, type Event } from './rpc.ts'
import { decode, identifier, CodexAdapter, type Message, type Signal, type SyntheticTransport } from './protocol.ts'

const link = z.strictObject({
  version: z.literal(1), provider: z.enum(['synthetic-codex', 'codex-rehearsal']),
  conversationId: z.uuid(), threadId: identifier,
})
type Link = z.infer<typeof link>
type State = 'new' | 'opening' | 'idle' | 'reading' | 'busy' | 'disconnected' | 'closed'
type Terminal = 'completed' | 'failed' | 'interrupted' | 'disconnected'
type Reason = 'timeout' | 'invalid_event' | 'request_failed' | 'provider_failed' | 'conflicting_terminal'
  | 'overflow' | 'connection_lost' | 'shutdown'
export type Turn = {
  localId: string
  conversationId: string
  providerId?: string
  status: 'starting' | 'running' | 'cancelRequested' | Terminal
  reason?: Reason
  input: string
  messages: Message[]
  cancelRequested: boolean
}

type Change =
  | { type: 'conversation.created' | 'conversation.resumed' | 'provider.disconnected' }
  | { type: 'turn.started' | 'turn.cancelRequested' | 'unsupported' }
  | { type: 'approval.denied', itemId: string }
  | { type: 'message.started', itemId: string, phase: Message['phase'] }
  | { type: 'message.delta', itemId: string, text: string, phase: Message['phase'] }
  | { type: 'message.completed', itemId: string, text: string, phase: Message['phase'] }
  | { type: 'turn.ended', status: Terminal, reason?: Reason }
export type ConversationEvent = Link & Change & {
  sequence: number, localTurnId?: string, providerTurnId?: string
}

function pending(turn: Turn) {
  return {
    turn, done: Promise.withResolvers<Turn>(), early: [] as Signal[], bytes: 0,
    failureIndicated: false, reconciling: true, interruptSent: false, timer: undefined as NodeJS.Timeout | undefined,
    otherItems: new Set<string>(),
  }
}
type Pending = ReturnType<typeof pending>
const timeoutError = () => new RpcError('REQUEST_TIMEOUT')
const timedOut = (e: unknown) => e instanceof RpcError && e.code === 'REQUEST_TIMEOUT'

// One connection, one logical conversation, one active turn. Only expose copies.
export class Conversation {
  #api: CodexAdapter
  #state: State = 'new'
  #link?: Link
  #turns: Turn[] = []
  #active?: Pending
  #listeners = new Set<(event: ConversationEvent) => void>()
  #sequence = 0
  #dispatching = false
  #outbox: ConversationEvent[] = []
  #timeout: number
  #closing?: Promise<void>
  #abort = new AbortController()

  constructor(port: SyntheticTransport | Controlled, timeout = 30000) {
    if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 300000) throw Error('Invalid timeout')
    this.#timeout = timeout
    this.#api = new CodexAdapter(port)
    port.onEvent = event => this.#receive(event)
    port.onFailure = () => this.#disconnect('connection_lost')
  }

  get snapshot() {
    return structuredClone({ state: this.#state, link: this.#link, turns: this.#turns })
  }

  subscribe(listener: (event: ConversationEvent) => void) {
    if (this.#closing) throw Error('Closed')
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #emit(change: Change, turn?: Turn): void {
    if (!this.#link) return
    const event = Object.freeze({ ...this.#link, ...change, sequence: ++this.#sequence,
      localTurnId: turn?.localId, providerTurnId: turn?.providerId })
    // A subscriber can synchronously cancel or close. Preserve sequence for everyone.
    if (this.#outbox.length >= 64) return this.#disconnect('overflow')
    this.#outbox.push(event)
    if (this.#dispatching) return
    this.#dispatching = true
    try {
      for (const next of this.#outbox) {
        for (const listener of [...this.#listeners]) {
          const detach = () => { this.#listeners.delete(listener) }
          try { Promise.resolve(listener(next)).catch(detach) } catch { detach() }
        }
      }
    } finally {
      this.#outbox.length = 0
      this.#dispatching = false
      if (this.#closing) this.#listeners.clear()
    }
  }

  #require(state: State) {
    if (this.#state !== state) throw Error('Invalid conversation state')
  }

  async #bounded<T>(work: Promise<T>) {
    const { signal } = this.#abort
    const gate = Promise.withResolvers<never>()
    const abort = () => gate.reject(Error('Disconnected'))
    signal.addEventListener('abort', abort)
    if (signal.aborted) abort()
    const timer = setTimeout(() => gate.reject(timeoutError()), this.#timeout)
    try { return await Promise.race([work, gate.promise]) }
    finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
  }

  create() { return this.#open() }
  resume(saved: string) {
    if (typeof saved !== 'string' || saved.length > 1024) throw Error('Invalid metadata')
    let parsed: unknown
    try { parsed = JSON.parse(saved) } catch { throw Error('Invalid metadata') }
    const restored = validate(link, parsed)
    if (restored.provider !== this.#api.provider) throw Error('Provider mismatch')
    return this.#open(restored)
  }

  async #open(saved?: Link) {
    this.#require('new')
    this.#state = 'opening'
    try {
      await this.#bounded(this.#api.initialize())
      this.#require('opening')
      const result = await this.#bounded(this.#api.thread(saved ? 'resume' : 'start', saved?.threadId))
      this.#require('opening')
      const identity: Link = saved ?? { version: 1, provider: this.#api.provider,
        conversationId: randomUUID(), threadId: result.threadId }
      this.#link = identity
      this.#turns = result.turns.map(t => ({ ...t, conversationId: identity.conversationId,
        localId: randomUUID(), cancelRequested: false }))
      this.#state = 'idle'
      this.#emit({ type: saved ? 'conversation.resumed' : 'conversation.created' })
      return this.snapshot
    } catch (error) {
      this.#disconnect('connection_lost')
      throw Error(timedOut(error) ? 'Thread timeout' : saved ? 'Resume failed' : 'Creation failed')
    }
  }

  save() {
    this.#require('idle')
    return JSON.stringify(this.#link!)
  }

  async read() {
    this.#require('idle')
    this.#state = 'reading'
    try {
      const result = await this.#bounded(this.#api.thread('read', this.#link!.threadId))
      this.#require('reading')
      return result
    } catch { throw Error('Read failed') }
    finally { if (this.#state === 'reading') this.#state = 'idle' }
  }

  async send(input: string): Promise<Turn> {
    this.#require('idle')
    if (typeof input !== 'string' || !input.trim() || input.length > 65536) throw Error('Invalid input')
    if (this.#turns.length >= 128) throw Error('History limit')
    const { conversationId, threadId } = this.#link!
    const a = pending({ localId: randomUUID(), conversationId, input, messages: [],
      status: 'starting', cancelRequested: false })
    this.#turns.push(a.turn)
    this.#active = a
    this.#state = 'busy'
    a.timer = setTimeout(() => this.#disconnect('timeout'), this.#timeout)
    void this.#api.start(threadId, input).then(id => {
      if (this.#active !== a) return
      if (this.#turns.some(t => t.providerId === id)) return this.#disconnect('invalid_event')
      a.turn.providerId = id
      if (!a.turn.cancelRequested) a.turn.status = 'running'
      this.#emit({ type: 'turn.started' }, a.turn)
      for (const signal of a.early) {
        if (this.#active !== a) break
        if (signal.turnId === id) this.#apply(a, signal)
      }
      a.early.length = 0
      a.reconciling = false
      if (this.#active === a && a.turn.cancelRequested) this.#interrupt(a)
    }).catch(error => {
      if (this.#active === a) this.#disconnect(timedOut(error) ? 'timeout' : 'request_failed')
    })
    return a.done.promise
  }

  cancel() {
    const a = this.#active
    if (!a || a.turn.cancelRequested) return false
    a.turn.cancelRequested = true
    a.turn.status = 'cancelRequested'
    this.#emit({ type: 'turn.cancelRequested' }, a.turn)
    if (a.turn.providerId && this.#active === a) this.#interrupt(a)
    return true
  }

  #interrupt(a: Pending) {
    if (a.reconciling || a.interruptSent) return
    a.interruptSent = true
    void this.#api.interrupt(this.#link!.threadId, a.turn.providerId!).catch(error => {
      if (this.#active === a) this.#disconnect(timedOut(error) ? 'timeout' : 'request_failed')
    })
  }

  #receive(event: Event) {
    const a = this.#active
    if (!a) return
    try {
      const s = decode(event, this.#link!.threadId, a.turn.providerId)
      if (!s) return
      if (!a.turn.providerId) {
        // Earlier local and resumed turns are terminal. Keep the independent
        // start-response reuse check even when all their late events are ignored.
        if (this.#turns.some(t => t.providerId === s.turnId)) return
        a.bytes += Buffer.byteLength(JSON.stringify(s))
        if (a.early.length >= 64 || a.bytes > 262144) return this.#disconnect('overflow')
        a.early.push(s)
      } else if (s.turnId === a.turn.providerId) this.#apply(a, s)
    } catch { this.#disconnect('invalid_event') }
  }

  #apply(a: Pending, s: Signal) {
    switch (s.kind) {
      case 'lifecycle':
        if (s.status === 'inProgress') return
        for (const item of s.items) {
          if (this.#active !== a) return
          this.#item(a, item, true)
        }
        if (s.status === 'completed') {
          // Preserve terminal items but never certify contradictory success.
          if (a.failureIndicated) return this.#disconnect('conflicting_terminal')
          for (const m of a.turn.messages) if (!m.complete) this.#complete(a, m)
        }
        this.#finish(a, s.status, s.status === 'failed' ? 'provider_failed' : undefined)
        return
      case 'delta': {
        const m = this.#message(a, s.itemId)
        if (!m || m.complete || this.#active !== a) return
        if (m.text.length + s.delta.length > 65536) return this.#disconnect('overflow')
        m.text += s.delta
        this.#emit({ type: 'message.delta', itemId: m.id, text: s.delta, phase: m.phase }, a.turn)
        return
      }
      case 'item': return this.#item(a, s.item, s.complete)
      case 'invalid': return this.#disconnect('invalid_event')
      case 'unsupported': return this.#emit({ type: 'unsupported' }, a.turn)
      case 'denied': return this.#emit({ type: 'approval.denied', itemId: s.itemId }, a.turn)
      case 'error':
        // Only turn/completed carries the final status and terminal items.
        // Neither duplicate errors nor retry notices reset the deadline.
        if (!s.retrying) a.failureIndicated = true
        return
      default: s satisfies never
    }
  }

  #item(a: Pending, item: Extract<Signal, { kind: 'item' }>['item'], complete: boolean) {
    if (item.type !== 'agentMessage') {
      if (a.turn.messages.some(m => m.id === item.id)) return this.#disconnect('invalid_event')
      a.otherItems.add(item.id)
      if (a.otherItems.size > 128) return this.#disconnect('overflow')
      if (item.type === 'unsupported') this.#emit({ type: 'unsupported' }, a.turn)
      return
    }
    const m = this.#message(a, item.id, item.phase)
    if (!m || m.complete || this.#active !== a) return
    m.phase = item.phase ?? m.phase
    if (complete || !m.text) m.text = item.text
    if (complete) this.#complete(a, m)
  }

  #message(a: Pending, id: string, phase: Message['phase'] = null) {
    if (a.otherItems.has(id)) return
    const existing = a.turn.messages.find(m => m.id === id)
    if (existing) return existing
    if (a.turn.messages.length >= 128) { this.#disconnect('overflow'); return }
    const message: Message = { id, text: '', complete: false, phase }
    a.turn.messages.push(message)
    this.#emit({ type: 'message.started', itemId: id, phase }, a.turn)
    return message
  }

  #complete(a: Pending, message: Message) {
    if (this.#active !== a) return
    message.complete = true
    this.#emit({ type: 'message.completed', itemId: message.id, text: message.text, phase: message.phase }, a.turn)
  }

  #finish(a: Pending, status: Terminal, reason?: Reason) {
    if (this.#active !== a) return
    clearTimeout(a.timer)
    a.early.length = 0
    this.#active = undefined
    if (this.#state === 'busy') this.#state = 'idle'
    a.turn.status = status
    a.turn.reason = reason
    a.done.resolve(structuredClone(a.turn))
    this.#emit({ type: 'turn.ended', status, reason }, a.turn)
  }

  #disconnect(reason: Reason) {
    if (this.#closing) return
    this.#state = reason === 'shutdown' ? 'closed' : 'disconnected'
    const port = this.#api.port
    port.onEvent = port.onFailure = undefined
    this.#abort.abort()
    this.#closing = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RpcError('SHUTDOWN_TIMEOUT')), 6000)
      Promise.resolve().then(() => port.stop()).then(resolve, () => reject(Error('Shutdown failed')))
        .finally(() => clearTimeout(timer))
    })
    void this.#closing.catch(() => {})
    if (this.#active) {
      const disconnected = reason === 'connection_lost' || reason === 'shutdown'
      this.#finish(this.#active, disconnected ? 'disconnected' : 'failed', reason)
    }
    if (reason !== 'shutdown') this.#emit({ type: 'provider.disconnected' })
    if (!this.#dispatching) this.#listeners.clear()
  }

  close() {
    this.#disconnect('shutdown')
    return this.#closing!
  }
}
