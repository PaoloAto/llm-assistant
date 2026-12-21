import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authentication, models, usage } from './diagnostics.ts'

function fixture(account: unknown, config = {}, requirements: unknown = null) {
  return {
    async call(method: string, params?: object) {
      switch (method) {
        case 'account/read':
          assert.deepEqual(params, { refreshToken: false })
          return { account, requiresOpenaiAuth: true, userId: 'SECRET' }
        case 'config/read': return { config: { model_provider: 'openai', ...config } }
        case 'configRequirements/read': return { requirements }
        default: throw Error('unexpected method')
      }
    },
  }
}
const managed = { type: 'chatgpt', planType: 'team', email: 'SECRET', workspaceName: 'SECRET' }
for (const planType of ['team', 'business', 'enterprise', 'edu', 'free', 'future']) {
  test('plan is descriptive only ' + planType, async () => {
    const status = await authentication(fixture({ ...managed, planType }))
    assert.equal(status.planType, planType === 'future' ? 'unknown' : planType)
    assert.equal(status.subscriptionEligibility, 'UNKNOWN')
    assert.equal(status.billingSafety, 'UNVERIFIED')
    assert.equal(status.liveExecutionReadiness, 'BLOCKED')
    assert.doesNotMatch(JSON.stringify(status), /SECRET/)
  })
}
test('signed out and API key cannot qualify', async () => {
  assert.equal((await authentication(fixture(null))).status, 'NO_ACCOUNT')
  const status = await authentication(fixture({ type: 'apiKey' }))
  assert.ok(status.blockers.includes('API_KEY'))
  assert.equal(status.billingSafety, 'BLOCKED')
})
test('custom provider, URL and policy restrictions are independent', async () => {
  const status = await authentication(fixture(managed, { model_provider: 'SECRET', openai_base_url: 'SECRET' },
    { allowedLoginMethods: ['api'] }))
  assert.equal(status.provider, 'nonstandard')
  assert.equal(status.billingSafety, 'BLOCKED')
  assert.ok(status.workspacePolicy.restrictionDetected)
  assert.doesNotMatch(JSON.stringify(status), /SECRET/)
  assert.equal((await authentication(fixture(managed, { openai_base_url: 'SECRET' }))).provider, 'unverified')
})
test('malformed account response fails safely', async () => {
  await assert.rejects(authentication(fixture({ email: 'SECRET' })), { code: 'PROTOCOL_VALIDATION_FAILED' })
})
test('model pagination, filtering and capability projection', async () => {
  const model = { id: 'one', displayName: 'One', isDefault: true, defaultReasoningEffort: 'low',
    inputModalities: ['text'], supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'SECRET' }] }
  const result = await models({ async call(method, params) {
    assert.equal(method, 'model/list')
    return (params as {cursor?: string}).cursor === 'next'
      ? { data: [{ ...model, hidden: true }], nextCursor: null }
      : { data: [model], nextCursor: 'next' }
  } })
  assert.equal(result.pages, 2)
  assert.equal(result.visible.length, 1)
  assert.deepEqual(result.visible[0]?.supportedReasoningEfforts, ['low'])
  assert.doesNotMatch(JSON.stringify(result), /SECRET/)
})
test('model cursor cycle fails closed', async () => {
  await assert.rejects(models({ async call() { return { data: [], nextCursor: 'same' } } }),
    { code: 'PROTOCOL_VALIDATION_FAILED' })
})
test('usage omits identifiers, credit balances and additional window names', async () => {
  const result = await usage({ async call(method) {
    assert.equal(method, 'account/rateLimits/read')
    return { ordinaryUsageAllowed: false, accountId: 'SECRET', rateLimits: { primary: null },
      rateLimitsByLimitId: { SECRET: { SECRET: { usedPercent: 8, resetsAt: null },
        credits: { hasCredits: true, unlimited: false, balance: 'SECRET' }, spendControlReached: true } } }
  } })
  assert.equal(result.ordinaryUsageAllowed, false)
  assert.equal(result.buckets[0]?.windows[0]?.slot, 'additional')
  assert.equal(result.buckets[0]?.spendControlReached, true)
  assert.doesNotMatch(JSON.stringify(result), /SECRET/)
})
test('missing windows do not imply zero consumption', async () => {
  const result = await usage({ async call() { return { rateLimits: { secondary: null } } } })
  assert.equal(result.usageAvailability, 'UNAVAILABLE')
  assert.equal(result.single?.limitReached, null)
})
test('invalid usage percentage fails safely', async () => {
  await assert.rejects(usage({ async call() { return { rateLimits: { primary: { usedPercent: -1 } } } } }),
    { code: 'PROTOCOL_VALIDATION_FAILED' })
})
