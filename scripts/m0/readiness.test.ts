import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fingerprint } from './authorization.ts'
import { grantFor } from './fixtures/registry.ts'
import { diagnosticArgs, diagnosticWire, supportedVersion } from './native.ts'
import { activationReadiness, reviewBinding } from './readiness.ts'
import { liveReadiness } from './experiment-policy.ts'

const digest = fingerprint('fixture')
function sample() {
  const g = grantFor(digest)
  return {
    version: 1, purpose: 'native-owner-review', id: g.id, storeId: digest,
    scope: {
      version: 1, purpose: 'native', provider: g.provider, auth: g.authentication,
      scenario: g.scenario, model: g.model, tier: g.tier, effort: g.effort,
      issued: g.issued, expires: g.expires, durationMs: g.durationMs, perTurnMs: 45000, submissions: 2,
      account: digest, workspace: digest, executable: digest, versionInfo: fingerprint(supportedVersion),
      arguments: fingerprint(diagnosticArgs), environment: digest, configuration: digest,
      directory: digest, permissions: digest,
    },
    billing: { version: 1, owner: digest, workspaceAuthority: digest, entitlement: 'included',
      applicableMeters: digest, usage: 'AVAILABLE', additionalCharges: 'excluded', credits: 'excluded',
      ordinaryRoute: 'verified', residualLimitsAcknowledged: true },
    isolation: { version: 1, enforcement: digest, tools: 'prevented', sandbox: 'read-only',
      network: false, reviewer: 'user', approvals: 'on-request', externalContext: 'excluded' },
  }
}

test('all four evidence comparisons confer zero native authority', () => {
  const data = sample()
  const review = reviewBinding(data)
  for (const stage of ['connect-1','submit-1','connect-2','submit-2'] as const)
    review.compare(stage, structuredClone(data))
  assert.throws(() => review.compare('submit-2', data))
  assert.equal(review.authorized, false)
  assert.deepEqual(Object.keys(review), ['authorized','compare'])
  assert.throws(() => diagnosticWire({ id: 1, method: 'turn/start', params: review }, 'test', 'test'))
  assert.equal(activationReadiness().requestOwnerAuthorization, 'BLOCKED')
  assert.equal(liveReadiness().authorized, false)
})
test('malformed, expired and offline evidence cannot start or resume a native review', () => {
  const data = sample()
  for (const bad of [true, null, grantFor(digest), { ...data, authorized: true }, { ...data, purpose: 'offline' },
    { ...data, scope: { ...data.scope, issued: 1, expires: 2 } }, { ...data, isolation: null },
    { ...data, scope: { ...data.scope, workspace: 'PRIVATE' } }]) {
    assert.throws(() => reviewBinding(bad), { message: 'INVALID_NATIVE_EVIDENCE' })
  }
  const review = reviewBinding(data)
  assert.throws(() => review.compare('submit-1', data))
  assert.throws(() => review.compare('connect-1', data))
})
test('expired evidence cannot pass the next submission comparison', t => {
  const data = sample()
  const review = reviewBinding(data)
  review.compare('connect-1', data)
  t.mock.method(Date, 'now', () => data.scope.expires)
  assert.throws(() => review.compare('submit-1', data))
})
for (const field of Object.keys(sample().scope)) test('review rejects scope drift in ' + field, () => {
  const data = sample()
  const review = reviewBinding(data)
  review.compare('connect-1', data)
  review.compare('submit-1', data)
  const changed = { ...data, scope: { ...data.scope, [field]: fingerprint('other') } }
  assert.throws(() => review.compare('connect-2', changed))
  assert.throws(() => review.compare('connect-2', data))
})
for (const change of [
  { billing: undefined }, { billing: { ...sample().billing, credits: 'unknown' } },
  { billing: { ...sample().billing, usage: 'UNKNOWN_APPLICABILITY' } },
  { billing: { ...sample().billing, applicableMeters: null } },
  { billing: { ...sample().billing, additionalCharges: 'possible' } },
  { billing: { ...sample().billing, workspaceAuthority: fingerprint('other') } },
  { isolation: { ...sample().isolation, tools: 'observed' } },
  { isolation: { ...sample().isolation, network: true } },
  { storeId: fingerprint('other') },
].entries()) test('billing, isolation or installation drift ' + change[0], () => {
  const data = sample()
  const review = reviewBinding(data)
  review.compare('connect-1', data)
  assert.throws(() => review.compare('submit-1', { ...data, ...change[1] }))
  assert.throws(() => review.compare('submit-1', data))
})
