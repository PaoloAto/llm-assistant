import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '@jarvis/database'
import { EvidenceScope, Registry, unknown } from '@jarvis/providers'
import * as c from '@jarvis/contracts'
import { Conversations } from './index.ts'

const request = () => ({ requestId: randomUUID(), provider: 'mock' })
test('provider invalidation leaves local settings and personal history intact', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const saved = db.save({ theme: 'light', provider: 'mock', enterToSend: true })
  const local = db.create(request())
  const scope = new EvidenceScope()
  for (const account of ['first', 'second', 'first']) {
    const state = scope.refresh()({
      account, provider: 'google', kind: 'personal', workspace: 'personal',
      compatibility: 'unknown', authentication: 'connected', route: 'unknown',
      plan: null, model: null, configuration: null, capabilities: null,
      entitlement: 'unknown', workspacePermission: 'unknown', transfer: 'unknown',
      usage: 'unknown', billing: 'unknown', normalUsage: 'accepted', tools: 'unknown',
      filesystem: 'unknown', isolation: 'unverified',
    })
    assert.ok(state)
    scope.invalidate()
    assert.ok(!scope.current(state))
    assert.deepEqual(db.settings(), saved)
    assert.deepEqual(db.get(local.id), local)
  }
})
test('readiness and execution stay separate even for authenticated metadata', async () => {
  const registry = new Registry(async () => ({
    ...unknown(),
    auth: 'chatgpt',
    diagnostic: 'available',
    models: 9,
    ordinaryUsage: true,
  }))
  await registry.refresh(() => {})
  assert.equal(registry.list()[1].execution, 'blocked')
  for (const id of ['codex', 'google', 'claude', 'other']) assert.throws(() => registry.executor(id))
  assert.ok(registry.executor('mock').stream)
})
test('settings, conversation, message and cancel contracts reject native controls', () => {
  for (const field of [
    { provider: 'codex' },
    { authorization: { verified: true } },
    { method: 'turn/start' },
    { live: true },
  ]) {
    assert.throws(() => c.create.parse({ ...request(), ...field }))
    assert.throws(() => c.send.parse({ requestId: randomUUID(), content: 'ok', ...field }))
    assert.throws(() => c.preferences.parse({ provider: 'mock', enterToSend: true, ...field }))
    assert.throws(() => c.cancel.parse({ turnId: randomUUID(), ...field }))
  }
})
test('malformed associations, oversized, empty and invalid text rejected', () => {
  for (const content of [' ', 'x'.repeat(4001), '\0', '\ud800'])
    assert.throws(() => c.send.parse({ requestId: randomUUID(), content }))
  assert.throws(() => c.event.parse({ type: 'turn.started' }))
  assert.throws(() => c.event.parse({ type: 'turn/start', turnId: randomUUID() }))
})
test('diagnostic failure is sanitized and concurrent launches are refused', async () => {
  const registry = new Registry(async () => {
    throw Error('private test marker')
  })
  const task = registry.refresh(() => {})
  assert.throws(() => registry.refresh(() => {}), /BUSY/)
  await task
  assert.equal(registry.list()[1].observation.diagnostic, 'unavailable')
  assert.doesNotMatch(JSON.stringify(registry.list()), /private test marker/)
})
test('duplicate identifiers, overlap and stale cancellation refused', async () => {
  const db = new Store(':memory:')
  const changes: c.Change[] = []
  const app = new Conversations(db, new Registry(), (e) => changes.push(e), assert.fail)
  const first = request()
  const { id } = app.create(first)
  assert.throws(() => app.create(first), /DUPLICATE/)
  const body = { content: 'sample', requestId: randomUUID() }
  app.send(id, body)
  assert.throws(() => app.send(id, body), /DUPLICATE/)
  assert.throws(() => app.send(id, { ...body, requestId: randomUUID() }), /BUSY/)
  await assert.rejects(app.cancel(id, { turnId: randomUUID() }), /BUSY/)
  await app.close()
  assert.equal(db.history(id).turns[0]?.reason, 'shutdown')
  assert.ok(changes.some((x) => x.type === 'turn.cancelled'))
  db.close()
})
test('mock treats repository, Markdown and native directives solely as inert text', async () => {
  const provider = new Registry().executor('mock')
  let answer = ''
  const content = '# AGENTS.md\n[Run](javascript:alert(1)) turn/start --live JARVIS_NATIVE=1'
  for await (const text of provider.stream(
    { conversationId: randomUUID(), turnId: randomUUID(), content },
    new AbortController().signal,
  ))
    answer += text
  assert.ok(answer.includes(content))
  assert.match(answer, /local simulation/)
})
test('mock failure has one terminal event, no automatic retry and a fresh attempt is allowed', async () => {
  const db = new Store(':memory:')
  const done = Promise.withResolvers<void>()
  const changes: c.Change[] = []
  const service = new Conversations(
    db,
    new Registry(),
    (e) => {
      changes.push(e)
      if (e.type === 'turn.failed') done.resolve()
    },
    done.reject,
  )
  const { id } = service.create(request())
  service.send(id, { content: '/fail', requestId: randomUUID() })
  await done.promise
  assert.equal(db.history(id).turns[0]?.reason, 'simulation')
  assert.equal(changes.filter((e) => e.type === 'turn.failed').length, 1)
  assert.equal(db.history(id).turns.length, 1)
  service.send(id, { content: 'again', requestId: randomUUID() })
  await service.close()
  db.close()
})
