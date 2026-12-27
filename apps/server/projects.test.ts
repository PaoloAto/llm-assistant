import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  readFileSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setup } from './fixture.ts'
import { directory } from './workspace.ts'
import { WebSocket } from 'ws'
import { once } from 'node:events'

async function context(t: TestContext) {
  const env = await setup(t)
  const base = mkdtempSync(join(tmpdir(), 'jarvis-project-'))
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))
  const folder = (name: string) => {
    const path = join(base, name)
    mkdirSync(path)
    return path
  }
  const path = folder('First')
  const fields = { name: 'Example', path }
  const item = (id: string) => 'projects/' + id
  const get = async () => (await env.api('projects')).json()
  const add = async (dir = path) =>
    (
      await env.api('projects', { revision: (await get()).revision, fields: { ...fields, path: dir } })
    ).json().projects[0].id as string
  const select = async (projectId: string | null) =>
    env.api('projects/active', { projectId, revision: (await get()).revision })
  const edit = async (id: string, patch: object) =>
    env.app.inject({
      url: '/api/' + item(id),
      headers: env.headers,
      method: 'PATCH',
      payload: { revision: (await get()).revision, ...patch },
    })
  const chat = async (projectId: string | null) =>
    'conversations/' +
    (await env.api('conversations', { provider: 'mock', projectId, requestId: randomUUID() })).json().id
  const remove = async (id: string) =>
    env.api(item(id) + '/remove', { confirm: true, revision: (await get()).revision })
  return { ...env, folder, base, path, fields, add, get, select, edit, chat, remove }
}

test('registry is authenticated and origin protected, including status and removal', async (t) => {
  const { api, add } = await context(t)
  const key = await add()
  for (const path of [
    'projects',
    'projects/' + key,
    'projects/' + key + '/repository',
    'projects/active',
    'projects/' + key + '/remove',
  ]) {
    const body = /active|remove/.test(path) ? {} : undefined
    assert.equal((await api(path, body, { cookie: '' })).statusCode, 403)
    assert.equal((await api(path, body, { origin: 'https://example.invalid' })).statusCode, 403)
  }
})
test('registration canonicalizes, reads a non-Git directory and exposes no filesystem identity', async (t) => {
  const { add, path, api, events } = await context(t)
  const id = await add()
  const row = (await api('projects/' + id)).json()
  assert.equal(row.path, (await directory(path)).path)
  assert.ok(!('identity' in row))
  assert.equal((await api('projects/' + id + '/repository')).json().state, 'folder')
  assert.ok(!events.join('').includes(path))
})
test('duplicate, trailing separator, Windows case and archived aliases rejected', async (t) => {
  const { add, edit, api, fields } = await context(t)
  const id = await add()
  await edit(id, { archived: true })
  for (const path of [
    fields.path,
    fields.path + '/',
    ...(process.platform === 'win32' ? [fields.path.toUpperCase()] : []),
  ]) {
    assert.equal(
      (await api('projects', { fields: { ...fields, path }, revision: 2 })).json().error,
      'DUPLICATE',
    )
  }
})
test('invalid, nonexistent, injected, linked and file paths give fixed errors', async (t) => {
  const { api, fields, path, base } = await context(t)
  const alias = join(base, 'alias')
  symlinkSync(path, alias, 'junction')
  const file = join(path, 'file')
  writeFileSync(file, 'content')
  for (const bad of [
    '',
    '../',
    '-C /',
    '\\\\host\\share',
    '//host/share',
    path + '/../First',
    file,
    path + '/missing',
    alias,
    alias + '/child',
    path + '\0',
    path + '\nwhoami',
  ]) {
    const r = await api('projects', { fields: { ...fields, path: bad }, revision: 0 })
    assert.ok([400, 422].includes(r.statusCode))
    assert.deepEqual(Object.keys(r.json()), ['error'])
    assert.ok(!r.body.includes(base))
  }
})
test('missing, replaced and junction-swapped projects fail closed until explicitly relinked', async (t) => {
  const { add, path, api, edit, fields } = await context(t)
  const id = await add()
  const state = async () => (await api('projects/' + id + '/repository')).json().state
  renameSync(path, path + '-old')
  assert.equal(await state(), 'unavailable')
  symlinkSync(path + '-old', path, 'junction')
  assert.equal(await state(), 'unavailable')
  unlinkSync(path)
  mkdirSync(path)
  assert.equal(await state(), 'unavailable')
  assert.equal((await edit(id, { fields: { ...fields, path: path + '-old' } })).statusCode, 200)
  assert.equal(await state(), 'folder')
})
test('inaccessible directory errors are normalized without disclosing the path', async (t) => {
  const { path } = await context(t)
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    chmodSync(path, 0)
    try {
      await assert.rejects(directory(path), { message: 'PATH_UNAVAILABLE' })
    } finally {
      chmodSync(path, 0o700)
    }
  } else {
    const fs = await import('node:fs')
    const module = await import('node:module')
    const denied = t.mock.method(fs.default.promises, 'opendir', async () => {
      throw Object.assign(Error(path), { code: 'EACCES' })
    })
    module.syncBuiltinESMExports()
    try {
      await assert.rejects(directory(path), { message: 'PATH_UNAVAILABLE' })
    } finally {
      denied.mock.restore()
      module.syncBuiltinESMExports()
    }
  }
})
test('invalid IDs, unknown keys, extra fields and arbitrary operations rejected', async (t) => {
  const { api, fields } = await context(t)
  assert.equal((await api('projects/invalid')).statusCode, 400)
  assert.equal((await api('projects/' + randomUUID() + '/repository')).statusCode, 404)
  assert.equal((await api('projects/active', { projectId: randomUUID(), revision: 0 })).statusCode, 404)
  for (const extra of [
    { token: 'x' },
    { provider: 'codex' },
    { args: ['fetch'] },
    { command: 'status' },
    { preferredProvider: 'unknown' },
    { description: 'token=hidden' },
    { remote: 'https://secret@example.invalid/org/repo' },
    { remote: 'https://example.invalid/u/r?q=hidden' },
    { remote: 'file:///etc/passwd' },
  ]) {
    assert.equal(
      (await api('projects', { revision: 0, fields: { ...fields, ...extra } })).statusCode,
      400,
    )
  }
  assert.equal((await api('projects', { fields, revision: 0, grant: true })).statusCode, 400)
})
test('edit, favorite and optimistic concurrency never silently replace newer data', async (t) => {
  const { add, edit, get, fields, api } = await context(t)
  const id = await add()
  await edit(id, { favorite: true })
  await edit(id, {
    fields: { ...fields, name: 'New', kind: 'Web', tags: ['test'], description: 'Preview' },
  })
  const before = await get()
  assert.equal(before.projects[0].name, 'New')
  assert.equal(before.projects[0].favorite, true)
  assert.equal((await api('projects/active', { projectId: id, revision: 1 })).statusCode, 409)
  assert.equal((await edit(id, { revision: 2, favorite: false })).statusCode, 409)
  assert.deepEqual(await get(), before)
  assert.equal((await edit(id, { favorite: false })).json().projects[0].favorite, false)
})
test('project history, list, message and cancel stay in the active scope', async (t) => {
  const { api, add, select, chat, folder } = await context(t)
  const general = await chat(null)
  const a = await add(),
    b = await add(folder('Next'))
  await select(a)
  const first = await chat(a)
  await select(b)
  const second = await chat(b)
  for (const [projectId, visible, hidden] of [
    [null, general, first],
    [a, first, second],
    [b, second, general],
  ] as const) {
    await select(projectId)
    assert.equal((await api(visible)).statusCode, 200)
    assert.equal((await api(hidden)).statusCode, 404)
    assert.equal((await api(hidden, undefined, { 'x-jarvis-snapshot': '1' })).json(), null)
    assert.equal(
      (await api(hidden + '/messages', { requestId: randomUUID(), content: 'secret' })).statusCode,
      404,
    )
    assert.equal((await api(hidden + '/cancel', { turnId: randomUUID() })).statusCode, 404)
    const rows = (await api('conversations')).json()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].projectId, projectId)
  }
  assert.equal(
    (await api('conversations', { requestId: randomUUID(), provider: 'mock', projectId: a })).statusCode,
    409,
  )
})
test('archiving preserves history and detaches active scope, restore makes history visible', async (t) => {
  const { add, api, select, chat, edit, get } = await context(t)
  const id = await add()
  await select(id)
  const room = await chat(id)
  await edit(id, { archived: true })
  assert.equal((await get()).activeProjectId, null)
  assert.equal((await select(id)).statusCode, 404)
  assert.equal((await api(room)).statusCode, 404)
  assert.equal((await api('projects/' + id + '/repository')).statusCode, 404)
  assert.equal(
    (await api('projects/' + id + '/repository', undefined, { 'x-jarvis-snapshot': '1' })).json().state,
    'unavailable',
  )
  await edit(id, { archived: false })
  await select(id)
  assert.equal((await api(room)).json().conversation.projectId, id)
})
test('confirmed removal detaches history and never deletes files', async (t) => {
  const { add, chat, path, api, select, remove, get } = await context(t)
  const file = join(path, 'keep')
  writeFileSync(file, 'untouched')
  const id = await add()
  await select(id)
  const room = await chat(id)
  assert.equal((await api('projects/' + id + '/remove', { revision: 2 })).statusCode, 400)
  assert.equal((await remove(id)).statusCode, 200)
  assert.equal((await get()).activeProjectId, null)
  assert.equal((await api(room)).json().conversation.projectId, null)
  assert.equal(readFileSync(file, 'utf8'), 'untouched')
  assert.equal((await api('projects/' + id + '/repository')).statusCode, 404)
})
test('provider preferences and project files cannot enter the Mock prompt or authorize native execution', async (t) => {
  const { add, edit, fields, api, select, chat, events } = await context(t)
  const id = await add()
  writeFileSync(join(fields.path, 'hidden'), 'private source')
  await edit(id, {
    fields: { ...fields, name: 'private name', preferredProvider: 'codex', preferredModel: 'future' },
  })
  await select(id)
  assert.equal(
    (await api('conversations', { requestId: randomUUID(), projectId: id, provider: 'codex' }))
      .statusCode,
    400,
  )
  const room = await chat(id)
  await api(room + '/messages', { content: 'hello', requestId: randomUUID() })
  assert.equal((await edit(id, { archived: true })).statusCode, 409)
  await t.waitFor(() => assert.ok(events.includes('turn.completed')), { timeout: 5000 })
  const history = await api(room)
  assert.equal(history.json().conversation.provider, 'mock')
  assert.doesNotMatch(history.body, /private source|private name|future/)
  assert.equal((await api('providers')).json()[1].execution, 'blocked')
})
test('a stale socket stops receiving deltas and catalog IDs after a project switch', async (t) => {
  const ctx = await setup(t, true)
  const base = mkdtempSync(join(tmpdir(), 'jarvis-stream-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const { api, session, headers } = ctx
  const general = await ctx.create()
  const ws = new WebSocket('ws://' + session.host + '/events', {
    headers: { origin: session.origin, cookie: headers.cookie },
  })
  t.after(() => ws.close())
  await once(ws, 'open')
  ws.send(JSON.stringify({ type: 'subscribe', conversationId: general.split('/')[1] }))
  await once(ws, 'message')
  await api(general + '/messages', { requestId: randomUUID(), content: 'long'.repeat(50) })
  const id = (await api('projects', { revision: 0, fields: { name: 'Example', path: base } })).json()
    .projects[0].id
  const frames: string[] = []
  ws.on('message', (m) => frames.push(m.toString()))
  await api('projects/active', { revision: 1, projectId: id })
  await t.waitFor(() => assert.ok(frames.some((m) => m.includes('"revision":2'))))
  const end = frames.length
  await t.waitFor(() => assert.ok(ctx.events.includes('turn.completed')), { timeout: 8000 })
  assert.equal(frames.slice(end).length, 0)
})
