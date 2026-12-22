import { create, send, cancel, Problem, event, type Change } from '@jarvis/contracts'
import type { Store } from '@jarvis/database'
import type { Registry, Executor } from '@jarvis/providers'

type Link = ReturnType<Store['begin']>
type Active = { link: Link; controller: AbortController; task: Promise<void> }
export class Conversations {
  private db: Store
  private registry: Registry
  private publish: (change: Change) => void
  private active = new Map<string, Active>()
  private closing = false
  private fail: () => void
  constructor(db: Store, registry: Registry, publish: (change: Change) => void, fail: () => void) {
    this.fail = fail
    this.db = db
    this.registry = registry
    this.publish = (change) => publish(event.parse(change))
  }
  create(input: unknown) {
    const data = create.parse(input)
    this.registry.executor(data.provider)
    const row = this.db.create(data)
    this.publish({ type: 'conversation.created', conversationId: row.id })
    return row
  }
  send(key: string, input: unknown) {
    const data = send.parse(input)
    if (this.closing || this.active.size >= 8) throw new Problem('BUSY')
    const executor = this.registry.executor(this.db.get(key).provider)
    const link = this.db.begin(key, data)
    const controller = new AbortController()
    const task = Promise.resolve().then(() => this.run(executor, link, data.content, controller.signal))
    void task.catch(this.fail)
    this.active.set(key, { controller, link, task })
    this.publish({ type: 'turn.started', ...link })
    this.publish({ type: 'conversation.updated', conversationId: key })
    return this.db.get(key)
  }
  private async run(executor: Executor, link: Link, content: string, signal: AbortSignal) {
    const { conversationId: key, turnId } = link
    let offset = 0
    let terminal: 'completed' | 'cancelled' | 'failed' = 'completed'
    let reason: 'user' | 'shutdown' | 'internal' | 'simulation' | null = null
    try {
      for await (const text of executor.stream({ conversationId: key, turnId, content }, signal)) {
        signal.throwIfAborted()
        if (offset + text.length > 8192) throw new Error()
        this.db.append(key, turnId, text)
        this.publish({ type: 'message.delta', ...link, text, offset })
        offset += text.length
      }
      signal.throwIfAborted()
      if (!offset) throw new Error()
    } catch (error) {
      terminal = signal.aborted ? 'cancelled' : 'failed'
      reason = signal.aborted
        ? this.closing
          ? 'shutdown'
          : 'user'
        : error instanceof Problem
          ? 'simulation'
          : 'internal'
    }
    try {
      this.db.finish(key, turnId, terminal, reason)
      if (terminal === 'completed') this.publish({ type: 'message.completed', ...link })
      this.publish({ type: `turn.${terminal}`, ...link })
      this.publish({ type: 'conversation.updated', conversationId: key })
    } finally {
      this.active.delete(key)
    }
  }
  async cancel(key: string, input: unknown) {
    const { turnId } = cancel.parse(input)
    const active = this.active.get(key)
    if (!active || active.link.turnId !== turnId) throw new Problem('BUSY')
    active.controller.abort()
    await active.task
    return this.db.get(key)
  }
  async close() {
    this.closing = true
    const tasks = Array.from(this.active.values())
    for (const entry of tasks) entry.controller.abort()
    await Promise.allSettled(tasks.map((entry) => entry.task))
  }
}
