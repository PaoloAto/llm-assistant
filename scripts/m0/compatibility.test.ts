import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkResponse, checkRoute, identify, profiles, verifyVersion } from './compatibility.ts'
import { executionUsage, readAccount, usage } from './diagnostics.ts'
import { checkLaunch, checkRestrictedLaunch, diagnosticArgs, diagnosticWire, nativeEnvironment,
  restrictedArgs, supportedVersion, takeDiagnosticLaunch } from './native.ts'
import { activationReadiness } from './readiness.ts'
import { Rpc } from './rpc.ts'

const invalid = { code: 'PROTOCOL_VALIDATION_FAILED' }
const unsupported = { code: 'UNSUPPORTED_INSTALLATION' }
const config = { config: { model_provider: 'openai' }, origins: {} }
const policy = { requirements: null }
const hello = { userAgent: 'fixture', codexHome: 'PRIVATE', platformFamily: 'windows', platformOs: 'windows' }
const account = { requiresOpenaiAuth: true, account: { type: 'chatgpt', planType: 'team', email: null } }
const wire = (method: string, params: unknown, managed = true) =>
  diagnosticWire(JSON.parse(JSON.stringify({ id: 1, method, params })), 'empty', 'repo', managed)

for (const [i, cli] of ['codex-cli 0.179.0', 'codex-cli 0.180.0'].entries()) {
  test(`verified Windows x64 ${cli} only matches its own release and fixed argv`, () => {
    const p = profiles[i]!
    const exe = { path: 'fixture', resolved: 'fixture', fileId: 'synthetic', digest: p.binary }
    assert.equal(verifyVersion(identify(exe.digest, 'win32', 'x64'), cli + '\r\n'), cli)
    assert.equal(p.execution, false)
    assert.ok(Object.isFrozen(p) && Object.isFrozen(profiles))
    checkLaunch(exe, { ...exe }, cli, diagnosticArgs)
    checkRestrictedLaunch(exe, { ...exe }, cli, restrictedArgs)
    assert.throws(() => checkLaunch(exe, exe, profiles[1 - i]!.cli, diagnosticArgs), invalid)
    assert.throws(() => checkRestrictedLaunch(exe, exe, cli, diagnosticArgs), invalid)
    assert.throws(() => checkLaunch(exe, exe, cli, [...diagnosticArgs, '--listen', 'unix://']), invalid)
    for (const field of ['fileId','path','resolved']) {
      assert.throws(() => checkLaunch(exe, { ...exe, [field]: 'substitute' }, cli, diagnosticArgs), invalid)
    }
    assert.equal(takeDiagnosticLaunch([...diagnosticArgs]), false)
  })
}
test('unreviewed platform, architecture, wrapper bytes or version cannot select a profile', () => {
  for (const [platform, arch] of [['linux','x64'], ['win32','arm64']] as const) {
    assert.throws(() => identify(profiles[0].binary, platform, arch), unsupported)
  }
  assert.throws(() => identify('0'.repeat(64), 'win32', 'x64'), unsupported)
  for (const cli of ['codex-cli 0.181.0','codex-cli 0.180.0-alpha','  codex-cli 0.180.0',
    '0.180.0','codex-cli 0.180.0\nPRIVATE','codex-cli 0.180.0\n\n','']) {
    assert.throws(() => verifyVersion(profiles[1], cli), unsupported)
  }
  assert.throws(() => verifyVersion({ ...profiles[0] }, profiles[0].cli), unsupported)
})
test('diagnostic support leaves the historical review pin and no-grant decision intact', () => {
  assert.equal(supportedVersion, 'codex-cli 0.179.0')
  assert.equal(activationReadiness().authorized, false)
  for (const name of ['OPENAI_API_KEY','CODEX_API_KEY','OPENAI_BASE_URL','HTTPS_PROXY','CODEX_HOME'])
    assert.equal(nativeEnvironment([name]), false)
})
test('Windows initialize requires all stable fields and the expected platform', () => {
  checkResponse('initialize', { ...hello, future: true })
  for (const key of Object.keys(hello))
    assert.throws(() => checkResponse('initialize', { ...hello, [key]: undefined }), invalid)
  assert.throws(() => checkResponse('initialize', { ...hello, platformOs: 'linux' }), invalid)
  assert.throws(() => checkResponse('initialize', { ...hello, userAgent: '' }), invalid)
})
test('0.180 additions are data only and never grant a new method or suppress origins', () => {
  checkRoute(config, { requirements: { otel: { resource_attributes: { private: 'PRIVATE' } } } })
  assert.throws(() => checkRoute({ config: config.config }, policy), invalid)
  assert.throws(() => wire('config/read', { includeLayers: true, excludeOrigins: true }), invalid)
  assert.throws(() => wire('account/organizationMessages/dismiss', {}), { code: 'UNSUPPORTED_REQUEST' })
})
test('custom routes, ambiguous overrides and forced API authentication stop discovery', () => {
  checkRoute(config, policy)
  for (const change of [{ model_provider: 'other' }, { model_providers: { openai: {} } },
    { forced_login_method: 'apiKey' }, { profile: 'private' }, { openai_base_url: 'PRIVATE' },
    { chatgpt_base_url: 'https://chatgpt.com.invalid/backend-api' },
    { chatgpt_base_url: 'https://chatgpt.com/different' }])
    assert.throws(() => checkRoute({ ...config, config: { ...config.config, ...change } }, policy),
      { code: 'ROUTE_BLOCKED' })
  assert.throws(() => checkRoute(config, { requirements: { allowedLoginMethods: ['apiKey'] } }),
    { code: 'ROUTE_BLOCKED' })
})
test('required catalog and account fields fail closed on removal', () => {
  checkResponse('model/list', { data: [], nextCursor: null })
  assert.throws(() => checkResponse('model/list', { data: [{ id: 'future' }] }), invalid)
  assert.throws(() => checkResponse('account/read', { account: account.account }), invalid)
  assert.throws(() => checkResponse('account/read', { ...account, account: { type: 'future' } }), invalid)
  assert.throws(() => checkResponse('account/rateLimits/read', {}), invalid)
})
test('unknown plan and missing workspace are not identity or execution evidence', async () => {
  const raw = { ...account, account: { ...account.account, planType: 'PRIVATE' } }
  assert.ok(checkResponse('account/read', raw))
  const observed = await readAccount({ async call() { return raw } })
  assert.equal(observed.planType, 'unknown')
  assert.equal(observed.workspaceReported, false)
  assert.doesNotMatch(JSON.stringify(observed), /PRIVATE/)
})
test('catalog and meter requests require positive managed sign-in on the wire', () => {
  const page = { limit: 5, includeHidden: false }
  for (const raw of [{ ...account, account: null }, { ...account, account: { type: 'apiKey' } },
    { ...account, requiresOpenaiAuth: false }]) {
    const managed = checkResponse('account/read', raw)
    assert.throws(() => wire('model/list', page, managed), { code: 'CHATGPT_REQUIRED' })
    assert.throws(() => wire('account/rateLimits/read', {}, managed), { code: 'CHATGPT_REQUIRED' })
  }
  wire('account/read', { refreshToken: false }, false)
  wire('model/list', { ...page, cursor: 'next' }, checkResponse('account/read', account))
  wire('account/rateLimits/read', {}, true)
  assert.throws(() => wire('model/list', { ...page, limit: 6 }), invalid)
  assert.throws(() => wire('account/read', { toJSON: () => ({ refreshToken: true }) }), invalid)
})
test('missing and contradictory usage cannot provide an execution decision', async () => {
  const result = await usage({ async call() { return { rateLimits: {} } } })
  assert.equal(result.ordinaryUsageAllowed, null)
  assert.equal(result.usageAvailability, 'UNAVAILABLE')
  const primary = { limitId: 'sample', primary: { usedPercent: 1 }, spendControlReached: false,
    credits: { hasCredits: false, unlimited: false }, rateLimitReachedType: null }
  assert.equal(executionUsage({ rateLimits: primary, ordinaryUsageAllowed: true,
    rateLimitsByLimitId: { sample: { ...primary, spendControlReached: true } } },
    'model', { model: 'model', required: ['sample'], unrelated: [] }), 'CONFLICT')
})
test('no serialized native execution, issuance, approval or credential operations', () => {
  for (const method of ['thread/start','thread/read','thread/resume','turn/start','turn/interrupt',
    'authorization/issue','account/login/start','command/exec','item/permissions/requestApproval'])
    assert.throws(() => wire(method, {}), { code: 'UNSUPPORTED_REQUEST' })
  assert.throws(() => diagnosticWire({ method: 'initialized', params: {} }, 'e', 'r'), invalid)
  diagnosticWire({ method: 'initialized' }, 'e', 'r')
})

// Inert Node peers exercise both the transport and the final serialized filter.
// No PATH lookup, real Codex process, account access or test execution permit.
function peer(body: string) {
  return new Rpc(process.execPath, ['-e', body, 'app-server'], process.cwd(),
    value => diagnosticWire(value, 'empty', 'repo'))
}
test('synthetic diagnostic cancellation drains pending reads and closes the peer', async () => {
  const rpc = peer('process.stdin.resume()')
  const request = assert.rejects(rpc.call('account/read', { refreshToken: false }), { code: 'SERVER_DISCONNECTED' })
  await Promise.all([rpc.stop(), request])
  assert.equal(rpc.pending.size, 0)
  assert.ok(rpc.child.exitCode !== null)
})
test('timed out diagnostic removes its waiter and reaps a stuck child', async () => {
  const rpc = peer('process.stdin.resume(); setInterval(() => {}, 1000)')
  try {
    await assert.rejects(rpc.call('configRequirements/read', {}, 30), { code: 'REQUEST_TIMEOUT' })
    assert.equal(rpc.pending.size, 0)
  } finally {
    await assert.rejects(rpc.stop(), { code: 'SHUTDOWN_TIMEOUT' })
    await rpc.closed
  }
  assert.equal(rpc.monitoring, false)
})
test('serialized turn injection cannot reach an inert diagnostic peer', async () => {
  const rpc = peer('process.stdin.once("data", () => process.exit(7)); process.stdin.resume()')
  try {
    assert.throws(() => rpc.send({ toJSON: () => ({ method: 'turn/start', params: {}, id: 1 }) }),
      { code: 'UNSUPPORTED_REQUEST' })
  } finally { await rpc.stop() }
  assert.equal(rpc.child.exitCode, 0)
})
