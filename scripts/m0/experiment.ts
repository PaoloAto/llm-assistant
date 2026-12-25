import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { z } from 'zod'
import type { ConversationEvent, Turn } from './conversation.ts'
import { Rpc, validate } from './rpc.ts'
import { requireEvidence } from './experiment-preflight.ts'
import { model, question, ready, reserveRehearsal, turnTimeout, type Lease } from './experiment-policy.ts'
import { approveOffline, applicationStore, createRoot, fingerprint, inspect, inspectRoot, prepareOffline,
  redeem, revoke, type Store, type Ticket } from './authorization.ts'
import { fixture } from './fixtures/responses.ts'
import { openConversation } from './native-conversation.ts'
export { isControlled, type Controlled } from './native-conversation.ts'

const peer = fileURLToPath(new URL('./fixtures/restart.ts', import.meta.url))
const cases = z.enum(['normal','legacy','lost','error','approval','permission','unknown','tool','retry',
  'premium','network','cursor','replacement','history','reused','wrong','no-stream','no-completion',
  'drift','late-command','late-file','late-approval','late-unknown','late-idle','late-terminal','late-exit','late-invalid',
  'permission-drift','scope-drift','account-drift','workspace-drift','model-drift','effort-drift',
  'billing-restart','billing-submit','billing-post','context','file','malformed',
  'release-180','classified-tool','session-drift','misdirected-delta','duplicate-terminal','routing-drift'])

// Only this coordinator, after durable redemption, holds a connection permit.
// Neither a grant JSON object nor a caller-created lease appears in this map.
type Connection = {
  lease: Lease, ticket: Ticket, index: number, cwd: string, marker: string,
  claim: ReturnType<typeof redeem>, deadline: number, original?: string,
  expected: typeof fixture, launch: (restrict: (message: unknown) => void) => Rpc,
  compare: (observed: unknown) => void,
  bindSession: (sessionId: string) => void,
}
const pending = new WeakMap<object, Connection>()
export function takeRehearsal(permit: object) {
  const connection = pending.get(permit)
  pending.delete(permit)
  requireEvidence(connection)
  return connection
}

function accountForSubmissions(root: string, cwd: string, raw: Lease, store: Store, mode: string, marker: string) {
  const scope = {
    version: 1, purpose: 'offline-rehearsal', scenario: 'restart-recall', provider: 'openai', auth: 'chatgpt',
    account: fingerprint(fixture.userId), workspace: fingerprint(fixture.workspace),
    executable: fingerprint(process.execPath), versionInfo: fingerprint(process.version),
    arguments: fingerprint([peer, mode]), environment: fingerprint('restricted-node'),
    configuration: fingerprint([fixture, raw.policy, marker, question(0, marker), question(1, marker)]), directory: fingerprint([cwd, inspectRoot(root)]),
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
    const marker = 'JARVIS-M0-TEST-' + randomBytes(8).toString('hex')
    const accounted = accountForSubmissions(root, cwd, lease, store, mode, marker)
    ticket = accounted.ticket
    lease = accounted.lease
    // Fixture-only continuity pin. Live approval must carry independently
    // trusted, pre-approved evidence instead of trusting the first snapshot.
    let pin: string | undefined
    let sessionPin: string | undefined
    function bindSession(sessionId: string) {
      sessionPin ??= sessionId
      requireEvidence(sessionId === sessionPin)
    }
    function compare(observed: unknown) {
      const digest = fingerprint(observed)
      pin ??= digest
      requireEvidence(digest === pin)
    }
    let prior: { saved: string, thread: string, logical: string, turn: string, item: string, pid: number } | undefined
    for (const index of [0, 1]) {
      const current = inspect(ticket)
      requireEvidence(current.state === 'active' && current.attempts === index)
      requireEvidence(realpathSync(cwd) === cwd && !readdirSync(cwd).length)
      const permit = Object.freeze({})
      pending.set(permit, {
        lease, ticket, index, cwd, marker, deadline, original: prior?.thread, compare, bindSession,
        expected: fixture, claim: accounted.claim,
        launch: restrict => new Rpc(process.execPath, [peer, mode], cwd, restrict),
      })
      const session = openConversation(permit)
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
