import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RpcError } from '../../scripts/m0/rpc.ts'
import { inspect } from './diagnose.ts'
import { Registry } from './index.ts'

// Deliberately permissive peer. Even a peer claiming a current epoch cannot
// substitute it for the worker's own authentication and workspace checks.
function fixture() {
  const methods: string[] = []
  const responses: Record<string, unknown> = {
    'account/read': { account: { type: 'chatgpt', planType: 'team' }, requiresOpenaiAuth: true },
    'config/read': { config: { model_provider: 'openai' }, origins: {} },
    'configRequirements/read': { requirements: null },
    'model/list': { data: [] },
    'account/rateLimits/read': { rateLimits: {}, ordinaryUsageAllowed: true },
  }
  let stopped = false
  const rpc = {
    cli: 'codex-cli 0.180.0' as const,
    failure: undefined as Error | undefined,
    authorizationEpoch: 1 as number | undefined,
    async initialize() {},
    async call(method: string) {
      methods.push(method)
      return responses[method]
    },
    abort() {
      throw Error('unexpected abort')
    },
    async stop() {
      stopped = true
    },
  }
  return { methods, rpc, responses, stopped: () => stopped }
}

for (const [name, requirements] of [
  ['API-only', { allowedLoginMethods: ['api'] }],
  ['local sessions disallowed', { allowLocal: false }],
  ['contradictory provider', { modelProvider: 'other' }],
] as const)
  test(`worker refuses ${name} even with an apparent grant`, async () => {
    const { rpc, responses, methods, stopped } = fixture()
    responses['configRequirements/read'] = { requirements }
    const result = await inspect(rpc)
    assert.equal(stopped(), true)
    assert.deepEqual(methods, ['account/read', 'config/read', 'configRequirements/read'])
    assert.equal(result.diagnostic, 'unavailable')
    assert.equal(result.failure, 'route')
    assert.equal(result.models, null)
    assert.equal(result.ordinaryUsage, null)
  })

for (const [name, method, change] of [
  ['unverified login', 'account/read', { account: { type: 'chatgpt' }, requiresOpenaiAuth: false }],
  ['API key', 'account/read', { account: { type: 'apiKey' }, requiresOpenaiAuth: true }],
  ['missing account', 'account/read', { account: null, requiresOpenaiAuth: true }],
  ['custom route', 'config/read', { config: { model_provider: 'other' } }],
  ['incomplete policy', 'configRequirements/read', {}],
] as const)
  test(`worker skips both reads with ${name}`, async () => {
    const { rpc, responses, methods } = fixture()
    responses[method] = change
    const result = await inspect(rpc)
    assert.notEqual(result.diagnostic, 'available')
    assert.equal(result.models, null)
    assert.equal(result.ordinaryUsage, null)
    assert.equal(methods.length, 3)
  })

for (const state of ['failed', 'suspended'])
  test(`worker checks connection before discovery when ${state}`, async () => {
    const { rpc, methods } = fixture()
    if (state === 'failed') rpc.failure = new RpcError('ROUTE_BLOCKED')
    else rpc.authorizationEpoch = undefined
    const result = await inspect(rpc)
    assert.notEqual(result.diagnostic, 'available')
    assert.equal(methods.length, 3)
  })

for (const state of ['failed', 'revoked', 'changed'])
  test(`worker discards both results if epoch ${state}`, async () => {
    const { rpc, responses, stopped } = fixture()
    const observed = Promise.withResolvers<void>()
    const release = Promise.withResolvers<unknown>()
    const meter = responses['account/rateLimits/read']
    responses['account/rateLimits/read'] = release.promise
    const call = rpc.call
    rpc.call = async (method) => {
      if (method === 'account/rateLimits/read') observed.resolve()
      return call(method)
    }
    const pending = inspect(rpc)
    await observed.promise
    if (state === 'failed') rpc.failure = new RpcError('PROTOCOL_VALIDATION_FAILED')
    else rpc.authorizationEpoch = state === 'revoked' ? undefined : 2
    release.resolve(meter)
    const result = await pending
    assert.equal(stopped(), true)
    assert.equal(result.diagnostic, 'unavailable')
    assert.equal(result.models, null)
    assert.equal(result.ordinaryUsage, null)
    assert.equal(result.auth, 'unknown')
    assert.equal(result.route, 'UNKNOWN')
    if (state === 'failed') assert.equal(result.failure, 'validation')
  })

test('healthy observation stays read-only and cannot enable the Codex executor', async () => {
  const { rpc, stopped } = fixture()
  const registry = new Registry(() => inspect(rpc))
  await registry.refresh(() => {})
  const codex = registry.list()[1]
  assert.ok(stopped())
  assert.equal(codex.observation.diagnostic, 'available')
  assert.equal(codex.observation.ordinaryUsage, true)
  assert.equal(codex.observation.models, 0)
  assert.equal(codex.execution, 'blocked')
  assert.equal(codex.billing, 'unverified')
  assert.throws(() => registry.executor('codex'))
  assert.ok(registry.executor('mock'))
  await registry.close()
})

test('closing the registry cannot publish a late successful observation', async () => {
  const { rpc } = fixture()
  const ready = Promise.withResolvers<void>()
  const late = Promise.withResolvers<void>()
  const registry = new Registry(async () => {
    const result = await inspect(rpc)
    ready.resolve()
    await late.promise
    return result
  })
  const active = registry.refresh(() => {})
  await ready.promise
  assert.throws(() => registry.refresh(() => {}))
  const closed = registry.close()
  late.resolve()
  await Promise.all([active, closed])
  const { observation } = registry.list()[1]
  assert.equal(observation.diagnostic, 'unavailable')
  assert.equal(observation.models, null)
  assert.equal(observation.ordinaryUsage, null)
})

test('a blocked refresh clears a previously available catalog and meter', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const first = fixture()
  const second = fixture()
  second.responses['configRequirements/read'] = { requirements: { allowedLoginMethods: ['api'] } }
  const registry = new Registry(() => inspect(first.stopped() ? second.rpc : first.rpc))
  await registry.refresh(() => {})
  assert.equal(registry.list()[1].observation.diagnostic, 'available')
  t.mock.timers.tick(2001)
  const refresh = registry.refresh(() => {})
  const checking = registry.list()[1].observation
  assert.equal(checking.diagnostic, 'checking')
  assert.equal(checking.ordinaryUsage, null)
  assert.equal(checking.models, null)
  await refresh
  const result = registry.list()[1].observation
  assert.equal(result.failure, 'route')
  assert.equal(result.ordinaryUsage, null)
  assert.equal(result.models, null)
  assert.equal(result.diagnostic, 'unavailable')
  await registry.close()
})
