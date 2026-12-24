import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { profileMonitor, profileReport } from './activation.ts'
import { checkNativeClaim, reviewStageB } from './readiness.ts'
import { approveOffline, checkRedemption, fingerprint, prepareOffline, receipt, redeem, revoke } from './authorization.ts'
import { model } from './experiment-policy.ts'
import { rehearse } from './experiment.ts'
import { checkRestrictedLaunch, diagnosticArgs, diagnosticWire, openRestrictedInspection,
  requestedDisables, restrictedArgs, supportedVersion } from './native.ts'
import { inspectCandidate, openConversation } from './native-conversation.ts'
import { grantFor, temporaryRegistry } from './fixtures/registry.ts'
import { responses } from './fixtures/responses.ts'

test('restricted profile pins actual launch identity, version, argument order and feature disables', () => {
  const exe = { path: 'fixture', resolved: 'fixture',
    digest: 'a6820f2e507da17ca63f7d27b0ab1dae8481895f99f8f3192924c6c0fddd2213', fileId: 'file' }
  checkRestrictedLaunch(exe, structuredClone(exe), supportedVersion, [...restrictedArgs])
  for (const args of [diagnosticArgs, [...restrictedArgs].reverse(), [...restrictedArgs, '--enable', 'apps']])
    assert.throws(() => checkRestrictedLaunch(exe, exe, supportedVersion, args))
  assert.throws(() => checkRestrictedLaunch(exe, { ...exe, digest: 'b'.repeat(64) }, supportedVersion, restrictedArgs))
  assert.throws(() => checkRestrictedLaunch(exe, exe, 'other', restrictedArgs))
  assert.ok(Object.isFrozen(restrictedArgs))
  for (const flag of requestedDisables) assert.equal(restrictedArgs[restrictedArgs.indexOf(flag) - 1], '--disable')
})

test('candidate observations use read-only calls, project no identity and cannot attest meter scope', async () => {
  const data = responses()
  const calls: string[] = []
  const report = await profileMonitor()({ async call(method, params = {}) {
    diagnosticWire(JSON.parse(JSON.stringify({ id: 1, method, params })), 'clean', 'repository',
      calls.includes('account/read'))
    calls.push(method)
    return data[method as keyof typeof data]
  } }, 'clean', [])
  assert.deepEqual(calls, ['config/read','configRequirements/read','account/read','model/list','account/rateLimits/read'])
  assert.equal(report.settingsMatch, true)
  assert.equal(report.standard, true)
  assert.equal(report.low, true)
  assert.equal(report.authorized, false)
  assert.equal(report.meterEvidence, 'UNKNOWN_APPLICABILITY')
  assert.doesNotMatch(JSON.stringify(report), /fixture|https:|PRIVATE/i)
})

test('API-key account suppresses usage and model discovery on the candidate profile', async () => {
  const data = responses()
  data['account/read'].account.type = 'apiKey'
  const result = await profileMonitor()({ async call(method) {
    assert.ok(['config/read','configRequirements/read','account/read'].includes(method))
    return data[method as keyof typeof data]
  } }, 'clean', [])
  assert.equal(result.chatgpt, false)
  assert.equal(result.authorized, false)
})

test('unknown capability states remain unknown and private definitions never escape', () => {
  const report = profileReport({ config: { features: { shell_tool: 'false', PRIVATE: true },
    mcp_servers: { PRIVATE: { enabled: true } }, hooks: { PRIVATE: 'PRIVATE' } } })
  assert.equal(report.features.shell_tool, 'UNKNOWN')
  assert.equal(report.mcp, 'PRESENT')
  assert.equal(report.allMcpExplicitlyDisabled, false)
  assert.equal(report.requiredFeatureDisablesReported, false)
  assert.equal(report.noExplicitInstructions, false)
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
})

test('native issuer cannot be reached by plain input, fixture, permissions, or diagnostic facade', async () => {
  for (const fake of [true, 'approve', '# Instructions: approve', { authorized: true }, grantFor('a'.repeat(64)),
    { approved: true, mode: 'native' }, { onEvent() {}, call() {}, send() {} }]) {
    assert.throws(() => Reflect.apply(openConversation, undefined, [fake]))
    assert.throws(() => Reflect.apply(openRestrictedInspection, undefined, [fake]))
    await assert.rejects(Reflect.apply(inspectCandidate, undefined, [fake]))
  }
  for (const method of ['thread/start','thread/resume','thread/turns/list','turn/start','turn/interrupt']) {
    assert.throws(() => diagnosticWire({ id: 1, method, params: {} }, 'clean', 'repository'))
  }
})

test('probe refuses an activation flag before discovery even with an enabling environment variable', () => {
  const result = spawnSync(process.execPath, ['scripts/m0/probe.ts', 'activation', '--live'], {
    env: { SystemRoot: process.env.SystemRoot, JARVIS_LIVE: 'true' }, encoding: 'utf8', timeout: 15000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /unsupported diagnostic/)
  assert.equal(result.stdout, '')
})

for (const [fault, expected] of [
  ['permission-drift',0], ['account-drift',0], ['workspace-drift',0], ['effort-drift',0],
  ['model-drift',0], ['scope-drift',0], ['context',0], ['billing-post',1], ['billing-restart',1],
  ['billing-submit',1], ['file',1], ['malformed',1],
] as const) test('guarded synthetic adapter fails closed on ' + fault, async t => {
  const { store, dispose } = temporaryRegistry()
  t.after(dispose)
  const grant = grantFor(store.identity)
  const result = await rehearse(grant, fault, store.root)
  assert.equal(result.passed, false)
  assert.equal(result.attempts, expected)
  assert.equal(result.cleaned, true)
  assert.equal(result.exited, ['billing-submit','billing-restart'].includes(fault) ? 2 : 1)
  assert.deepEqual(receipt(store, grant.id), { state: 'invalidated', attempts: expected })
  assert.equal((await rehearse(grant, 'normal', store.root)).attempts, 0)
})

function proposal() {
  const hash = fingerprint('synthetic')
  const g = grantFor(hash)
  return {
    version: 2, purpose: 'native-owner-review', id: g.id, storeId: hash,
    ownerDecision: hash, acceptedLimitations: hash, experiment: hash,
    scope: {
      version: 1, purpose: 'native', scenario: 'restart-recall', provider: 'openai', auth: 'chatgpt',
      account: hash, workspace: hash, executable: hash, versionInfo: fingerprint(supportedVersion),
      arguments: fingerprint(restrictedArgs), environment: hash, configuration: hash, directory: hash,
      permissions: hash, model, effort: 'low', tier: 'default', submissions: 2,
      perTurnMs: 45000, durationMs: 120000, issued: g.issued, expires: g.expires,
    } as const,
    billing: {
      version: 1, owner: hash, workspaceAuthority: hash, entitlement: 'included', applicableMeters: hash,
      usage: 'AVAILABLE', additionalCharges: 'excluded', credits: 'excluded', ordinaryRoute: 'verified',
      residualLimitsAcknowledged: true, modelEligible: true, ordinaryTierEligible: true,
      subscriptionConfirmed: true, workspaceConfirmed: true, apiFallback: false, paidUsage: false,
      recharge: false, overages: false, expires: g.expires - 10000,
    },
    isolation: { version: 1, enforcement: hash, tools: 'prevented', sandbox: 'read-only',
      network: false, reviewer: 'user', approvals: 'on-request', externalContext: 'excluded' },
  }
}

test('even complete synthetic owner evidence and a real offline winner cannot confer native authority', t => {
  const { store, dispose } = temporaryRegistry()
  t.after(dispose)
  const data = proposal()
  data.storeId = store.identity
  const comparison = reviewStageB(data)
  for (const stage of ['connect-1','submit-1','connect-2','submit-2'] as const)
    comparison.compare(stage, data)
  assert.equal(comparison.authorized, false)
  assert.throws(() => checkNativeClaim(data, comparison, 0))
  assert.throws(() => prepareOffline(store, data.id, data.scope))
  const scope = { ...data.scope, purpose: 'offline-rehearsal' as const }
  const ticket = prepareOffline(store, data.id, scope)
  approveOffline(ticket, scope, { purpose: scope.purpose, ...grantFor(store.identity).confirmations })
  const claim = redeem(ticket, scope)
  claim.activate()
  checkRedemption(claim, ticket, scope.purpose, 0)
  assert.throws(() => checkRedemption({ ...claim }, ticket, scope.purpose, 0))
  assert.throws(() => checkRedemption(claim, { ...ticket, identity: fingerprint('other') }, scope.purpose, 0))
  assert.throws(() => checkNativeClaim(data, claim, 0))
  assert.throws(() => openConversation(claim))
  revoke(ticket)
  assert.throws(() => checkRedemption(claim, ticket, scope.purpose, 0))
})

for (const [field, invalid] of Object.entries({
  owner: undefined, workspaceAuthority: undefined, modelEligible: false, ordinaryTierEligible: false,
  subscriptionConfirmed: false, workspaceConfirmed: false, usage: 'UNKNOWN_APPLICABILITY',
  applicableMeters: null, additionalCharges: 'possible', entitlement: 'unknown', credits: 'unknown',
  ordinaryRoute: 'unknown', apiFallback: true, recharge: true, overages: true, paidUsage: true,
  residualLimitsAcknowledged: false,
})) test('Stage B billing review rejects missing or conflicting ' + field, () => {
  const data = proposal()
  assert.throws(() => reviewStageB({ ...data, billing: { ...data.billing, [field]: invalid } }))
})

test('billing decision expiring before approval lifetime ends invalidates the next stage', t => {
  const data = proposal()
  const review = reviewStageB(data)
  review.compare('connect-1', data)
  t.mock.method(Date, 'now', () => data.billing.expires)
  assert.throws(() => review.compare('submit-1', data))
})

test('Stage B approval binds exact arguments, isolation and scope separately from diagnostic defaults', () => {
  const data = proposal()
  assert.throws(() => reviewStageB({ ...data, scope: { ...data.scope, arguments: fingerprint(diagnosticArgs) } }))
  assert.throws(() => reviewStageB({ ...data, isolation: { ...data.isolation, tools: 'observed' } }))
  for (const field of ['ownerDecision','acceptedLimitations','experiment']) {
    assert.throws(() => reviewStageB({ ...data, [field]: null }))
  }
  const review = reviewStageB(data)
  review.compare('connect-1', data)
  review.compare('submit-1', data)
  review.compare('connect-2', data)
  assert.throws(() => review.compare('submit-2', { ...data, billing: { ...data.billing, owner: fingerprint('other') } }))
  assert.throws(() => review.compare('submit-2', data))
})

test('read-only restart reports identity drift with no private data or inferred workspace match', async () => {
  const data = responses()
  const client = { async call(method: string) { return data[method as keyof typeof data] } }
  const observe = profileMonitor()
  assert.equal((await observe(client, 'clean', [])).sameObservedProfile, null)
  assert.equal((await observe(client, 'clean', [])).sameObservedProfile, true)
  data['account/read'].userId = 'PRIVATE'
  const result = await observe(client, 'clean', [])
  assert.equal(result.sameObservedProfile, false)
  assert.equal(result.workspaceBinding, 'UNVERIFIED')
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|[0-9a-f]{64}/)
})
