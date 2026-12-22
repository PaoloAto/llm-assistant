import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executionUsage, usage } from './diagnostics.ts'
import { model } from './experiment-policy.ts'
import { preflight } from './experiment-preflight.ts'
import { fixture, responses } from './fixtures/responses.ts'
import { Rpc } from './rpc.ts'

const limits = responses()['account/rateLimits/read']
const b = limits.rateLimits
const scope = fixture.meters
const check = (diff: object) => executionUsage({ ...limits, ...diff }, model, scope)
const extra = (bucket: unknown) => ({ rateLimitsByLimitId: { unresolved: bucket } })

for (const [name, diff, expected] of [
  ['null additional snapshot', extra(null), 'INCOMPLETE'],
  ['windowless additional snapshot', extra({ ...b, limitId: 'unresolved', primary: null }), 'INCOMPLETE'],
  ['no primary snapshot', { rateLimits: null }, 'INCOMPLETE'],
  ['exhausted', { rateLimits: { ...b, primary: { usedPercent: 100 } } }, 'EXHAUSTED'],
  ['credits unknown', { rateLimits: { ...b, credits: null } }, 'INCOMPLETE'],
  ['spend unknown', { rateLimits: { ...b, spendControlReached: null } }, 'INCOMPLETE'],
  ['conflicting duplicate', { rateLimitsByLimitId: { [b.limitId]: { ...b, spendControlReached: true } } }, 'CONFLICT'],
] as const) test('B1-01 ' + name, async () => {
  const meters = { ...scope, required: [...scope.required, 'unresolved'] }
  const raw = { ...limits, ...diff }
  assert.equal(executionUsage(raw, model, meters), expected)
  const data = responses()
  Object.assign(data['account/rateLimits/read'], diff)
  await assert.rejects(preflight({ async call(k) { return data[k as keyof typeof data] } }, 'fake', [], fixture))
})
test('B1-01 model applicability requires explicit evidence and complete coverage', () => {
  const raw = { ...limits, ...extra({ ...b, limitId: 'unresolved' }) }
  assert.equal(check({}), 'AVAILABLE')
  assert.equal(executionUsage(raw, model), 'UNKNOWN_APPLICABILITY')
  assert.equal(executionUsage(raw, 'other', scope), 'UNKNOWN_APPLICABILITY')
  assert.equal(executionUsage(raw, model, scope), 'UNKNOWN_APPLICABILITY')
  assert.equal(executionUsage(raw, model, { ...scope, unrelated: ['unresolved'] }), 'AVAILABLE')
  assert.equal(executionUsage(limits, model, { ...scope, required: [b.limitId,'missing'] }), 'INCOMPLETE')
  assert.equal(check({ rateLimitsByLimitId: { [b.limitId]: b } }), 'AVAILABLE')
})
test('B1-01 private diagnostics stay compatible but cannot supply billing approval', async () => {
  const raw = { ...limits, ...extra(null) }
  const report = await usage({ async call() { return raw } })
  assert.equal(report.billingSafety, 'UNVERIFIED')
  assert.deepEqual(report.buckets, [])
  assert.doesNotMatch(JSON.stringify(report), /fixture|unresolved/)
  assert.equal(check(extra(null)), 'INCOMPLETE')
})
test('B1-02 closed application channel retains monitoring until exit and drops listeners', async () => {
  const rpc = new Rpc(process.execPath, ['-e','process.stdin.resume()'], process.cwd(), () => {})
  const stop = rpc.stop()
  assert.equal(rpc.stop(), stop)
  assert.equal(rpc.monitoring, true)
  assert.throws(() => rpc.send({}))
  await assert.rejects(rpc.call('late'))
  await stop
  assert.equal(rpc.monitoring, false)
  assert.equal(rpc.failure, undefined)
  assert.equal(rpc.pending.size, 0)
})
test('B1-02 bounded kill cannot certify shutdown', { timeout: 12000 }, async () => {
  const rpc = new Rpc(process.execPath, ['-e','setInterval(()=>{},10000)'], process.cwd(), () => {})
  await assert.rejects(rpc.stop(), { code: 'SHUTDOWN_TIMEOUT' })
  assert.equal(rpc.monitoring, false)
  assert.equal(rpc.shutdownFailure?.code, 'SHUTDOWN_TIMEOUT')
})

test('B1-01 complete multiple applicable snapshots still veto exhausted or conflicting evidence', () => {
  const required = { ...scope, required: [b.limitId,'unresolved'] }
  const assess = (fields: object) => executionUsage({
    ...limits, ...extra({ ...b, limitId: 'unresolved', ...fields }),
  }, model, required)
  assert.equal(assess({}), 'AVAILABLE')
  assert.equal(assess({ primary: { usedPercent: 100 } }), 'EXHAUSTED')
  assert.equal(assess({ limitId: b.limitId }), 'CONFLICT')
  assert.equal(assess({ credits: null }), 'INCOMPLETE')
  assert.equal(assess({ spendControlReached: true }), 'SPEND_BLOCKED')
})

test('B1-02 failed termination stays bounded and cannot be certified', { timeout: 15000 }, async () => {
  const rpc = new Rpc(process.execPath, ['-e','setInterval(()=>{},10000)'], process.cwd(), () => {})
  const kill = rpc.child.kill.bind(rpc.child)
  rpc.child.kill = () => false
  try {
    await assert.rejects(rpc.stop(), { code: 'SHUTDOWN_TIMEOUT' })
    assert.equal(rpc.monitoring, false)
    assert.equal(rpc.pending.size, 0)
  } finally {
    kill('SIGKILL')
    await rpc.closed
  }
})
