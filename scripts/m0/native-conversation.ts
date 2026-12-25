import { readdirSync, realpathSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { profileMonitor } from './activation.ts'
import { openRestrictedInspection } from './native.ts'
import { checkRedemption } from './authorization.ts'
import type { ConversationEvent, Turn } from './conversation.ts'
import { takeRehearsal } from './experiment.ts'
import { checkWire, model, question, ready, type Lease } from './experiment-policy.ts'
import { checkThread, preflight, requireEvidence, withHistory } from './experiment-preflight.ts'
import { Rpc, validate, type Event } from './rpc.ts'

// No arguments, no thread creation and no transport returned to the operator.
export async function inspectCandidate() {
  requireEvidence(arguments.length === 0)
  const observe = profileMonitor()
  let recheck: (() => void) | undefined
  let report: Awaited<ReturnType<typeof observe>> | undefined
  for (let index = 0; index < 2; index++) {
    recheck?.()
    const rpc = openRestrictedInspection()
    const abort = () => rpc.abort()
    for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, abort)
    try {
      await rpc.initialize()
      report = await observe(rpc, rpc.cwd, Object.keys(process.env))
      rpc.verifyLaunch()
      recheck?.()
      requireEvidence(!rpc.failure)
      recheck = rpc.verifyLaunch
    } finally {
      for (const signal of ['SIGINT','SIGTERM'] as const) process.off(signal, abort)
      await rpc.stop()
    }
  }
  requireEvidence(report)
  return { ...report, readOnlyConnections: 2, diagnosticCompatibility: 'OBSERVED',
    conversationCompatibility: 'OFFLINE_ONLY' }
}

// Stage A deliberately has no native issuer. Only the disposable Node peer
// can receive conversation frames. The inspected Codex process is read-only.
export function openConversation(permit: object) {
  return new Session(permit)
}

const issued = new WeakSet<object>()
export function isControlled(port: unknown): port is Controlled {
  return typeof port === 'object' && port !== null && issued.has(port)
}

// The protocol implementation is private. The public engine receives only
// a one-turn port. Method names and content are checked here and again on
// the serialized wire. A new process requires a separate one-use permit.
class Session {
  onEvent?: (e: Event) => void
  onFailure?: (e: Error) => void
  #rpc: Rpc
  #checked = false
  #phase: 'new' | 'initialized' | 'connected' | 'opening' | 'open' | 'checking' | 'submitted' = 'new'
  #context: ReturnType<typeof takeRehearsal>
  #opened?: string
  #stopping?: Promise<void>
  #timer: NodeJS.Timeout
  #verify: () => Promise<void>
  #expected: string
  #announced?: string
  #started?: string
  #answer?: string
  #terminal = false
  #failed = false
  #lease: Lease
  #cwd: string

  constructor(permit: object) {
    const context = this.#context = takeRehearsal(permit)
    const { lease, ticket, index, cwd, marker, launch, deadline, original } = context
    lease.check()
    requireEvidence(lease.policy.id === ticket.id && lease.policy.storeId === ticket.identity)
    this.#lease = lease
    this.#cwd = cwd
    this.#expected = index ? marker : ready
    this.#checkBudget()
    const rpc = this.#rpc = launch(request => {
      if ((request as { method?: string }).method === 'turn/start') {
        requireEvidence(this.#phase === 'submitted' && !this.#failed)
        this.#checkBudget()
      }
      checkWire(request, cwd, marker, lease, index, this.#checked, original, this.#opened)
    })
    this.#timer = setTimeout(() => rpc.fail(Error('Deadline')), Math.max(1, deadline - performance.now()))
    this.#verify = async () => {
      const observed = await preflight(rpc, cwd, [], context.expected)
      context.compare(observed)
      lease.check()
      requireEvidence(!this.#failed && !this.#stopping)
    }
    rpc.onEvent = event => {
      this.#observe(event)
      this.onEvent?.(event)
    }
    rpc.onFailure = error => {
      this.#failed = true
      this.onFailure?.(error)
    }
    rpc.onDiagnostic = () => rpc.fail(Error('Unexpected response or request'))
    issued.add(this)
  }

  get pid() { return this.#rpc.child.pid }
  get clean() {
    return this.#rpc.child.exitCode === 0 && !this.#rpc.pending.size && !this.onEvent && !this.onFailure
  }

  #checkBudget() {
    const { ticket, index, cwd, deadline } = this.#context
    checkRedemption(this.#context.claim, ticket, 'offline-rehearsal', index)
    requireEvidence(index === this.#lease.attempts
      && performance.now() < deadline && realpathSync(cwd) === cwd && !readdirSync(cwd).length)
  }

  send(message: object) {
    requireEvidence(this.#phase === 'initialized' && isDeepStrictEqual(message, { method: 'initialized' }))
    this.#phase = 'connected'
    this.#rpc.send({ method: 'initialized' })
  }

  async call(method: string, params: object) {
    const { index, original, marker } = this.#context
    const rpc = this.#rpc
    if (method === 'initialize') {
      requireEvidence(this.#phase === 'new')
      this.#phase = 'initialized'
      return rpc.call('initialize', { clientInfo: { name: 'jarvis_m0', title: 'JARVIS', version: '0.0.1' }, capabilities: null })
    }

    const permissions = { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' }
    if (method === (index === 0 ? 'thread/start' : 'thread/resume')) {
      requireEvidence(this.#phase === 'connected' && isDeepStrictEqual(params, index
        ? { ...permissions, threadId: original, excludeTurns: false } : { ...permissions, ephemeral: false }))
      this.#phase = 'opening'
      await this.#verify()
      this.#checkBudget()
      this.#checked = true
      const options = { ...permissions, cwd: this.#cwd, modelProvider: 'openai', model, serviceTier: null }
      const value = original
        ? await rpc.call('thread/resume', { ...options, threadId: original, excludeTurns: true })
        : await rpc.call('thread/start', { ...options, ephemeral: false })
      const thread = checkThread(value, this.#cwd, original)
      this.#context.bindSession(thread.sessionId)
      this.#opened = thread.id
      requireEvidence(!this.#announced || this.#announced === this.#opened)
      const result = original ? withHistory(value, await rpc.call('thread/turns/list', {
        threadId: original, limit: 2, sortDirection: 'desc', itemsView: 'full',
      })) : value
      this.#phase = 'open'
      return result
    }

    const input = [{ type: 'text', text: question(index, marker), text_elements: [] }]
    requireEvidence(method === 'turn/start' && this.#phase === 'open' && this.#opened
      && isDeepStrictEqual(params, { threadId: this.#opened, input }))
    this.#phase = 'checking'
    await this.#verify()
    this.#phase = 'submitted'
    return rpc.call('turn/start', { threadId: this.#opened, input, cwd: this.#cwd, model, effort: 'low',
      serviceTierForTurn: 'default', approvalPolicy: 'on-request', approvalsReviewer: 'user',
      sandboxPolicy: { type: 'readOnly', networkAccess: false } })
  }

  // Require actual item completion and a matching terminal notification.
  // A terminal snapshot alone would otherwise synthesize message.completed.
  #observe({ method, params }: Event) {
    if (method === 'thread/started') {
      const thread = validate(z.object({ id: z.string().min(1) }), params.thread)
      requireEvidence(!this.#announced && (!this.#opened || thread.id === this.#opened))
      this.#announced = thread.id
      return
    }
    requireEvidence(this.#opened && params.threadId === this.#opened)
    if (method === 'thread/status/changed') {
      validate(z.object({ type: z.enum(['idle','active']) }), params.status)
      return
    }
    requireEvidence(this.#phase === 'submitted' && !this.#terminal)
    if (method === 'turn/started' || method === 'turn/completed') {
      const { turn } = validate(z.object({ turn: z.object({ id: z.string().min(1),
        items: z.array(z.object({ type: z.enum(['agentMessage','userMessage','reasoning']) }).passthrough()),
      }) }), params)
      if (method === 'turn/started') {
        requireEvidence(!this.#started && !turn.items.length)
        this.#started = turn.id
      } else {
        requireEvidence(turn.id === this.#started && this.#answer)
        const answers = turn.items.filter(i => i.type === 'agentMessage')
        requireEvidence(answers.length <= 1 && answers.every(i =>
          i.id === this.#answer && i.phase === 'final_answer' && i.text === this.#expected))
        this.#terminal = true
      }
      return
    }
    requireEvidence(this.#started && params.turnId === this.#started)
    if (method === 'item/agentMessage/delta') {
      requireEvidence(!this.#answer)
      return
    }
    requireEvidence(method === 'item/started' || method === 'item/completed')
    validate(z.int().nonnegative(), method === 'item/started' ? params.startedAtMs : params.completedAtMs)
    const item = validate(z.object({ type: z.enum(['agentMessage','userMessage','reasoning']),
      id: z.string().min(1), text: z.string().optional(), phase: z.string().nullish() }), params.item)
    if (item.type === 'agentMessage' && method === 'item/completed') {
      requireEvidence(!this.#answer && item.text === this.#expected && item.phase === 'final_answer')
      this.#answer = item.id
    }
  }

  async verify(turn: Turn, events: ConversationEvent[]) {
    const answer = turn.messages[0]
    const deltas = events.filter(e => e.type === 'message.delta')
    requireEvidence(this.#terminal && this.#started && turn.status === 'completed' && turn.providerId === this.#started
      && turn.messages.length === 1 && answer?.complete && answer.id === this.#answer && answer.phase === 'final_answer'
      && answer.text === this.#expected && deltas.length && deltas.every(e => e.itemId === answer.id
        && e.providerTurnId === turn.providerId && e.threadId === this.#opened)
      && deltas.map(e => e.text).join('') === answer.text)
    await this.#verify()
    this.#lease.check()
    requireEvidence(!this.#failed && !this.#rpc.pending.size)
  }

  stop() { return this.#stopping ??= this.#shutdown() }
  async #shutdown() {
    clearTimeout(this.#timer)
    issued.delete(this)
    this.onEvent = this.onFailure = undefined
    await this.#rpc.stop(this.#opened)
    requireEvidence(this.clean && !this.#rpc.monitoring && !this.#rpc.shutdownFailure && !this.#failed)
  }
}
export type Controlled = Session
