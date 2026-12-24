import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { spawnSync } from 'node:child_process'
import { setup, navigation } from './fixture.ts'

test('health, direct navigation and authenticated status', async (t) => {
  const { api, home, app, headers } = await setup(t)
  assert.equal(
    (await app.inject({ url: '/api/health', headers: { host: headers.host } })).statusCode,
    200,
  )
  assert.match(String(home.headers['set-cookie']), /HttpOnly; SameSite=Strict/)
  assert.equal((await api('system/status')).json().storage, 'connected')
  assert.equal((await api('system/status', undefined, { cookie: '' })).statusCode, 403)
})
test('no cross-site or embedded session bootstrap, rebinding or ambient mutation', async (t) => {
  const { app, api, headers } = await setup(t)
  for (const extra of [
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-dest': 'iframe' },
    { host: 'attacker.invalid' },
    { origin: 'null' },
  ]) {
    const result = await app.inject({
      url: '/',
      headers: { host: headers.host, ...navigation, ...extra },
    })
    assert.equal(result.statusCode, 403)
    assert.equal(result.headers['set-cookie'], undefined)
  }
  for (const extra of [
    { origin: 'https://other.invalid' },
    { origin: '' },
    { 'x-jarvis': '' },
    { cookie: 'bad' },
  ] as Record<string, string>[]) {
    const response = await api('conversations', { provider: 'mock', requestId: randomUUID() }, extra)
    assert.equal(response.statusCode, 403)
    assert.equal(response.headers['access-control-allow-origin'], undefined)
  }
})
test('provider refresh is read-only, throttled and fail closed', async (t) => {
  const { api } = await setup(t)
  assert.equal((await api('providers')).json()[1].execution, 'blocked')
  const path = 'providers/codex/diagnostics'
  assert.equal((await api(path, { method: 'turn/start' })).statusCode, 400)
  assert.equal((await api(path, {})).statusCode, 200)
  assert.equal((await api(path, {})).statusCode, 409)
  assert.equal((await api('providers')).json()[1].observation.diagnostic, 'unavailable')
})
test('unavailable diagnostics preserve Mock storage and reject client-supplied profiles', async (t) => {
  const { api, create } = await setup(t)
  const path = 'providers/codex/diagnostics'
  for (const body of [{ version: '0.180.0' }, { execution: 'enabled' }, { grant: true }, { args: [] }])
    assert.equal((await api(path, body)).statusCode, 400)
  assert.equal((await api(path, {})).statusCode, 200)
  const info = (await api('providers')).json()[1]
  assert.equal(info.observation.diagnostic, 'unavailable')
  assert.equal(info.execution, 'blocked')
  assert.equal(
    (await api('conversations', { provider: 'codex', requestId: randomUUID() })).statusCode,
    400,
  )
  const chat = await create()
  assert.equal((await api(chat)).json().conversation.provider, 'mock')
})
test('create, list, send, complete and retrieve history with durable request IDs', async (t) => {
  const { api, create, events } = await setup(t)
  const path = await create()
  assert.equal((await api('conversations')).json().length, 1)
  const body = { content: 'private marker', requestId: randomUUID() }
  assert.equal((await api(path + '/messages', body)).statusCode, 200)
  assert.equal((await api(path + '/messages', body)).statusCode, 409)
  for (let i = 0; i < 100 && !events.includes('turn.completed'); i++) await wait(75)
  const history = (await api(path)).json()
  assert.equal(history.messages[1].state, 'completed')
  assert.equal((await api(path + '/messages', body)).statusCode, 409)
  assert.doesNotMatch(JSON.stringify(events), /private marker/)
})
test('only matching turn can be stopped', async (t) => {
  const { api, create } = await setup(t)
  const path = await create()
  await api(path + '/messages', { content: 'stop', requestId: randomUUID() })
  const turnId = (await api(path)).json().turns[0].id
  assert.equal((await api(path + '/cancel', { turnId: randomUUID() })).statusCode, 409)
  assert.equal((await api(path + '/cancel', { turnId })).json().status, 'cancelled')
})
test('strict routes, body limits, normalized errors and forbidden native payloads', async (t) => {
  const { api, create } = await setup(t)
  const path = await create()
  for (const url of ['conversations/bad', 'settings?grant=true', 'providers?rpc=turn/start']) {
    assert.equal((await api(url)).statusCode, 400)
  }
  assert.equal((await api('conversations/' + randomUUID())).statusCode, 404)
  assert.equal((await api('turn/start', {})).statusCode, 404)
  for (const payload of [
    { provider: 'codex' },
    { grant: { valid: true } },
    { method: 'thread/start' },
    { content: 'A'.repeat(26000) },
  ]) {
    const response = await api(path + '/messages', {
      requestId: randomUUID(),
      content: 'private',
      ...payload,
    })
    assert.deepEqual(response.json(), { error: 'INVALID_INPUT' })
  }
  assert.equal(
    (await api('conversations', { provider: 'codex', requestId: randomUUID() })).statusCode,
    400,
  )
  assert.equal((await api(path)).json().turns.length, 0)
})
test('only supported settings persist', async (t) => {
  const { api } = await setup(t)
  assert.equal((await api('settings', { provider: 'mock', enterToSend: false })).statusCode, 200)
  assert.equal((await api('settings', { provider: 'codex', enterToSend: true })).statusCode, 400)
  assert.equal((await api('settings')).json().enterToSend, false)
})
test('native environment flags and CLI options cannot launch a conversation', () => {
  const result = spawnSync(process.execPath, ['scripts/dev.mjs', '--live'], {
    env: { ...process.env, JARVIS_NATIVE: 'true' },
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /without arguments/)
})
test('appearance rejects invalid, extra and authority fields and preserves prior settings', async (t) => {
  const { api } = await setup(t)
  const payload = {
    provider: 'mock',
    enterToSend: true,
    theme: 'light',
    reducedMotion: true,
    sidebarCollapsed: true,
  }
  const saved = await api('settings', payload)
  assert.equal(saved.statusCode, 200)
  for (const invalid of [
    { theme: 'auto' },
    { theme: null },
    { theme: '"><script>' },
    { sidebarCollapsed: 1 },
    { reducedMotion: 'yes' },
    { provider: 'codex' },
    { native: true },
  ]) {
    assert.equal((await api('settings', { ...payload, ...invalid })).statusCode, 400)
  }
  assert.deepEqual((await api('settings')).json(), saved.json())
})
