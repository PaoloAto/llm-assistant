import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '@jarvis/database'
import { initial, personalize, projects, vault, skills } from '../../packages/database/schema.ts'
import {
  workRequest,
  workFields,
  operation,
  progress,
  board,
  decision,
  proof,
  type Operation,
  type WorkFields,
  type WorkStatus,
} from '@jarvis/contracts'
import { setup } from './fixture.ts'
import { builtins } from './catalog.ts'

const base = {
  title: 'Scope tests',
  description: '<script>Fake</script>',
  due: null,
  criteria: ['Validate scope'],
}
const milestone = workFields.parse({ ...base, kind: 'milestone', code: 'M7' })
const task = {
  ...base,
  kind: 'task',
  priority: 'High',
  assignment: 'Codex',
  owner: '',
  milestone: null,
  tests: '',
  dependencies: [],
  recipe: null,
  runId: null,
} as const
const fields = (extras: object = {}) => workFields.parse({ ...task, ...extras })
const accepted = decision.parse({
  outcome: 'Accept',
  reviewer: 'Tester',
  summary: 'Regression suite checked',
  severity: 'None',
  candidate: 'abc',
  baseline: 'aaa',
  corrections: '',
  independent: true,
  findings: '',
})
const evidence = proof.parse({ category: 'Test result claim', summary: 'Ran isolated regression tests' })
const change = (op: Operation, revision = 0, project: string | null = null) => ({
  action: 'change' as const,
  requestId: randomUUID(),
  op,
  project,
  revision,
})
function temp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'task-fixture-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function context(t: TestContext) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const read = (id: string | null = null) => db.work.read({ action: 'read', project: null, id })
  const write = (op: Operation) => db.work.change(change(op, db.work.revision('personal'))).id
  const create = (f: WorkFields = fields()) => write({ type: 'create', fields: f })
  const move = (id: string, status: WorkStatus) => write({ type: 'move', id, status })
  const review = (id: string) => write({ type: 'review', id, value: accepted })
  function ready(id: string) {
    write({ type: 'check', id, index: 0, done: true })
    write({ type: 'evidence', id, value: evidence })
  }
  function complete(id: string) {
    move(id, 'In progress')
    ready(id)
    move(id, 'Awaiting review')
    review(id)
  }
  return { db, read, write, create, move, review, ready, complete }
}
test('strict commands reject execution, unknown fields, impossible dates, labels and bounds', () => {
  for (const extra of [
    { path: 'secret' },
    { command: 'whoami' },
    { grant: true },
    { provider: 'native' },
    { status: 'Completed' },
    { assignment: 'native' },
    { due: '2026-02-29' },
    { criteria: [] },
    { criteria: ['ok!', 'ok!'] },
    { priority: 'Highest' },
    { description: 'a'.repeat(3001) },
    { dependencies: Array(21).fill(randomUUID()) },
    { recipe: { id: 'SKILL-01' } },
    JSON.parse('{"__proto__":{"run":true}}'),
  ])
    assert.equal(workFields.safeParse({ ...task, ...extra }).success, false)
  assert.ok(!workFields.safeParse({ ...milestone, code: '../bad' }).success)
  assert.ok(!operation.safeParse({ type: 'move', id: randomUUID(), status: 'running' }).success)
  assert.ok(!proof.safeParse({ ...evidence, summary: 'x'.repeat(2001) }).success)
  assert.ok(!proof.safeParse({ ...evidence, category: 'Commit reference' }).success)
  assert.ok(!decision.safeParse({ ...accepted, corrections: 'Still broken' }).success)
  assert.ok(
    !workRequest.safeParse({ ...change({ type: 'create', fields: fields() }), approve: true }).success,
  )
  assert.equal(progress([]).percent, null)
})
test('completion is review-only and reopening keeps failed reviews and supersedes evidence', (t) => {
  const { read, write, create, move, review, ready } = context(t)
  const id = create()
  for (const status of ['Completed', 'Accepted', 'Delivered', 'Awaiting review'] as const)
    assert.throws(() => move(id, status))
  assert.throws(() => review(id))
  move(id, 'In progress')
  assert.throws(() => move(id, 'Awaiting review'), /NEEDS_PROOF/)
  ready(id)
  move(id, 'Awaiting review')
  assert.throws(() => write({ type: 'edit', id, fields: fields() }))
  write({
    type: 'review',
    id,
    value: { ...accepted, outcome: 'Request changes', corrections: 'Fix isolation' },
  })
  assert.equal(read(id).detail!.status, 'Changes requested')
  move(id, 'In progress')
  assert.throws(() => move(id, 'Awaiting review'))
  ready(id)
  move(id, 'Awaiting review')
  review(id)
  assert.equal(read().progress.percent, 100)
  move(id, 'Backlog')
  const detail = read(id)
  assert.equal(detail.progress.percent, 0)
  assert.equal(detail.detail!.evidence, null)
  assert.equal(detail.activity.filter((r) => r.decision).length, 2)
  assert.equal(JSON.stringify(read()).includes('Fix isolation'), false)
})
test('every dependency edit is atomic, unresolved work is blocked and reviewed dependents stay valid', (t) => {
  const { create, write, move, read, complete } = context(t)
  const a = create(),
    b = create(fields({ dependencies: [a] })),
    c = create(fields({ dependencies: [b] }))
  assert.equal(read().progress.blocked, 2)
  for (const d of [a, b, c, randomUUID()])
    assert.throws(() => write({ type: 'edit', id: a, fields: fields({ dependencies: [d] }) }))
  assert.equal(read().activity.length, 3)
  assert.throws(() => move(c, 'In progress'))
  complete(a)
  complete(b)
  assert.throws(() => move(a, 'Backlog'))
  assert.equal(read(c).detail!.status, 'Backlog')
  write({ type: 'edit', id: c, fields: fields() })
  assert.equal(read(c).cards.find((x) => x.id === c)!.blockers.length, 0)
})
test('milestone delivery freezes membership and 100 percent never self-accepts', (t) => {
  const { create, read, write, move, ready, complete, review } = context(t)
  const m = create(milestone)
  assert.equal(read().cards[0]!.progress!.percent, null)
  assert.throws(() => move(m, 'Delivered'))
  const a = create(fields({ milestone: m })),
    b = create(fields({ milestone: m }))
  assert.throws(() => create(fields({ milestone: a })))
  move(b, 'Cancelled')
  complete(a)
  assert.equal(read().progress.percent, 100)
  assert.equal(read(m).detail!.status, 'Planning')
  assert.throws(() => review(m))
  ready(m)
  move(m, 'Delivered')
  assert.throws(() => create(fields({ milestone: m })))
  assert.throws(() => move(a, 'Backlog'))
  move(m, 'Awaiting review')
  review(m)
  write({ type: 'archive', id: m, value: true })
  assert.throws(() => move(m, 'Planning'))
  write({ type: 'archive', id: m, value: false })
  move(m, 'Planning')
  move(a, 'Backlog')
  assert.equal(read().progress.percent, 0)
})
test('stale simultaneous dependencies and duplicate retries cannot create a cycle', async (t) => {
  const { api } = await setup(t)
  const post = (payload: object) => api('tasks', payload)
  const create = change({ type: 'create', fields: fields() })
  const a = (await post(create)).json().id
  assert.equal((await post(create)).json().error, 'DUPLICATE')
  const b = (await post(change(create.op, 1))).json().id
  const edit = (id: string, d: string) =>
    post(change({ type: 'edit', id, fields: fields({ dependencies: [d] }) }, 2))
  const responses = await Promise.all([edit(a, b), edit(b, a)])
  assert.deepEqual(responses.map((x) => x.statusCode).sort(), [200, 409])
  assert.equal(responses.find((x) => x.statusCode === 409)!.json().error, 'STALE_WORK')
})
test('session, origin, host, header, size, sanitized errors and operational logs', async (t) => {
  const { api, events } = await setup(t)
  const body = change({
    type: 'create',
    fields: fields({ description: 'credential-like-secret-value' }),
  })
  for (const [k, v] of Object.entries({
    origin: 'https://invalid.example',
    cookie: '',
    host: 'invalid',
    'x-jarvis': '',
  }))
    assert.equal((await api('tasks', body, { [k]: v })).statusCode, 403)
  assert.equal((await api('tasks', body)).statusCode, 200)
  for (const extra of [
    { shell: 'dir' },
    { auth: true },
    { execute: 'native' },
    { file: 'x'.repeat(30000) },
  ]) {
    const result = await api('tasks', { ...body, ...extra })
    assert.ok(result.statusCode >= 400 && result.statusCode < 500)
    assert.doesNotMatch(result.body, /credential-like/)
  }
  assert.doesNotMatch(JSON.stringify(events), /credential-like/)
})

test('project, Personal, immutable recipe and rehearsal isolation plus lifecycle of registry', async (t) => {
  const root = temp(t),
    { api } = await setup(t)
  async function register(name: string, revision: number) {
    const path = join(root, name)
    mkdirSync(path)
    return String((await api('projects', { revision, fields: { name, path } })).json().projects[0].id)
  }
  const a = await register('Alpha', 0),
    b = await register('Beta', 1)
  const old = (await api('skills', { action: 'save', spec: builtins[0]!.spec })).json().saved
  await api('skills', { action: 'save', base: old, spec: { ...builtins[0]!.spec, name: 'v2' } })
  const run = (
    await api('skills', {
      action: 'start',
      requestId: randomUUID(),
      project: a,
      selection: null,
      purpose: 'Offline only',
      recipe: old,
    })
  ).json().run
  const create = (project: string | null, extras: object) =>
    api('tasks', change({ type: 'create', fields: fields(extras) }, 0, project))
  const linked = { recipe: old, runId: run.runId }
  const id = (await create(a, linked)).json().id
  assert.ok(id)
  for (const project of [b, null]) {
    for (const extra of [
      linked,
      { dependencies: [id] },
      { milestone: id },
      { recipe: { ...old, version: 3 } },
      { recipe: old, runId: randomUUID() },
    ])
      assert.ok((await create(project, extra)).statusCode >= 400)
    assert.ok((await api('tasks', { action: 'read', project, id })).statusCode >= 400)
  }
  await api('skills', { action: 'archive', id: old.id, value: true })
  assert.equal((await create(b, { recipe: old })).statusCode, 409)
  const result = board.parse((await api('tasks', { action: 'read', project: a, id })).json())
  assert.equal(result.detail!.status, 'Backlog')
  assert.deepEqual(result.detail!.fields, fields(linked))
})
test('archive and removal keep task history isolated from Personal', (t) => {
  const { db, read } = context(t)
  const project = db.register(
    { name: 'Project', path: '/demo' } as Parameters<Store['register']>[0],
    '1:2:3',
    0,
  ).projects[0]!.id
  const command = change({ type: 'create', fields: fields() }, 0, project)
  db.work.change(command)
  db.update(project, { revision: 1, archived: true })
  assert.throws(() => db.work.change({ ...command, revision: 1, requestId: randomUUID() }))
  db.remove(project, 2)
  assert.equal(read().cards.length, 0)
  assert.equal(db.work.read({ action: 'read', project, id: null }).cards.length, 1)
})
test('knowledge link stores only digests and verifies against current scoped revisions', async (t) => {
  const root = temp(t),
    { api } = await setup(t)
  const { vault } = (
    await api('knowledge', { action: 'connect', path: root, mode: 'initialize' })
  ).json()
  const { note } = (
    await api('knowledge', {
      action: 'create',
      token: vault.token,
      project: null,
      title: 'Note',
      category: 'Note',
      content: 'private-raw-data',
      tags: '',
    })
  ).json()
  const id = (await api('tasks', change({ type: 'create', fields: fields() }))).json().id
  const link = change({ type: 'link', id, note: { id: note.id, revision: note.revision } }, 1)
  assert.equal((await api('tasks', link)).statusCode, 200)
  const verify = { action: 'verify', project: null, id, revision: 2 }
  assert.equal((await api('tasks', verify)).statusCode, 200)
  const dir = join(root, 'JARVIS', 'Personal')
  writeFileSync(join(dir, readdirSync(dir)[0]!), 'Changed')
  assert.ok((await api('tasks', verify)).statusCode >= 400)
  assert.doesNotMatch(
    (await api('tasks', { action: 'read', project: null, id })).body,
    /private-raw-data/,
  )
})
function legacy(t: TestContext) {
  const file = join(temp(t), 'legacy.sqlite'),
    sql = new DatabaseSync(file),
    now = new Date().toISOString()
  sql.exec(initial)
  sql.prepare("INSERT INTO settings VALUES(1,'mock',1,?,?)").run(now, now)
  sql.exec(personalize + projects + vault + skills)
  const project = randomUUID(),
    token = randomUUID(),
    room = randomUUID(),
    workflow = randomUUID()
  sql
    .prepare('INSERT INTO projects VALUES(?,?,?,?,0,0,?,?,NULL)')
    .run(project, '/demo', '1:2:3', JSON.stringify({ name: 'Before' }), now, now)
  sql.prepare("UPDATE settings SET activeProjectId=?,theme='light'").run(project)
  sql
    .prepare("INSERT INTO conversations VALUES(?,?,'Previous','mock','empty',?,?,?)")
    .run(room, randomUUID(), now, now, project)
  sql.prepare('INSERT INTO vault VALUES(1,?)').run(
    JSON.stringify({
      root: { path: '/notes', identity: '1:2:4' },
      token,
      managed: null,
      connected: true,
    }),
  )
  sql.exec("INSERT INTO managed_notes VALUES('folder','kept.md')")
  for (const item of [...builtins, { ...builtins[8]!, id: workflow, builtin: false }]) {
    sql.prepare('INSERT INTO recipes VALUES(?,?,1,0)').run(item.id, +item.builtin)
    sql.prepare('INSERT INTO editions VALUES(?,1,?)').run(item.id, JSON.stringify(item.spec))
  }
  const runId = randomUUID(),
    ref = { id: 'SKILL-01', version: 1 }
  sql.prepare('INSERT INTO rehearsals VALUES(?,?,?,?,?)').run(
    runId,
    randomUUID(),
    ref.id,
    1,
    JSON.stringify({
      runId,
      recipe: ref,
      project,
      sources: [],
      started: now,
      updated: now,
      steps: [{ ...ref, state: 'awaiting review' }],
      state: 'awaiting review',
      bytes: 100,
      failure: null,
    }),
  )
  sql.close()
  return { file, project, room, token, workflow }
}
test('populated exact schema 5 upgrades and preserves all prior domains across repeated starts', (t) => {
  const { file, project, room, token, workflow } = legacy(t)
  for (let i = 0; i < 3; i++) {
    const db = new Store(file)
    try {
      assert.equal(db.migrated, !i)
      assert.equal(db.active(), project)
      assert.equal(db.get(room).title, 'Previous')
      assert.equal(db.settings().theme, 'light')
      assert.ok(db.owned('folder').has('kept.md'))
      assert.equal(db.vault()?.token, token)
      assert.ok(db.recipes.library().find((x) => x.id === workflow)?.favorite)
      assert.equal(db.recipes.history()[0]?.state, 'interrupted')
      if (!i) db.work.change(change({ type: 'create', fields: fields() }, 0, project))
      assert.equal(db.work.read({ action: 'read', project, id: null }).cards.length, 1)
    } finally {
      db.close()
    }
  }
  const check = new DatabaseSync(file)
  try {
    assert.equal(check.prepare('PRAGMA foreign_key_check').get(), undefined)
    assert.equal(check.prepare('PRAGMA user_version').get()?.user_version, 6)
  } finally {
    check.close()
  }
})
test('failed v5 row validation rolls back all new objects', (t) => {
  const { file } = legacy(t)
  const db = new DatabaseSync(file)
  db.exec("UPDATE editions SET spec='{}'")
  db.close()
  assert.throws(() => new Store(file))
  const check = new DatabaseSync(file)
  try {
    assert.equal(check.prepare('PRAGMA user_version').get()?.user_version, 5)
    assert.equal(check.prepare("SELECT 1 FROM sqlite_schema WHERE name='work'").get(), undefined)
  } finally {
    check.close()
  }
})
test('activity pagination returns disjoint pages and no verbose board payloads', (t) => {
  const { db, create, write, read } = context(t)
  const id = create()
  for (let i = 0; i < 25; i++) write({ type: 'evidence', id, value: evidence })
  const page = read(id)
  assert.equal(page.activity.length, 20)
  assert.equal(
    db.work.read({ action: 'read', id, project: null, before: page.activity[19]!.seq }).activity.length,
    6,
  )
  assert.doesNotMatch(JSON.stringify(read()), /Ran isolated/)
})
test('reported independent acceptance is scoped to a reviewed edition and cannot survive rejection or reopening', (t) => {
  const { create, read, write, ready, move, complete } = context(t)
  const id = create()
  assert.throws(() => proof.parse({ ...evidence, summary: '............' }))
  move(id, 'In progress')
  ready(id)
  move(id, 'Awaiting review')
  write({
    type: 'review',
    id,
    value: { ...accepted, outcome: 'Reject', corrections: 'Rework required' },
  })
  assert.equal(read(id).detail?.independent, false)
  assert.equal(read(id).detail?.status, 'Backlog')
  complete(id)
  assert.equal(read(id).detail?.independent, true)
  write({ type: 'archive', id, value: true })
  assert.throws(() => move(id, 'Backlog'))
  write({ type: 'archive', id, value: false })
  move(id, 'Backlog')
  assert.equal(read(id).detail?.independent, false)
  assert.equal(read(id).activity.filter((x) => x.decision).length, 2)
})
test('changing membership invalidates milestone evidence, and cancelled-only work has no percentage', (t) => {
  const { create, read, write, move, complete, ready } = context(t)
  const m = create(milestone),
    a = create(fields({ milestone: m }))
  complete(a)
  ready(m)
  const b = create(fields({ milestone: m }))
  assert.equal(read(m).detail?.evidence, null)
  assert.throws(() => move(m, 'Delivered'))
  write({ type: 'edit', id: b, fields: fields() })
  move(a, 'Backlog')
  move(a, 'Cancelled')
  const result = read().cards.find((x) => x.id === m)?.progress
  assert.equal(result?.cancelled, 1)
  assert.equal(result?.percent, null)
  assert.throws(() => ready(m))
})
test('failure inside the activity insert rolls back task and dependency edits', (t) => {
  const file = join(temp(t), 'rollback.sqlite')
  let db = new Store(file)
  const a = db.work.change(change({ type: 'create', fields: fields() })).id
  const b = db.work.change(change({ type: 'create', fields: fields({ dependencies: [a] }) }, 1)).id
  db.close()
  db = new Store(file)
  try {
    const op = change({ type: 'edit', id: b, fields: fields() }, 2)
    // Inject a storage-layer NOT NULL failure after edge replacement, below HTTP validation.
    Object.assign(op, { requestId: null })
    assert.throws(() => db.work.change(op))
    assert.equal(
      db.work.read({ action: 'read', project: null, id: b }).cards.find((x) => x.id === b)?.blockers[0],
      a,
    )
    assert.equal(db.work.revision('personal'), 2)
    db.work.validate()
  } finally {
    db.close()
  }
})
