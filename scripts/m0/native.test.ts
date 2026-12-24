import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLaunch, openDiagnostics, diagnosticWire, nativeEnvironment, takeDiagnosticLaunch } from './native.ts'
import { Rpc } from './rpc.ts'
import { preflight } from './experiment-preflight.ts'
import { fixture, responses } from './fixtures/responses.ts'
import { liveReadiness } from './experiment-policy.ts'
import { isControlled } from './experiment.ts'
import { Conversation } from './conversation.ts'
import type { SyntheticTransport } from './protocol.ts'

const exe = { path: 'fixture', resolved: 'fixture',
  digest: 'a6820f2e507da17ca63f7d27b0ab1dae8481895f99f8f3192924c6c0fddd2213', fileId: 'test' }
const version = 'codex-cli 0.179.0'
const args = ['app-server','--stdio']
test('native path, file identity, digest, version and launch arguments must match', () => {
  checkLaunch(exe, structuredClone(exe), version, args)
  for (const change of [{ path: 'other' }, { resolved: 'other' }, { fileId: 'changed' },
    { digest: 'a'.repeat(64) }, { extra: 'PRIVATE' }]) {
    assert.throws(() => checkLaunch(exe, { ...exe, ...change }, version, args))
  }
  assert.throws(() => checkLaunch(exe, exe, 'other', args))
  assert.throws(() => checkLaunch(exe, exe, version, [...args, '--enable','feature']))
})
test('no user-selected executable, native RPC injection, environment flag or rehearsal activation', () => {
  assert.equal(takeDiagnosticLaunch(args), false)
  assert.throws(() => Reflect.apply(openDiagnostics, undefined, [{ file: 'substitute', rpc: {} }]))
  assert.throws(() => new Rpc('arbitrary', args, process.cwd()), { code: 'PROCESS_START_FAILED' })
  for (const supplied of [true, { mode: 'offline-rehearsal' }, { mode: 'native', call() {}, send() {} }]) {
    assert.equal(isControlled(supplied), false)
    assert.throws(() => new Conversation(supplied as unknown as SyntheticTransport))
  }
  assert.equal(liveReadiness().authorized, false)
  for (const key of ['OPENAI_API_KEY','CODEX_HOME','HTTPS_PROXY','NODE_OPTIONS','CHATGPT_BASE_URL']) {
    assert.equal(nativeEnvironment([key]), false)
  }
})
test('native read-only wire rejects custom serialization, refresh, arbitrary paths and thread operations', () => {
  const verify = (method: string, params: object) =>
    diagnosticWire(JSON.parse(JSON.stringify({ id: 1, method, params })), 'empty', 'repo', true)
  verify('account/read', { refreshToken: false })
  verify('config/read', { includeLayers: true, cwd: 'repo' })
  for (const m of ['thread/start','thread/resume','thread/turns/list','turn/start','turn/interrupt',
    'account/login/start','config/value/write','command/exec']) assert.throws(() => verify(m, {}))
  assert.throws(() => verify('account/read', { toJSON: () => ({ refreshToken: true }) }))
  assert.throws(() => verify('config/read', { cwd: 'other', includeLayers: true }))
  assert.throws(() => verify('model/list', { includeHidden: true, limit: 5 }))
  assert.throws(() => verify('account/rateLimits/read', { modelProvider: 'other' }))
})

for (const [key,value] of Object.entries({
  sandbox_mode: 'workspace-write', approvals_reviewer: 'guardian_subagent', approval_policy: 'never',
  model_reasoning_effort: 'high', instructions: 'PRIVATE', developer_instructions: 'PRIVATE',
  model_instructions_file: 'PRIVATE', hooks: { SessionStart: [] }, plugins: { other: {} },
  skills: { enabled: true }, features: { ...responses()['config/read'].config.features, unknown: true },
  mcp_servers: undefined,
})) test('offline isolation rejects ' + key, async () => {
  const data = responses()
  Object.assign(data['config/read'].config, { [key]: value })
  await assert.rejects(preflight({ async call(m) { return data[m as keyof typeof data] } }, 'fake', [], fixture),
    e => e instanceof Error && !e.message.includes('PRIVATE'))
})

test('unavailable workspace display evidence fails and a display match never confirms strong identity', async () => {
  const data = responses()
  const client = { async call(m: string) { return data[m as keyof typeof data] } }
  await preflight(client, 'fake', [], fixture)
  assert.ok(liveReadiness().blockers.includes('WORKSPACE_ID_UNVERIFIED'))
  data['account/read'].account.workspaceName = ''
  await assert.rejects(preflight(client, 'fake', [], fixture))
})
