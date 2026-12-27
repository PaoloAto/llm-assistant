import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profileMonitor } from './activation.ts'
import { responses } from './fixtures/responses.ts'

const primary = 'synthetic-first'
const allowed = [primary, 'synthetic-second']
const origin = { name: { type: 'user', file: 'synthetic-source' }, version: 'synthetic-revision' }

function peer(config: object = {}, requirements: object | null = null, origins: object = {},
  selected = primary, usageOwner = selected) {
  const replies = responses()
  Object.assign(replies['config/read'].config, {
    chatgpt_base_url: 'https://chatgpt.com/backend-api', forced_chatgpt_workspace_id: allowed, ...config,
  })
  Object.assign(replies['config/read'].origins, { forced_chatgpt_workspace_id: origin, ...origins })
  Object.assign(replies['configRequirements/read'], { requirements })
  Object.assign(replies['account/read'], { workspaceRouting: {
    chatgptAccountId: selected, backendOrigin: 'https://chatgpt.com', accountRoutingOverride: 'NO_CONSTRAINT',
  } })
  Object.assign(replies['account/rateLimits/read'], { accountId: usageOwner })
  return { async call(method: string) { return structuredClone(replies[method as keyof typeof replies]) } }
}

async function compare(first: ReturnType<typeof peer>, second: ReturnType<typeof peer>) {
  const observe = profileMonitor()
  assert.equal((await observe(first, 'empty', [])).sameObservedProfile, null)
  return observe(second, 'empty', [])
}

test('B0-01 changed allowlist while selected workspace and usage owner still agree', async () => {
  const result = await compare(peer(), peer({ forced_chatgpt_workspace_id: [primary, 'synthetic-third'] }))
  assert.equal(result.readiness.accountContinuity, true)
  assert.equal(result.readiness.usageAccount, 'MATCH')
  assert.deepEqual([result.sameObservedProfile, result.readiness.routeContinuity], [false, 'CONFLICT'])
})

for (const [name, first, second] of [
  ['selected workspace', peer(), peer({}, null, {}, allowed[1]!)],
  ['usage account', peer(), peer({}, null, {}, primary, 'different')],
  ['provider', peer(), peer({ model_provider: 'other' })],
  ['different official URL spelling', peer(), peer({ chatgpt_base_url: 'https://chatgpt.com/backend-api/' })],
  ['origin revision', peer(), peer({}, null, { forced_chatgpt_workspace_id: { ...origin, version: 'next' } })],
  ['same source type, different file', peer(), peer({}, null, {
    forced_chatgpt_workspace_id: { ...origin, name: { ...origin.name, file: 'different-source' } },
  })],
  ['two managed origins', peer({}, null, { forced_login_method: { name: { type: 'mdm' } } }),
    peer({}, null, { forced_login_method: { name: { type: 'enterpriseManaged' } } })],
  ['absent versus null setting', peer(), peer({ forced_login_method: null })],
  ['absent versus null allowlist', peer({}, {}), peer({}, { allowedLoginMethods: null })],
  ['absent versus empty allowlist', peer({}, {}), peer({}, { allowedModelProviders: [] })],
  ['new local requirement', peer({}, {}), peer({}, { allowLocal: true })],
  ['residency restriction', peer({}, {}), peer({}, { enforceResidency: 'us' })],
  ['provider scope', peer({}, { allowedModelProviders: ['openai','one'] }),
    peer({}, { allowedModelProviders: ['openai','two'] })],
  ['credential store policy', peer({}, {}), peer({}, { cliAuthCredentialsStore: 'file' })],
  ['managed model default', peer({}, {}), peer({}, { models: { newThread: { model: 'other' } } })],
  ['effective model', peer({ model: 'one' }), peer({ model: 'two' })],
] as const) test('B0-01 detects ' + name, async () => {
  const report = await compare(first, second)
  assert.equal(report.sameObservedProfile, false)
  assert.equal(report.readiness.routeContinuity, 'CONFLICT')
  assert.equal(report.authorized, false)
  assert.doesNotMatch(JSON.stringify(report), /synthetic|different-source|fixture|https:|[0-9a-f]{64}/i)
})

test('B0-01 equivalent membership sets and reordered origin keys preserve continuity only', async () => {
  const report = await compare(
    peer({}, { allowedModelProviders: ['openai','other'], allowedLoginMethods: ['api','chatgpt'] },
      { openai_base_url: origin, forced_login_method: origin }),
    peer({ forced_chatgpt_workspace_id: [...allowed].reverse() },
      { allowedLoginMethods: ['chatgpt','api'], allowedModelProviders: ['other','openai'] },
      { forced_login_method: origin, openai_base_url: origin }))
  assert.equal(report.sameObservedProfile, true)
  assert.equal(report.readiness.routeContinuity, 'OBSERVED')
  assert.equal(report.readiness.additionalSpendExcluded, 'UNVERIFIED')
  assert.equal(report.readiness.execution, 'LIVE_NOT_AUTHORIZED')
  assert.equal(report.readiness.grantIssued, false)
  assert.doesNotMatch(JSON.stringify(report), /synthetic|fixture|https:|[0-9a-f]{64}/i)
})

test('B0-01 scalar and singleton workspace restrictions are equivalent', async () => {
  const result = await compare(peer({ forced_chatgpt_workspace_id: primary }),
    peer({ forced_chatgpt_workspace_id: [primary] }))
  assert.equal(result.sameObservedProfile, true)
})

test('B0-01 matching but excluded workspace never reports continuity', async () => {
  const excluded = peer({ forced_chatgpt_workspace_id: ['different'] })
  assert.equal((await compare(excluded, excluded)).readiness.routeContinuity, 'CONFLICT')
})

test('B0-01 conflict remains latched after the original policy returns', async () => {
  const observe = profileMonitor()
  await observe(peer(), 'empty', [])
  await observe(peer({ forced_chatgpt_workspace_id: primary }), 'empty', [])
  assert.equal((await observe(peer(), 'empty', [])).readiness.routeContinuity, 'CONFLICT')
  assert.equal((await compare(peer(), peer())).readiness.routeContinuity, 'OBSERVED')
})

for (const method of ['account/read','configRequirements/read']) {
  test('B0-01 stale evidence cannot bridge a failed ' + method, async () => {
    const observe = profileMonitor()
    await observe(peer(), 'empty', [])
    await assert.rejects(observe({ async call(m) {
      if (m === method) throw Error('interrupted')
      return peer().call(m)
    } }, 'empty', []), /interrupted/)
    assert.equal((await observe(peer(), 'empty', [])).readiness.routeContinuity, 'CONFLICT')
  })
}
