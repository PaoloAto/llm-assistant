import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { rehearse, isControlled } from './experiment.ts'
import { checkWire, liveReadiness, model, question, reserveRehearsal } from './experiment-policy.ts'
import { preflight, isolationEvidence, withHistory } from './experiment-preflight.ts'
import { fixture, responses } from './fixtures/responses.ts'
import { Rpc } from './rpc.ts'

function grant() {
  return {
    mode: 'offline-rehearsal', id: randomUUID(), issued: Date.now(), expires: Date.now() + 180_000,
    scenario: 'restart-recall', provider: 'openai', authentication: 'chatgpt',
    model, effort: 'low', tier: 'default', workspace: fixture.workspace, directory: 'fresh-temporary',
    attempts: 2, durationMs: 120_000,
    confirmations: { normalRoute: true, workspace: true, includedUsage: true, entitlement: true,
      noExtraBilling: true, noCreditUseOrPurchase: true, isolation: true, noTokenCapUnderstood: true, exactExperiment: true },
  }
}

test('no live issuer, no raw client or boolean grant and no fault injection via arbitrary arguments', async () => {
  assert.equal(liveReadiness().authorized, false)
  assert.equal(isControlled({ mode: 'offline-rehearsal' }), false)
  for (const raw of [undefined, true, {}, { ...grant(), mode: 'live' }]) {
    assert.throws(() => reserveRehearsal(raw))
    assert.deepEqual(await rehearse(raw), { mode: 'OFFLINE', passed: false, attempts: 0, verified: 0, exited: 0, cleaned: false })
  }
  assert.equal((await rehearse(grant(), '--eval')).cleaned, false)
})

test('every simulated human check is necessary even with positive service evidence', async () => {
  const valid = grant()
  for (const key of Object.keys(valid.confirmations)) {
    assert.throws(() => reserveRehearsal({ ...valid, confirmations: { ...valid.confirmations, [key]: false } }))
  }
  for (const change of [{ id: 'invalid' }, { expires: Date.now() }, { issued: Date.now() + 30000 },
    { expires: Date.now() + 600000 }, { provider: 'gateway' }, { model: 'other' }, { effort: 'high' },
    { tier: 'priority' }, { authentication: 'apiKey' }, { attempts: 3 }, { durationMs: 999999 },
    { workspace: 'other' }, { directory: process.cwd() }, { scenario: 'tools' }, { prompt: 'PRIVATE' }]) {
    assert.throws(() => reserveRehearsal({ ...valid, ...change }))
  }
})

for (const mode of ['normal', 'legacy']) test('two fresh peers, matching history and streamed recall, ' + mode, async () => {
  const policy = grant()
  const result = await rehearse(policy, mode)
  assert.deepEqual(result, { mode: 'OFFLINE', passed: true, attempts: 2, verified: 2, exited: 2, cleaned: true })
  assert.equal((await rehearse(policy)).attempts, 0)
  assert.equal(liveReadiness().authorized, false)
})

const failures = {
  lost: 1, error: 1, approval: 1, permission: 1, unknown: 1, tool: 1, retry: 1,
  premium: 0, network: 0, cursor: 1, replacement: 1, history: 1, reused: 2, wrong: 2,
  'no-stream': 1, 'no-completion': 1,
}
for (const [mode, attempts] of Object.entries(failures)) test('stop without retry on ' + mode, async () => {
  const p = grant()
  const result = await rehearse(p, mode)
  assert.equal(result.passed, false)
  assert.equal(result.attempts, attempts)
  assert.equal(result.cleaned, true)
  assert.equal(result.exited, ['cursor','replacement','history','reused','wrong'].includes(mode) ? 2 : 1)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|fixture|JARVIS|credential|thread|workspace/i)
  assert.throws(() => reserveRehearsal(p))
})

const marker = 'JARVIS-M0-TEST-010203'
const cwd = 'fixture-only'
function submit(index: number) {
  return { id: 1, method: 'turn/start', params: {
    threadId: 'one', cwd, model, effort: 'low', serviceTierForTurn: 'default',
    approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly', networkAccess: false },
    input: [{ type: 'text', text: question(index, marker), text_elements: [] }],
  } }
}

test('one shared wire budget consumes ambiguous submissions, rejects repeats and a third after restart', () => {
  const p = grant()
  const lease = reserveRehearsal(p)
  assert.throws(() => reserveRehearsal(structuredClone(p)))
  const write = (i: number) => checkWire(submit(i), cwd, marker, lease, i, true, i ? 'one' : undefined, 'one')
  write(0)
  assert.equal(lease.attempts, 1)
  assert.throws(() => write(0))
  assert.ok(!JSON.stringify(submit(1)).includes(marker))
  write(1)
  assert.throws(() => write(2))
  assert.throws(() => write(1))
  assert.equal(lease.attempts, 2)
  lease.retire()
  assert.throws(() => lease.check())
})

test('wire rejects unapproved operations, second prompt injection, route, path and tool overrides', () => {
  const lease = reserveRehearsal(grant())
  const write = (data: unknown, checked = true) => checkWire(data, cwd, marker, lease, 0, checked, undefined, 'one')
  const start = submit(0)
  assert.throws(() => write(start, false))
  const extra = JSON.parse(JSON.stringify({ ...start, params: { ...start.params, ['__proto__']: 'extra' } }))
  assert.throws(() => write(extra))
  assert.equal(lease.attempts, 0)
  for (const method of ['account/login/start','config/value/write','thread/start','thread/resume','thread/read',
    'thread/fork','turn/steer','command/exec','turn/interrupt']) assert.throws(() => write({ ...start, method }))
  for (const data of [{ model: 'fallback' }, { cwd: process.cwd() }, { modelProvider: 'gateway' },
    { effort: 'high' }, { serviceTierForTurn: 'priority' }, { threadId: 'other' }, { approvalPolicy: 'never' },
    { sandboxPolicy: { type: 'dangerFullAccess' } }, { toolOutput: {} }, { input: [] }, { config: {} }]) {
    assert.throws(() => write({ ...start, params: { ...start.params, ...data } }))
  }
  assert.throws(() => write({ id: 3, method: 'account/read', params: { refreshToken: true } }))
  assert.equal(lease.attempts, 0)
  write(start)
  assert.throws(() => checkWire(start, cwd, marker, lease, 1, true, 'one', 'one'))
  assert.equal(lease.attempts, 1)
})

test('final JSON is checked after custom serialization and the diagnostic allowlist still wins', async t => {
  const lease = reserveRehearsal(grant())
  for (const diagnostic of [false,true]) {
    const args = ['-e','process.stdin.on("data",()=>process.exit(9))']
    if (diagnostic) args.push('app-server')
    const rpc = new Rpc(process.execPath, args, process.cwd(), value => {
      if (!diagnostic) checkWire(value, cwd, marker, lease, 0, true, undefined, 'one')
    })
    t.after(() => rpc.stop())
    assert.throws(() => rpc.send({ ...submit(0), toJSON: () => ({
      id: 2, method: 'turn/start', params: { ...submit(0).params, cwd: process.cwd() },
    }) }))
    await rpc.stop()
    assert.equal(rpc.child.exitCode, 0)
    assert.equal(rpc.pending.size, 0)
  }
  assert.equal(lease.attempts, 0)
})

const defects = {
  'account/read': [{ account: null }, { account: { type: 'apiKey' } }, { userId: 'changed' },
    { account: { type: 'chatgpt', planType: fixture.plan, workspaceName: 'other' } }],
  'configRequirements/read': [{ requirements: { allowedLoginMethods: ['api'] } },
    { requirements: { modelProvider: 'conflict' } }],
  'model/list': [{ data: [] }],
  'account/rateLimits/read': [{ ordinaryUsageAllowed: false }, { rateLimits: null }],
}
const fake = (data: object) => ({ async call(method: string) { return data[method as keyof typeof data] } })
test('positive fixture preflight cannot authorize live execution', async () => {
  await preflight(fake(responses()), cwd, [], fixture)
  assert.ok(liveReadiness().blockers.includes('NO_VERIFIED_TOOL_ISOLATION'))
  await assert.rejects(preflight(fake(responses()), cwd, ['OPENAI_API_KEY'], fixture))
})
for (const [key, changes] of Object.entries(defects)) test('preflight refuses changed ' + key, async () => {
  for (const change of changes) {
    const data = responses()
    Object.assign(data[key as keyof typeof data], change)
    await assert.rejects(preflight(fake(data), cwd, [], fixture))
  }
})
test('custom, unknown or conflicting routing, tool access and premium tier are blocked', async () => {
  for (const change of [{ model_provider: 'unknown' }, { model_provider: null }, { model_providers: { openai: {} } },
    { chatgpt_base_url: 'https://chatgpt.com.invalid' }, { profile: 'other' }, { openai_base_url: 'https://example.invalid' },
    { service_tier: 'priority' }, { model: 'other' }, { web_search: 'live' }, { mcp_servers: { service: {} } },
    { features: { shell_tool: true } }]) {
    const data = responses()
    Object.assign(data['config/read'].config, change)
    await assert.rejects(preflight(fake(data), cwd, [], fixture))
  }
})
test('unknown credits, exhaustion, spending restrictions or unavailable usage stop preflight', async () => {
  for (const change of [{ primary: null }, { primary: { usedPercent: 100 } }, { spendControlReached: true },
    { rateLimitReachedType: 'limit' }, { credits: null }, { credits: { hasCredits: true, unlimited: false } }]) {
    const data = responses()
    Object.assign(data['account/rateLimits/read'].rateLimits, change)
    await assert.rejects(preflight(fake(data), cwd, [], fixture))
  }
})

test('positive config flags remain distinct from proven isolation and never expose private names', () => {
  const raw = responses()['config/read']
  assert.equal(isolationEvidence(raw).toolIsolation, 'UNVERIFIED')
  assert.equal(isolationEvidence(raw).requiredFeatureDisablesReported, true)
  raw.config.mcp_servers = { PRIVATE: 'TOKEN' }
  assert.equal(isolationEvidence(raw).emptyMcpTableReported, false)
  assert.doesNotMatch(JSON.stringify(isolationEvidence(raw)), /PRIVATE|TOKEN|fixture/)
  assert.equal(isolationEvidence({}).configuredTier, 'UNKNOWN')
  assert.equal(isolationEvidence({ config: { service_tier: 'priority' } }).configuredTier, 'priority')
})

test('history must contain exactly one full matching revision and no unexpected tools', () => {
  const resumed = { thread: {}, itemsRevision: 'one' }
  const turn = { status: 'completed', itemsView: 'full', items: [{ type: 'userMessage' }, { type: 'agentMessage' }] }
  const page = { itemsRevision: 'one', nextCursor: null, backwardsCursor: 'anchor', data: [turn] }
  assert.equal(withHistory(resumed, page).thread.turns.length, 1)
  for (const diff of [{ itemsRevision: 'different' }, { data: [] }, { data: [turn,turn] },
    { data: [{ ...turn, itemsView: 'summary' }] }, { data: [{ ...turn, items: [...turn.items, { type: 'fileChange' }] }] }]) {
    assert.throws(() => withHistory(resumed, { ...page, ...diff }))
  }
})

test('authorization expiring between children prevents even a second debit', t => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const lease = reserveRehearsal(grant())
  lease.debit(0)
  t.mock.method(Date, 'now', () => now + 180_000)
  assert.throws(() => lease.debit(1))
  assert.equal(lease.attempts, 1)
})

test('importing the rehearsal and inspecting readiness starts no child process', async () => {
  const { spawnSync } = await import('node:child_process')
  const check = spawnSync(process.execPath, ['--input-type=module','-e', `
    import child from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    child.spawn = () => process.exit(7)
    syncBuiltinESMExports()
    await import('./scripts/m0/experiment.ts')
    const policy = await import('./scripts/m0/experiment-policy.ts')
    if (policy.liveReadiness().authorized) process.exit(8)
  `], { timeout: 10000, env: { SystemRoot: process.env.SystemRoot } })
  assert.equal(check.status, 0)
})

test('explicit default is ordinary and remains separate from optional priority access', async () => {
  const data = responses()
  Object.assign(data['config/read'].config, { service_tier: 'default' })
  const choice = data['model/list'].data[0]!
  Object.assign(choice, { serviceTiers: [{ id: 'priority' }] })
  await preflight(fake(data), cwd, [], fixture)
  Object.assign(choice, { defaultServiceTier: 'priority' })
  await assert.rejects(preflight(fake(data), cwd, [], fixture))
  Object.assign(choice, { defaultServiceTier: undefined })
  await assert.rejects(preflight(fake(data), cwd, [], fixture))
})

for (const mode of ['late-command','late-file','late-approval','late-unknown','late-terminal','late-exit','late-invalid']) {
  test('B1-02 veto ' + mode + ' before restart', async () => {
    const r = await rehearse(grant(), mode)
    assert.equal(r.passed, false)
    assert.equal(r.attempts, 1)
    assert.equal(r.cleaned, true)
  })
}
test('B1-02 correlated idle status during both shutdowns is benign', async () => {
  const r = await rehearse(grant(), 'late-idle')
  assert.equal(r.passed, true)
  assert.equal(r.exited, 2)
  assert.equal(r.attempts, 2)
})

test('second process configuration drift prevents the follow-up submission', async () => {
  const r = await rehearse(grant(), 'drift')
  assert.equal(r.passed, false)
  assert.equal(r.attempts, 1)
  assert.equal(r.verified, 1)
  assert.equal(r.exited, 2)
  assert.equal(r.cleaned, true)
})
