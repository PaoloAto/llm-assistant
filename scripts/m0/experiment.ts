import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { ConversationEvent, Turn } from './conversation.ts'
import { Rpc, validate, type Event } from './rpc.ts'
import { checkThread, preflight, requireEvidence, withHistory } from './experiment-preflight.ts'
import { checkWire, model, question, ready, reserveRehearsal, turnTimeout, type Lease } from './experiment-policy.ts'
import { approveOffline, applicationStore, createRoot, fingerprint, inspect, inspectRoot, prepareOffline,
  redeem, revoke, type Store, type Ticket } from './authorization.ts'
import { fixture } from './fixtures/responses.ts'

const peer = fileURLToPath(new URL('./fixtures/restart.ts', import.meta.url))
const cases = z.enum(['normal','legacy','lost','error','approval','permission','unknown','tool','retry',
  'premium','network','cursor','replacement','history','reused','wrong','no-stream','no-completion',
  'drift','late-command','late-file','late-approval','late-unknown','late-idle','late-terminal','late-exit','late-invalid'])
const issued = new WeakSet<object>()
export function isControlled(port: unknown): port is Controlled {
  return typeof port === 'object' && port !== null && issued.has(port)
}

// A closed rehearsal of the native contract. Neither the child executable nor
// an RPC client can be supplied by a caller. No live issuer exists at Gate A.
class Session {
  onEvent?: (e: Event) => void
  onFailure?: (e: Error) => void
  #rpc: Rpc
  #checked = false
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

  constructor(lease: Lease, index: number, cwd: string, marker: string, mode: z.infer<typeof cases>,
    deadline: number, original?: string) {
    lease.check()
    this.#lease = lease
    this.#cwd = cwd
    this.#expected = index ? marker : ready
    const rpc = this.#rpc = new Rpc(process.execPath, [peer, mode], cwd, request => {
      checkWire(request, cwd, marker, lease, index, this.#checked, original, this.#opened)
    })
    this.#timer = setTimeout(() => rpc.fail(Error('Deadline')), Math.max(1, deadline - performance.now()))
    this.#verify = () => preflight(rpc, cwd, [], fixture)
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

  send(message: object) { this.#rpc.send(message) }
  async call(method: string, params: object) {
    const rpc = this.#rpc
    if (method === 'initialize') {
      return rpc.call(method, { clientInfo: { name: 'jarvis_m0', title: 'JARVIS', version: '0.0.1' }, capabilities: null })
    }
    if (method === 'thread/start' || method === 'thread/resume') {
      await this.#verify()
      this.#checked = true
      const value = await rpc.call(method, {
        ...params, ...(method === 'thread/resume' && { excludeTurns: true }),
        cwd: this.#cwd, modelProvider: 'openai', model, serviceTier: null,
      })
      this.#opened = checkThread(value, this.#cwd, 'threadId' in params ? String(params.threadId) : undefined)
      requireEvidence(!this.#announced || this.#announced === this.#opened)
      if (method === 'thread/resume') {
        return withHistory(value, await rpc.call('thread/turns/list', {
          threadId: this.#opened, limit: 2, sortDirection: 'desc', itemsView: 'full',
        }))
      }
      return value
    }
    requireEvidence(method === 'turn/start')
    return rpc.call(method, { ...params, cwd: this.#cwd, model, effort: 'low',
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
    requireEvidence(!this.#terminal)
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

function accountForSubmissions(root: string, cwd: string, raw: Lease, store: Store, mode: string) {
  const scope = {
    version: 1, purpose: 'offline-rehearsal', scenario: 'restart-recall', provider: 'openai', auth: 'chatgpt',
    account: fingerprint(fixture.userId), workspace: fingerprint(fixture.workspace),
    executable: fingerprint(process.execPath), versionInfo: fingerprint(process.version),
    arguments: fingerprint([peer, mode]), environment: fingerprint('restricted-node'),
    configuration: fingerprint([fixture, raw.policy]), directory: fingerprint([cwd, inspectRoot(root)]),
    permissions: fingerprint(['read-only','on-request','user',false]),
    model, effort: 'low', tier: 'default', submissions: 2, perTurnMs: turnTimeout, durationMs: raw.policy.durationMs,
    issued: raw.policy.issued, expires: raw.policy.expires,
  } as const
  const ticket = prepareOffline(store, raw.policy.id, scope)
  approveOffline(ticket, scope, { purpose: scope.purpose, ...raw.policy.confirmations })
  const claim = redeem(ticket, scope)
  claim.activate()
  const lease: Lease = {
    ...raw,
    get attempts() { return raw.attempts },
    debit(index: number) {
      raw.debit(index)
      // Synchronous commit must succeed before control returns to Rpc.send.
      claim.debit(index)
      raw.check()
    },
  }
  return { ticket, lease, claim }
}

export async function rehearse(grant: unknown, fault: unknown = 'normal', testRoot?: string) {
  const result = { mode: 'OFFLINE', passed: false, attempts: 0, verified: 0, exited: 0, cleaned: false }
  let root: string | undefined
  let lease: Lease | undefined
  let ticket: Ticket | undefined
  let rootId: string | undefined
  try {
    const mode = validate(cases, fault)
    lease = reserveRehearsal(grant)
    const deadline = performance.now() + lease.remaining
    const { Conversation } = await import('./conversation.ts')
    root = createRoot()
    rootId = inspectRoot(root)
    const cwd = join(root, 'empty')
    mkdirSync(cwd, { mode: 0o700 })
    const identity = lease.policy.storeId
    if (testRoot !== undefined) inspectRoot(testRoot)
    const store = testRoot === undefined ? applicationStore(identity) : { root: testRoot, identity }
    const accounted = accountForSubmissions(root, cwd, lease, store, mode)
    ticket = accounted.ticket
    lease = accounted.lease
    const marker = 'JARVIS-M0-TEST-' + randomBytes(8).toString('hex')
    let prior: { saved: string, thread: string, logical: string, turn: string, item: string, pid: number } | undefined
    for (const index of [0, 1]) {
      const current = inspect(ticket)
      requireEvidence(current.state === 'active' && current.attempts === index)
      requireEvidence(realpathSync(cwd) === cwd && !readdirSync(cwd).length)
      const session = new Session(lease, index, cwd, marker, mode, deadline, prior?.thread)
      try {
        const engine = new Conversation(session, turnTimeout)
        const events: ConversationEvent[] = []
        const detach = engine.subscribe(event => events.push(event))
        try {
          const pid = session.pid
          requireEvidence(pid && pid !== prior?.pid)
          const { link, turns } = prior ? await engine.resume(prior.saved) : await engine.create()
          requireEvidence(link && link.provider === 'codex-rehearsal' && turns.length === index)
          if (prior) {
            const old = turns[0]
            requireEvidence(link.threadId === prior.thread && link.conversationId === prior.logical
              && old?.providerId === prior.turn && old.status === 'completed' && old.input === question(0, marker)
              && old.messages.length === 1 && old.messages[0]?.id === prior.item
              && old.messages[0].text === ready && old.messages[0].phase === 'final_answer')
          }
          const turn = await engine.send(question(index, marker))
          await session.verify(turn, events)
          requireEvidence(turn.providerId && turn.providerId !== prior?.turn && engine.snapshot.state === 'idle'
            && lease.attempts === index + 1)
          prior = { saved: engine.save(), thread: link.threadId, logical: link.conversationId,
            turn: turn.providerId, item: turn.messages[0]!.id, pid }
          result.verified++
        } finally {
          detach()
          await engine.close()
        }
      } finally {
        try { await session.stop() }
        finally { if (session.clean) result.exited++ }
      }
    }
    lease.check()
    accounted.claim.retire()
    requireEvidence(inspect(ticket).state === 'retired')
    result.passed = result.exited === 2 && result.verified === 2 && lease.attempts === 2
  } catch { result.passed = false }
  finally {
    result.attempts = lease?.attempts ?? 0
    lease?.retire()
    if (ticket && !result.passed) {
      try {
        if (!['expired','invalidated','retired'].includes(inspect(ticket).state)) revoke(ticket)
      } catch { /* Registration remains spent even when storage fails. */ }
    }
    if (root) {
      try {
        requireEvidence(inspectRoot(root) === rootId)
        const history = join(root, 'fixture-history.json')
        if (existsSync(history)) unlinkSync(history)
        rmdirSync(join(root, 'empty'))
        rmdirSync(root)
        result.cleaned = true
      } catch { result.passed = false }
    }
  }
  return result
}
