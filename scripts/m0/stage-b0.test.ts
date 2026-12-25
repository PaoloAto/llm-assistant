import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { profileMonitor } from './activation.ts'
import { createRoot, receipt } from './authorization.ts'
import { rehearse } from './experiment.ts'
import { responses } from './fixtures/responses.ts'
import { grantFor, temporaryRegistry } from './fixtures/registry.ts'

const selection = { chatgptAccountId: 'PRIVATE', backendOrigin: 'https://chatgpt.com',
  accountRoutingOverride: 'NO_CONSTRAINT' }

for (const field of ['unchanged','workspace','constraint','meter','missing','plan','user','configuration']) {
  test('B.0 private cross-process observation comparison: ' + field, async () => {
    const observe = profileMonitor()
    const data = responses()
    const read = () => observe({ async call(m) { return data[m as keyof typeof data] } }, 'clean', [])
    const routing = { ...selection }
    const account = Object.assign(data['account/read'], { workspaceRouting: routing })
    const meter = Object.assign(data['account/rateLimits/read'], { accountId: routing.chatgptAccountId })
    const first = await read()
    assert.equal(first.sameObservedProfile, null)
    assert.equal(first.readiness.routeContinuity, 'UNKNOWN')
    if (field === 'workspace') meter.accountId = routing.chatgptAccountId = 'different'
    if (field === 'constraint') routing.accountRoutingOverride = 'us_cr'
    if (field === 'meter') meter.accountId = 'different'
    if (field === 'missing') Object.assign(account, { workspaceRouting: null })
    if (field === 'plan') account.account.planType = 'changed'
    if (field === 'user') account.userId = 'changed'
    if (field === 'configuration') data['config/read'].config.sandbox_mode = 'other'
    const second = await read()
    assert.equal(second.sameObservedProfile, field === 'unchanged')
    assert.equal(second.readiness.routeContinuity, field === 'unchanged' ? 'OBSERVED' : 'CONFLICT')
    assert.equal(second.readiness.usageAccount, field === 'meter' ? 'CONFLICT' : field === 'missing' ? 'UNBOUND' : 'MATCH')
    assert.equal(second.readiness.grantIssued, false)
    assert.equal(second.readiness.execution, 'LIVE_NOT_AUTHORIZED')
    assert.equal(second.workspaceBinding, 'UNVERIFIED')
    assert.doesNotMatch(JSON.stringify(second), /PRIVATE|https:|fixture|[a-f0-9]{64}/)
  })
}

test('B.0 missing route evidence stays unknown across matching inspections', async () => {
  const observe = profileMonitor()
  const data = responses()
  const client = { async call(m: string) { return data[m as keyof typeof data] } }
  await observe(client, 'clean', [])
  const result = await observe(client, 'clean', [])
  assert.equal(result.readiness.workspaceRouting, 'ABSENT')
  assert.equal(result.readiness.routeContinuity, 'UNKNOWN')
  assert.equal(result.readiness.usageAccount, 'UNAVAILABLE')
  assert.equal(result.readiness.decision, 'EXTERNAL_CAPABILITY_BLOCKED')
  assert.equal(result.authorized, false)
})

// This is a Node permission regression, never a claim about Codex or a VM.
// Both the "host" and "guest" markers are disposable children of our temp root.
test('B.0 changing cwd alone permits a sibling read, a Node permission boundary denies it', t => {
  const root = createRoot()
  const dir = join(root, 'empty')
  const outside = join(root, 'outside')
  const inside = join(dir, 'inside')
  mkdirSync(dir)
  writeFileSync(outside, 'inert', { flag: 'wx' })
  writeFileSync(inside, 'local', { flag: 'wx' })
  t.after(() => {
    unlinkSync(inside)
    unlinkSync(outside)
    rmdirSync(dir)
    rmdirSync(root)
  })
  const script = `
    const fs = require('node:fs')
    if (fs.readFileSync('inside','utf8') !== 'local') process.exit(5)
    try {
      if (fs.readFileSync(process.argv[1],'utf8') !== 'inert') process.exit(6)
      process.stdout.write('read')
    } catch (e) {
      if (e.code !== 'ERR_ACCESS_DENIED') process.exit(7)
      process.stdout.write('denied')
    }`
  for (const limited of [false,true]) {
    const flags = limited ? ['--permission', '--allow-fs-read=' + inside] : []
    const child = spawnSync(process.execPath, [...flags, '-e', script, outside], {
      cwd: dir, env: { SystemRoot: process.env.SystemRoot }, encoding: 'utf8', timeout: 10000, windowsHide: true,
    })
    assert.equal(child.status, 0)
    assert.equal(child.stdout, limited ? 'denied' : 'read')
  }
  assert.equal(readFileSync(outside, 'utf8'), 'inert')
})

for (const [mode, attempts, passed] of [
  ['release-180', 2, true], ['classified-tool', 1, false], ['session-drift', 1, false],
  ['misdirected-delta', 1, false], ['duplicate-terminal', 1, false], ['routing-drift', 1, false],
] as const) test('B.0 controlled Node protocol: ' + mode, async t => {
  const { store, dispose } = temporaryRegistry()
  t.after(dispose)
  const policy = grantFor(store.identity)
  const result = await rehearse(policy, mode, store.root)
  assert.equal(result.mode, 'OFFLINE')
  assert.equal(result.passed, passed)
  assert.equal(result.cleaned, true)
  assert.equal(result.attempts, attempts)
  assert.equal(result.exited, passed || ['session-drift','routing-drift'].includes(mode) ? 2 : 1)
  if (passed) assert.equal(result.verified, 2)
  assert.deepEqual(receipt(store, policy.id), { attempts, state: passed ? 'retired' : 'invalidated' })
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|JARVIS|fixture|workspace/i)
})
