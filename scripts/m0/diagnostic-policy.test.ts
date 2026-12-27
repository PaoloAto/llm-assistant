import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { profiles } from './compatibility.ts'
import { authentication, models, usage } from './diagnostics.ts'
import { openDiagnostics } from './native.ts'

const config = { config: { model_provider: 'openai' }, origins: {} }
const policy = { requirements: null }
const incompatible = { requirements: { allowedLoginMethods: ['api'] } }
const account = { requiresOpenaiAuth: true, userId: 'synthetic',
  account: { type: 'chatgpt', planType: 'team', email: null, workspaceName: 'sample' } }
const replies: Record<string, unknown> = {
  initialize: { codexHome: 'fixture', platformFamily: 'windows', platformOs: 'windows', userAgent: 'test' },
  'config/read': config, 'configRequirements/read': policy, 'account/read': account,
  'model/list': { data: [], nextCursor: null },
  'account/rateLimits/read': { rateLimits: {}, ordinaryUsageAllowed: true },
}

// Only OS boundaries are simulated in this isolated node:test process. Exercise
// real discovery, facade, validation, serialization, correlation and shutdown.
// No user PATH, native subprocess, production injection seam or test grant.
function peer(t: TestContext, release: typeof profiles[number] | null = profiles[1]) {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-peer-'))
  const file = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex')
  const bytes = 'inert synthetic executable'
  writeFileSync(file, bytes)
  const hash = crypto.createHash
  const digest = hash('sha256').update(bytes).digest('hex')
  const child = Object.assign(new EventEmitter(), {
    pid: 1, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  })
  const methods: string[] = []
  const respond = (id: number, result: unknown) =>
    child.stdout.write(JSON.stringify({ id, result }) + '\n')
  const responses = { ...replies }
  const held = new Map<string, number>()
  const sent = new EventEmitter()
  const next = (method: string) => new Promise<void>(resolve => sent.once(method, resolve))
  function hold(method: string) {
    held.set(method, 0)
    return (reply: object = { result: responses[method] }) => {
      const id = held.get(method)
      assert.ok(id, 'request must already be on the wire')
      held.delete(method)
      child.stdout.write(JSON.stringify({ id, ...reply }) + '\n')
    }
  }
  child.stdin.on('data', line => {
    const { id, method } = JSON.parse(line)
    methods.push(method)
    if (held.has(method)) held.set(method, id)
    else if (id !== undefined) respond(id, responses[method])
    sent.emit(method)
  })
  child.stdin.once('finish', () => {
    child.stdout.end()
    child.stderr.end()
    child.emit('exit', 0, null)
    child.emit('close', 0, null)
  })
  const version = t.mock.method(childProcess, 'execFileSync', () => release?.cli)
  const spawn = t.mock.method(childProcess, 'spawn', () => child)
  t.mock.method(crypto, 'createHash', (algorithm: string) => {
    const h = hash(algorithm)
    const finish = h.digest.bind(h)
    return Object.assign(h, { digest(encoding: 'hex') {
      const value = finish(encoding)
      return value === digest && release ? release.binary : value
    } })
  })
  syncBuiltinESMExports()
  const { env, platform, arch } = process
  const temp = tmpdir()
  process.env = { PATH: dir, TEMP: temp, TMP: temp, TMPDIR: temp }
  t.after(() => {
    process.env = env
    t.mock.restoreAll()
    syncBuiltinESMExports()
    unlinkSync(file)
    rmdirSync(dir)
  })
  function open() {
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      Object.defineProperty(process, 'arch', { value: 'x64' })
      return openDiagnostics()
    } finally {
      Object.defineProperty(process, 'platform', { value: platform })
      Object.defineProperty(process, 'arch', { value: arch })
    }
  }
  return { open, methods, responses, version, spawn, child, hold, next,
    protectedReads: () => methods.filter(m => ['model/list','account/rateLimits/read'].includes(m)) }
}

async function ready(t: TestContext, release: typeof profiles[number] = profiles[1]) {
  const server = peer(t, release)
  const rpc = server.open()
  t.after(async () => {
    await rpc.stop()
    assert.equal(existsSync(rpc.cwd), false)
  })
  await rpc.initialize()
  assert.equal((await authentication(rpc)).workspacePolicy.restrictionDetected, false)
  return { ...server, rpc }
}

const restrictions = (rpc: ReturnType<typeof openDiagnostics>) => Promise.allSettled([models(rpc), usage(rpc)])

for (const [scenario, method, change] of [
  ['later API-only requirements', 'configRequirements/read', incompatible],
  ['caught configuration rejection', 'config/read', { ...config, config: { model_provider: 'other' } }],
] as const) test('COMPAT-01 blocks both protected writes after ' + scenario, async t => {
  const { rpc, responses, protectedReads } = await ready(t)
  responses[method] = change
  const error = await rpc.call(method, method === 'config/read' ? { includeLayers: true } : {}).catch(e => e)
  const results = await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
  assert.match(String(error), /ROUTE_BLOCKED/)
  assert.deepEqual(results.map(r => r.status), ['rejected','rejected'])
})

test('an inert unknown executable is never run, even for --version', t => {
  const { open, version, spawn } = peer(t, null)
  assert.throws(open, { code: 'UNSUPPORTED_INSTALLATION' })
  assert.equal(version.mock.callCount(), 0)
  assert.equal(spawn.mock.callCount(), 0)
})

for (const release of profiles) test(release.cli + ' repeated evidence permits both reads, no grant', async t => {
  const { rpc, protectedReads } = await ready(t, release)
  const first = rpc.authorizationEpoch
  const a = await authentication(rpc)
  assert.ok(first && rpc.authorizationEpoch && rpc.authorizationEpoch > first)
  assert.equal(a.liveExecutionReadiness, 'BLOCKED')
  assert.equal(a.billingSafety, 'UNVERIFIED')
  const [catalog, meter] = await Promise.all([models(rpc), usage(rpc)])
  assert.deepEqual(catalog.visible, [])
  assert.equal(meter.ordinaryUsageAllowed, true)
  assert.deepEqual(protectedReads(), ['model/list','account/rateLimits/read'])
})

const params = (method: string) => method === 'config/read' ? { includeLayers: true }
  : method === 'account/read' ? { refreshToken: false } : {}

for (const [name, method, change] of [
  ['missing requirements', 'configRequirements/read', {}],
  ['malformed policy', 'configRequirements/read', { requirements: { allowedLoginMethods: 'chatgpt' } }],
  ['contradiction', 'configRequirements/read', { requirements: {
    modelProvider: 'other', allowedModelProviders: ['openai'] } }],
  ['empty allowlist', 'configRequirements/read', { requirements: { allowedModelProviders: [] } }],
  ['no local sessions', 'configRequirements/read', { requirements: { allowLocal: false } }],
  ['different compatible policy', 'configRequirements/read', { requirements: { allowedLoginMethods: ['chatgpt'] } }],
  ['ambiguous definition', 'configRequirements/read', { requirements: { modelProviders: { openai: false } } }],
  ...Object.entries({
    endpoint: { chatgpt_base_url: 'https://example.invalid' }, profile: { profile: 'other' },
    definition: { model_providers: { openai: {} } }, login: { forced_login_method: 'api' },
    workspace: { forced_chatgpt_workspace_id: ['sample'] }, malformed: { model_provider: false },
  }).map(([name, change]) => [name, 'config/read', { config: { ...config.config, ...change }, origins: {} }] as const),
  ...Object.entries({
    user: { userId: 'other' }, lost: { userId: null }, malformed: { userId: 1 },
    workspace: { account: { ...account.account, workspaceName: 'other' } },
    email: { account: { ...account.account, email: 'different' } },
    plan: { account: { ...account.account, planType: 'future' } },
    api: { account: { type: 'apiKey' } }, signedOut: { account: null },
    unsupported: { account: { type: 'gcp' } }, auth: { requiresOpenaiAuth: false },
  }).map(([name, change]) => [name, 'account/read', { ...account, ...change }] as const),
] as const) test(method + ' terminal invalidation on ' + name, async t => {
  const { rpc, responses, protectedReads } = await ready(t)
  responses[method] = change
  await assert.rejects(rpc.call(method, params(method)))
  assert.ok(rpc.failure)
  assert.equal(rpc.authorizationEpoch, undefined)
  responses[method] = replies[method]
  await assert.rejects(authentication(rpc))
  assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['rejected','rejected'])
  assert.deepEqual(protectedReads(), [])
})

test('incomplete identity permits account diagnostics but cannot unlock discovery', async t => {
  const server = peer(t)
  const rpc = server.open()
  t.after(() => rpc.stop())
  server.responses['account/read'] = { ...account, userId: null }
  await rpc.initialize()
  assert.equal((await authentication(rpc)).method, 'chatgpt')
  assert.equal(rpc.authorizationEpoch, undefined)
  assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['rejected','rejected'])
  assert.deepEqual(server.protectedReads(), [])
})

for (const method of ['configRequirements/read','config/read','account/read']) {
  test(method + ' suspends both protected reads until its unchanged reply', async t => {
    const { rpc, hold, protectedReads } = await ready(t)
    const release = hold(method)
    const update = rpc.call(method, params(method))
    assert.equal(rpc.authorizationEpoch, undefined)
    assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['rejected','rejected'])
    assert.deepEqual(protectedReads(), [])
    release()
    await update
    assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['fulfilled','fulfilled'])
  })

  test(method + ' provider error is terminal even when caught', async t => {
    const { rpc, hold, protectedReads } = await ready(t)
    const release = hold(method)
    const update = rpc.call(method, params(method))
    release({ error: { code: -1, message: 'PRIVATE' } })
    await assert.rejects(update, { code: 'PROVIDER_ERROR', message: 'PROVIDER_ERROR' })
    await restrictions(rpc)
    assert.deepEqual(protectedReads(), [])
  })

  test(method + ' overlap cannot transmit a second refresh or restore the older result', async t => {
    const { rpc, methods, protectedReads } = await ready(t)
    const before = methods.length
    // The peer already responded, but the promise continuation has not run.
    const old = rpc.call(method, params(method))
    const newer = rpc.call('configRequirements/read')
    const outcomes = await Promise.allSettled([old, newer])
    assert.deepEqual(outcomes.map(r => r.status), ['rejected','rejected'])
    assert.deepEqual(methods.slice(before), [method])
    assert.ok(rpc.failure)
    await restrictions(rpc)
    assert.deepEqual(protectedReads(), [])
  })
}

test('late protected reply cannot cross even a successful policy refresh', async t => {
  const { rpc, hold } = await ready(t)
  const release = hold('model/list')
  const pending = models(rpc)
  await rpc.call('configRequirements/read')
  release()
  await assert.rejects(pending, { code: 'CHATGPT_REQUIRED' })
  assert.ok(rpc.authorizationEpoch)
})

test('revocation drains pending work and shutdown rejects a late response', async t => {
  const server = peer(t)
  const rpc = server.open()
  try {
    await rpc.initialize()
    await authentication(rpc)
    const release = server.hold('model/list')
    server.hold('account/rateLimits/read')
    const pending = restrictions(rpc)
    server.responses['configRequirements/read'] = incompatible
    await assert.rejects(rpc.call('configRequirements/read'), { code: 'ROUTE_BLOCKED' })
    assert.deepEqual((await pending).map(r => r.status), ['rejected','rejected'])
    release()
    await restrictions(rpc)
    assert.deepEqual(server.protectedReads(), ['model/list','account/rateLimits/read'])
  } finally {
    await assert.rejects(rpc.stop(), { code: 'UNSAFE_SHUTDOWN' })
    assert.equal(existsSync(rpc.cwd), false)
  }
})

test('account change event invalidates an already resolved account response before publication', async t => {
  const { rpc, child, protectedReads } = await ready(t)
  const pending = rpc.call('account/read', params('account/read'))
  child.stdout.write(JSON.stringify({ method: 'account/updated', params: { authMode: 'apikey' } }) + '\n')
  await assert.rejects(pending, { code: 'CHATGPT_REQUIRED' })
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
})

test('serialized reentrant refresh closes the wire before a protected write', async t => {
  const { rpc, hold, protectedReads } = await ready(t)
  hold('configRequirements/read')
  let update: Promise<unknown> | undefined
  await assert.rejects(rpc.call('model/list', { toJSON() {
    update = rpc.call('configRequirements/read')
    return { limit: 5, includeHidden: false }
  } }), { code: 'CHATGPT_REQUIRED' })
  assert.ok(update)
  await assert.rejects(update)
  assert.deepEqual(protectedReads(), [])
})

test('stop settles a pending refresh and no later read can start', async t => {
  const { rpc, hold, protectedReads } = await ready(t)
  hold('config/read')
  const pending = rpc.call('config/read', params('config/read'))
  await Promise.all([rpc.stop(), assert.rejects(pending, { code: 'SERVER_DISCONNECTED' })])
  assert.equal(rpc.authorizationEpoch, undefined)
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
})

const startup = { method: 'account/updated',
  params: { reason: 'workspaceRoutingReady', authMode: 'chatgpt', planType: 'team' } }

test('initial workspace readiness waits for fresh configuration, policy and matching identity', async t => {
  const { open, methods, child, hold, next, protectedReads } = peer(t)
  const rpc = open()
  t.after(() => rpc.stop())
  await rpc.initialize()
  const first = hold('account/read')
  const request = rpc.call('account/read', params('account/read'))
  child.stdout.write(JSON.stringify(startup) + '\n')
  const sent = next('configRequirements/read')
  const policyReply = hold('configRequirements/read')
  first()
  await Promise.race([sent, request.then(() => assert.fail('published before policy'))])
  assert.equal(rpc.authorizationEpoch, undefined)
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
  policyReply()
  await request
  assert.deepEqual(methods.slice(-4), ['account/read','config/read','configRequirements/read','account/read'])
  assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['fulfilled','fulfilled'])
})

for (const [name, method, change] of [
  ['incompatible policy', 'configRequirements/read', incompatible],
  ['changed identity', 'account/read', { ...account, userId: 'other' }],
  ['changed provider', 'config/read', { ...config, config: { model_provider: 'other' } }],
] as const) test('initial workspace readiness cannot override ' + name, async t => {
  const { open, child, responses, protectedReads } = peer(t)
  const rpc = open()
  t.after(() => rpc.stop())
  await rpc.initialize()
  const pending = rpc.call('account/read', params('account/read'))
  child.stdout.write(JSON.stringify(startup) + '\n')
  responses[method] = change
  await assert.rejects(pending)
  assert.ok(rpc.failure)
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
})

test('a readiness notification after authorization cannot silently refresh or restore it', async t => {
  const { rpc, child, methods } = await ready(t)
  const before = methods.length
  child.stdout.write(JSON.stringify(startup) + '\n')
  await restrictions(rpc)
  assert.equal(rpc.authorizationEpoch, undefined)
  assert.ok(rpc.failure)
  assert.equal(methods.length, before)
})

// B.0: same user, plan, email and display name, different selected account.
const routing = { chatgptAccountId: 'synthetic-workspace', backendOrigin: 'https://chatgpt.com',
  accountRoutingOverride: 'NO_CONSTRAINT' }

async function routed(t: TestContext) {
  const server = peer(t)
  const rpc = server.open()
  t.after(() => rpc.stop())
  server.responses['account/read'] = { ...account, workspaceRouting: routing }
  await rpc.initialize()
  await authentication(rpc)
  assert.ok(rpc.authorizationEpoch)
  return { ...server, rpc }
}

for (const [name, value] of [
  ['workspace substitution', { ...routing, chatgptAccountId: 'other' }],
  ['backend substitution', { ...routing, backendOrigin: 'https://chatgpt.com.invalid' }],
  ['changed constraint', { ...routing, accountRoutingOverride: 'us' }],
  ['unknown constraint', { ...routing, accountRoutingOverride: 'other' }],
  ['missing workspace', null], ['dropped routing', undefined],
  ['malformed workspace', { ...routing, chatgptAccountId: 1 }],
  ['unsupported claim', { ...routing, authorized: true }],
] as const) test('B.0 same display name cannot hide ' + name, async t => {
  const { rpc, responses, protectedReads } = await routed(t)
  responses['account/read'] = { ...account, workspaceRouting: value }
  await rpc.call('account/read', params('account/read')).catch(() => {})
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
  assert.equal(rpc.authorizationEpoch, undefined)
  assert.ok(rpc.failure)
})

test('B.0 usage evidence for another workspace poisons the connection', async t => {
  const { rpc, responses, protectedReads } = await routed(t)
  responses['account/rateLimits/read'] = { rateLimits: {}, accountId: 'different' }
  await assert.rejects(usage(rpc), { code: 'CHATGPT_REQUIRED' })
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), ['account/rateLimits/read'])
})

test('B.0 usage owner disappearance invalidates a previously consistent observation', async t => {
  const { rpc, responses } = await routed(t)
  responses['account/rateLimits/read'] = { rateLimits: {}, accountId: routing.chatgptAccountId }
  await usage(rpc)
  responses['account/rateLimits/read'] = { rateLimits: {} }
  await assert.rejects(usage(rpc), { code: 'CHATGPT_REQUIRED' })
  assert.equal(rpc.authorizationEpoch, undefined)
})

test('B.0 pinned workspace and observed routing must agree', async t => {
  const server = peer(t)
  const rpc = server.open()
  t.after(() => rpc.stop())
  server.responses['config/read'] = { config: { ...config.config, forced_chatgpt_workspace_id: ['other'] }, origins: {} }
  server.responses['account/read'] = { ...account, workspaceRouting: routing }
  await rpc.initialize()
  await assert.rejects(authentication(rpc), { code: 'ROUTE_BLOCKED' })
  assert.equal(rpc.authorizationEpoch, undefined)
})

for (const method of ['account/login/completed','account/gatewayOAuth/changed']) {
  test('B.0 terminal veto on ' + method, async t => {
    const { rpc, child, protectedReads } = await ready(t)
    child.stdout.write(JSON.stringify({ method, params: {} }) + '\n')
    await restrictions(rpc)
    assert.deepEqual(protectedReads(), [])
    assert.ok(rpc.failure)
  })
}

test('B.0 malformed discovery cannot leave the usage gate open', async t => {
  const { rpc, responses, protectedReads } = await ready(t)
  responses['model/list'] = { data: [{}] }
  await assert.rejects(models(rpc))
  await assert.rejects(usage(rpc))
  assert.deepEqual(protectedReads(), ['model/list'])
})

test('B0-01 native facade vetoes a changed workspace set during refresh even when the user remains allowed', async t => {
  const { open, responses, hold, protectedReads } = peer(t)
  const rpc = open()
  t.after(() => rpc.stop())
  responses['config/read'] = { config: { model_provider: 'openai',
    forced_chatgpt_workspace_id: [routing.chatgptAccountId, 'second'] }, origins: {} }
  responses['account/read'] = { ...account, workspaceRouting: routing }
  await rpc.initialize()
  await authentication(rpc)
  assert.ok(rpc.authorizationEpoch)
  const finish = hold('config/read')
  const refresh = rpc.call('config/read', { includeLayers: true })
  assert.deepEqual((await restrictions(rpc)).map(r => r.status), ['rejected','rejected'])
  finish({ result: { config: { model_provider: 'openai',
    forced_chatgpt_workspace_id: [routing.chatgptAccountId, 'different'] }, origins: {} } })
  await assert.rejects(refresh, { code: 'ROUTE_BLOCKED' })
  assert.equal(rpc.authorizationEpoch, undefined)
  await assert.rejects(rpc.call('config/read', { includeLayers: true }))
  await restrictions(rpc)
  assert.deepEqual(protectedReads(), [])
})
