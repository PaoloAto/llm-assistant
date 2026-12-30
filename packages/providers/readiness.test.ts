import assert from 'node:assert/strict'
import test from 'node:test'
import { accountPolicy, type AccountEvidence } from '@jarvis/contracts'
import { Registry } from './index.ts'
import { EvidenceScope } from './readiness.ts'

const sample: AccountEvidence = {
  provider: 'codex',
  account: 'one',
  kind: 'personal',
  workspace: 'private',
  route: 'account-native',
  plan: null,
  model: 'chosen',
  configuration: 'version-one',
  capabilities: 'text',
  compatibility: 'verified',
  authentication: 'connected',
  entitlement: 'allowed',
  workspacePermission: 'allowed',
  transfer: 'allowed',
  usage: 'unknown',
  billing: 'unknown',
  normalUsage: 'accepted',
  tools: 'denied',
  filesystem: 'denied',
  isolation: 'verified',
}

for (const kind of ['personal', 'managed'] as const) {
  test(`${kind} can report accepted normal usage without a plan or billing details`, () => {
    const assessment = new EvidenceScope().refresh()({ ...sample, kind })
    assert.ok(assessment)
    assert.deepEqual(assessment.blockers, [])
    assert.equal(assessment.evidence.billing, 'unknown')
    assert.equal(assessment.evidence.usage, 'unknown')
    assert.equal(assessment.execution, 'blocked')
    assert.equal(assessment.authorization, 'required')
    assert.throws(() => new Registry().executor(sample.provider))
  })
}

test('no automatic substitution, billing control or grant injection', () => {
  assert.deepEqual(accountPolicy, {
    normalUsage: 'accepted',
    automaticApiFallback: false,
    purchaseCredits: false,
    changeBilling: false,
  })
  for (const field of [
    'authorization',
    'execution',
    'automaticApiFallback',
    'purchaseCredits',
    'changeBilling',
  ])
    assert.equal(new EvidenceScope().refresh()({ ...sample, [field]: true }), undefined)
})

const restrictions = [
  ['account', null],
  ['workspace', null],
  ['kind', 'unknown'],
  ['compatibility', 'unsupported'],
  ['authentication', 'required'],
  ['route', 'api'],
  ['route', 'unknown'],
  ['route', 'mismatch'],
  ['entitlement', 'denied'],
  ['entitlement', 'unknown'],
  ['usage', 'unavailable'],
  ['workspacePermission', 'denied'],
  ['transfer', 'denied'],
  ['normalUsage', 'declined'],
  ['tools', 'enabled'],
  ['filesystem', 'enabled'],
  ['isolation', 'unverified'],
  ['capabilities', null],
  ['configuration', null],
  ['model', null],
] as const
for (const [key, value] of restrictions) {
  test(`reported billing cannot clear ${key} ${value}`, () => {
    const report = new EvidenceScope().refresh()({ ...sample, billing: 'reported', [key]: value })
    assert.deepEqual(report?.blockers, [key])
    assert.equal(report?.execution, 'blocked')
  })
}

test('refresh invalidates before observation, rejects late callbacks and malformed results', () => {
  const scope = new EvidenceScope()
  const initial = scope.refresh()(sample)
  assert.ok(initial)
  const late = scope.refresh()
  assert.ok(!scope.current(initial))
  const fresh = scope.refresh()
  assert.equal(late(sample), undefined)
  assert.equal(fresh({ ...sample, account: '' }), undefined)
  assert.equal(fresh(sample), undefined)
  assert.ok(!scope.current(initial))
})

test('changes revoke even when switching back, history stays with its original scope', () => {
  const scope = new EvidenceScope()
  const original = scope.refresh()(sample)
  assert.ok(original)
  for (const change of [
    { account: 'two' },
    { workspace: 'other' },
    { kind: 'managed' },
    { provider: 'google' },
    { route: 'api' },
    { transfer: 'denied' },
    { workspacePermission: 'denied' },
    { model: 'next' },
    { capabilities: 'revised' },
    { configuration: 'changed' },
    { plan: 'new' },
    { billing: 'reported' },
    { tools: 'unknown' },
    { filesystem: 'unknown' },
  ]) {
    const before = scope.refresh()(sample)
    const after = scope.refresh()({ ...sample, ...change })
    assert.ok(before && after)
    assert.ok(!scope.current(before))
    if (
      ['provider', 'account', 'workspace', 'kind', 'route', 'transfer', 'workspacePermission'].some(
        (k) => k in change,
      )
    )
      assert.ok(!scope.sameHistory(after, original))
    const again = scope.refresh()(sample)
    assert.ok(again && scope.sameHistory(again, original))
    assert.ok(!scope.current(before) && !scope.current(original) && !scope.current(after))
    assert.equal(again.authorization, 'required')
    assert.equal(again.execution, 'blocked')
  }
})

test('immutable scope, explicitly unavailable allowance and simultaneous restrictions', () => {
  const mutable = { ...sample }
  const scope = new EvidenceScope()
  const report = scope.refresh()(mutable)
  assert.ok(report)
  mutable.account = 'changed'
  assert.equal(report.evidence.account, 'one')
  assert.ok(Object.isFrozen(report.evidence))
  const denied = scope.refresh()({
    ...sample,
    entitlement: 'denied',
    workspacePermission: 'denied',
    usage: 'unavailable',
  })
  assert.deepEqual(denied?.blockers, ['entitlement', 'workspacePermission', 'usage'])
  scope.invalidate()
  assert.ok(denied && !scope.current(denied))
})
