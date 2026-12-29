import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '@jarvis/database'
import {
  projectInput,
  workItem,
  type Operation,
  type WorkStatus,
  type WorkItem,
} from '@jarvis/contracts'
import { setup } from './fixture.ts'
import { builtins } from './catalog.ts'

const common = { title: 'Recovery sample', description: '', due: null, criteria: ['Check output'] }
const task = {
  ...common,
  kind: 'task' as const,
  priority: 'Normal' as const,
  assignment: 'Owner' as const,
  owner: '',
  tests: '',
  dependencies: [],
  recipe: null,
  runId: null,
  milestone: null,
}
const milestone = { ...common, kind: 'milestone' as const, code: 'First' }
const proof = { category: 'Owner note' as const, summary: 'Reviewed synthetic output' }
const decision = {
  reviewer: 'Tester',
  independent: true,
  outcome: 'Accept' as const,
  summary: 'All checks confirmed',
  severity: 'None' as const,
  candidate: '',
  baseline: '',
  findings: '',
  corrections: '',
}
function temporary(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'work-recovery-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function client(db: Store, project: string | null = null) {
  const write = (op: Operation) =>
    db.work.change({
      action: 'change',
      op,
      project,
      requestId: randomUUID(),
      revision: db.work.revision(project ?? 'personal'),
    }).id
  const read = (id: string) => db.work.read({ action: 'read', project, id }).detail!
  const create = (fields: WorkItem['fields'] = task) => write({ type: 'create', fields })
  const move = (id: string, status: WorkStatus) => write({ type: 'move', id, status })
  const check = (id: string) => write({ type: 'check', id, index: 0, done: true })
  const claim = (id: string) => write({ type: 'evidence', id, value: proof })
  const accept = (id: string) => write({ type: 'review', id, value: decision })
  const prepare = (id: string) => {
    const isTask = read(id).fields.kind === 'task'
    if (isTask) move(id, 'In progress')
    claim(id)
    check(id)
    if (!isTask) move(id, 'Delivered')
    move(id, 'Awaiting review')
  }
  const complete = (id: string) => {
    prepare(id)
    accept(id)
  }
  return { write, read, create, move, check, claim, accept, prepare, complete }
}
function seed(t: TestContext, fn: (c: ReturnType<typeof client>, db: Store) => string) {
  const file = join(temporary(t), 'work.sqlite')
  const db = new Store(file)
  try {
    return { file, id: fn(client(db), db) }
  } finally {
    db.close()
  }
}
function alter(file: string, fn: (sql: DatabaseSync) => void) {
  const sql = new DatabaseSync(file)
  try {
    fn(sql)
    assert.equal(sql.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  } finally {
    sql.close()
  }
}
function patch(sql: DatabaseSync, id: string, changes: Partial<WorkItem>) {
  const item = workItem.parse(
    JSON.parse(String(sql.prepare('SELECT doc FROM work WHERE id=?').get(id)!.doc)),
  )
  sql.prepare('UPDATE work SET doc=? WHERE id=?').run(JSON.stringify({ ...item, ...changes }), id)
}
function refuses(file: string, observe?: (db: Store) => void) {
  let opened = false
  assert.throws(() => {
    const db = new Store(file)
    opened = true
    try {
      observe?.(db)
    } finally {
      db.close()
    }
  }, /Invalid work history/)
  assert.equal(opened, false)
}

test('M7-AUD-01 fabricated independent completion must not publish 100% progress', (t) => {
  const { file, id } = seed(t, (c) => {
    const id = c.create(),
      item = c.read(id)
    assert.equal(item.status, 'Backlog')
    assert.deepEqual(item.checks, [false])
    assert.equal(item.evidence, null)
    return id
  })
  alter(file, (sql) => patch(sql, id, { status: 'Completed', independent: true }))
  refuses(file, (db) => {
    const result = db.work.read({ action: 'read', project: null, id })
    t.diagnostic(
      JSON.stringify({
        status: result.detail?.status,
        percent: result.progress.percent,
        checks: result.detail?.checks,
        evidence: result.detail?.evidence,
        independent: result.detail?.independent,
        reviews: result.activity.filter((x) => x.decision).length,
      }),
    )
  })
})
test('M7-AUD-02A phantom evidence must not authorize review after restart', (t) => {
  const { file, id } = seed(t, (c) => c.create())
  alter(file, (sql) => patch(sql, id, { status: 'In progress', checks: [true], evidence: 999999 }))
  refuses(file, (db) => {
    const c = client(db)
    c.move(id, 'Awaiting review')
    c.accept(id)
    t.diagnostic(
      'Reached ' +
        c.read(id).status +
        ' with pointer ' +
        c.read(id).evidence +
        ' and ' +
        db.work.read({ action: 'read', project: null, id }).activity.filter((x) => x.proof).length +
        ' claims',
    )
  })
})
test('M7-AUD-02B invalid proof must block startup before detail parsing', (t) => {
  const { file, id } = seed(t, (c) => {
    const id = c.create()
    c.claim(id)
    return id
  })
  alter(file, (sql) =>
    sql
      .prepare('UPDATE activity SET proof=? WHERE proof IS NOT NULL')
      .run(JSON.stringify({ ...proof, category: 'private-marker' })),
  )
  refuses(file, (db) => {
    assert.throws(() => client(db).read(id))
    t.diagnostic('Store opened, then detail parsing failed')
  })
})
const rejected = { ...decision, outcome: 'Reject' as const, corrections: 'Recheck the release' }
for (const issue of [
  'unchecked criterion',
  'missing proof',
  'rejected latest review',
  'independence mismatch',
  'review as proof',
  'label as proof',
  'earlier claim',
  'dangling future sequence',
  'review before evidence',
  'invalid archive',
  'reopened independent flag',
  'reopened proof',
  'edited proof',
  'orphan independent flag',
  'unresolved prerequisite',
  'missing acceptance',
  'review pending without checks',
] as const) {
  test('Recovery refuses ' + issue, (t) => {
    const { file, id } = seed(t, (c) => {
      const a = c.create()
      if (issue === 'orphan independent flag' || issue === 'invalid archive') return a
      c.claim(a)
      c.prepare(a)
      if (issue === 'review pending without checks') return a
      if (issue === 'rejected latest review') c.write({ type: 'review', id: a, value: rejected })
      else c.accept(a)
      if (['reopened independent flag', 'reopened proof', 'edited proof'].includes(issue))
        c.move(a, 'Backlog')
      if (issue === 'edited proof') {
        c.claim(a)
        c.write({ type: 'edit', id: a, fields: task })
      }
      if (issue === 'unresolved prerequisite') c.create()
      return a
    })
    alter(file, (sql) => {
      const seq = (filter: string) =>
        Number(sql.prepare('SELECT max(seq) n FROM activity WHERE item=? AND ' + filter).get(id)?.n)
      switch (issue) {
        case 'unchecked criterion':
        case 'review pending without checks':
          return patch(sql, id, { checks: [false] })
        case 'missing proof':
          return patch(sql, id, { evidence: null })
        case 'rejected latest review':
          return patch(sql, id, {
            status: 'Completed',
            checks: [true],
            evidence: seq('proof IS NOT NULL'),
          })
        case 'independence mismatch':
          return patch(sql, id, { independent: false })
        case 'review as proof':
          return patch(sql, id, { evidence: seq('decision IS NOT NULL') })
        case 'label as proof':
          return patch(sql, id, { evidence: seq("label='Created'") })
        case 'earlier claim': {
          const earlier = sql
            .prepare('SELECT min(seq) AS n FROM activity WHERE item=? AND proof IS NOT NULL')
            .get(id)
          return patch(sql, id, { evidence: Number(earlier?.n) })
        }
        case 'dangling future sequence':
          return patch(sql, id, { evidence: 999999 })
        case 'review before evidence': {
          const future = sql
            .prepare(
              'INSERT INTO activity(scope,item,request,at,label,proof) SELECT scope,item,?,at,label,proof FROM activity WHERE proof IS NOT NULL LIMIT 1',
            )
            .run(randomUUID())
          return patch(sql, id, { evidence: Number(future.lastInsertRowid) })
        }
        case 'invalid archive':
          return patch(sql, id, { archived: true })
        case 'orphan independent flag':
        case 'reopened independent flag':
          return patch(sql, id, { independent: true })
        case 'edited proof':
        case 'reopened proof':
          return patch(sql, id, { evidence: seq('proof IS NOT NULL') })
        case 'unresolved prerequisite': {
          const dep = String(sql.prepare('SELECT id FROM work WHERE id<>?').get(id)?.id)
          sql.prepare("INSERT INTO edges VALUES('personal',?,?)").run(id, dep)
          return patch(sql, id, { fields: { ...task, dependencies: [dep] } })
        }
        case 'missing acceptance':
          sql.exec('DELETE FROM activity WHERE decision IS NOT NULL')
          break
      }
    })
    refuses(file)
  })
}
for (const [name, column, bad] of [
  ['invalid old proof syntax', 'proof', '{private-marker'],
  ['invalid old proof type', 'proof', '{"category":"invalid"}'],
  ['empty proof', 'proof', ''],
  ['invalid old decision syntax', 'decision', '{private-marker'],
  ['invalid old decision structure', 'decision', '{"outcome":"unverified"}'],
  ['invalid timestamp', 'at', 'yesterday'],
  ['invalid request identity', 'request', 'request'],
  ['unrecognized activity', 'label', 'Granted'],
  ['inconsistent proof label', 'label', 'Evidence · Audit finding'],
  ['invalid sequence', 'seq', -1],
] as const)
  test('History validation · ' + name, (t) => {
    const { file } = seed(t, (c) => {
      const id = c.create()
      c.prepare(id)
      c.write({ type: 'review', id, value: rejected })
      c.complete(id)
      for (let i = 0; i < 22; i++) c.write({ type: 'archive', id, value: i % 2 === 0 })
      return id
    })
    alter(file, (sql) =>
      sql
        .prepare(
          'UPDATE activity SET ' +
            column +
            '=? WHERE seq=(SELECT min(seq) FROM activity WHERE ' +
            (column === 'decision' ? 'decision' : 'proof') +
            ' IS NOT NULL)',
        )
        .run(bad),
    )
    refuses(file)
  })
for (const issue of [
  'other task',
  'other milestone',
  'project to personal',
  'personal to project',
  'other project',
  'activity reassigned',
] as const)
  test('Proof isolation · ' + issue, (t) => {
    let foreign = 0,
      other = ''
    const { file, id } = seed(t, (personal, db) => {
      const project = (name: string, n: number) =>
        db.register(projectInput.parse({ name, path: '/' + name }), '1:2:' + n, n).projects[0]!.id
      const a = client(db, project('Alpha', 0)),
        b = client(db, project('Beta', 1))
      const donor = issue === 'project to personal' || issue === 'other project' ? a : personal
      const recipient = issue === 'personal to project' || issue === 'other project' ? b : personal
      if (issue === 'other milestone') {
        other = donor.create(milestone)
        donor.complete(donor.create({ ...task, milestone: other }))
      } else other = donor.create()
      donor.claim(other)
      foreign = donor.read(other).evidence!
      const id = recipient.create()
      recipient.complete(id)
      return id
    })
    alter(file, (sql) => {
      if (issue === 'activity reassigned')
        sql.prepare('UPDATE activity SET item=? WHERE decision IS NOT NULL').run(other)
      else patch(sql, id, { evidence: foreign })
    })
    refuses(file)
  })
for (const state of ['Delivered', 'Awaiting review', 'Accepted'] as const)
  for (const fault of ['child incomplete', 'missing evidence', 'unchecked requirement'])
    test(state + ' milestone rejects ' + fault, (t) => {
      const { file, id } = seed(t, (c) => {
        const m = c.create(milestone)
        c.complete(c.create({ ...task, milestone: m }))
        c.claim(m)
        c.check(m)
        c.move(m, 'Delivered')
        if (state !== 'Delivered') c.move(m, 'Awaiting review')
        if (state === 'Accepted') c.accept(m)
        c.create()
        return m
      })
      alter(file, (sql) => {
        if (fault === 'child incomplete') {
          const child = String(
            sql.prepare('SELECT id FROM work WHERE milestone IS NULL AND id<>?').get(id)?.id,
          )
          sql.prepare('UPDATE work SET milestone=? WHERE id=?').run(id, child)
          patch(sql, child, { fields: { ...task, milestone: id } })
        } else patch(sql, id, fault === 'missing evidence' ? { evidence: null } : { checks: [false] })
      })
      refuses(file)
    })
test('A child reset can precede departure without a subsequent milestone event', (t) => {
  const { file, id } = seed(t, (c) => {
    const m = c.create(milestone)
    const child = c.create({ ...task, milestone: m })
    c.complete(child)
    c.check(m)
    c.claim(m)
    c.move(child, 'Backlog')
    const reset = c.read(m).revision
    assert.equal(reset, c.read(child).revision)
    c.write({ type: 'edit', id: child, fields: task })
    assert.equal(c.read(m).revision, reset)
    return m
  })
  const db = new Store(file)
  try {
    const item = client(db).read(id)
    assert.deepEqual(item.checks, [false])
    assert.equal(item.evidence, null)
  } finally {
    db.close()
  }
})
test('Repeated schema 6 recovery preserves checks before or after evidence, rejections, archiving and long histories', (t) => {
  const { file, id } = seed(t, (c, db) => {
    c.create()
    const inProgress = c.create()
    c.move(inProgress, 'In progress')
    const cancel = c.create()
    c.claim(cancel)
    c.move(cancel, 'Cancelled')
    const m = c.create(milestone)
    const child = c.create({ ...task, milestone: m })
    c.prepare(child)
    c.write({ type: 'review', id: child, value: rejected })
    c.complete(child)
    c.complete(m)
    for (const value of [true, false, true]) c.write({ type: 'archive', id: child, value })
    c.write({ type: 'archive', id: m, value: true })
    c.write({ type: 'archive', id: m, value: false })
    const waiting = c.create()
    c.prepare(waiting)
    const reset = c.create({ ...milestone, code: 'Reset' })
    c.check(reset)
    const member = c.create({ ...task, milestone: reset })
    assert.equal(c.read(reset).revision, c.read(member).revision)
    const departure = c.create({
      ...milestone,
      code: 'Depart',
      criteria: ['First check', 'Second check'],
    })
    const moving = c.create({ ...task, milestone: departure })
    c.complete(moving)
    c.claim(departure)
    c.check(departure)
    c.move(moving, 'Backlog')
    c.write({ type: 'edit', id: moving, fields: task })
    c.write({ type: 'check', id: departure, index: 1, done: true })
    const old = db.register(projectInput.parse({ name: 'Old', path: '/old' }), '1:1:1', 0).projects[0]!
      .id
    const archived = db.register(projectInput.parse({ name: 'Archived', path: '/archived' }), '1:1:2', 1)
      .projects[0]!.id
    for (const project of [old, archived]) {
      const p = client(db, project)
      p.complete(p.create())
    }
    db.update(archived, { revision: 2, archived: true })
    db.remove(old, 3)
    db.recipes.seed(builtins)
    const def = db.recipes.save({ ...builtins[0]!.spec, scope: 'either' })
    db.recipes.save({ ...builtins[0]!.spec, scope: 'either', name: 'Changed' }, def)
    const now = new Date().toISOString(),
      runId = randomUUID()
    db.recipes.begin(randomUUID(), {
      runId,
      recipe: def,
      project: null,
      steps: [{ ...def, state: 'completed' }],
      sources: [],
      state: 'completed',
      failure: null,
      bytes: 10,
      updated: now,
      started: now,
    })
    c.create({ ...task, recipe: def, runId })
    db.recipes.flag('archive', def.id, true)
    const id = c.create()
    c.claim(id)
    c.move(id, 'In progress')
    for (let i = 0; i < 30; i++) c.check(id)
    return id
  })
  for (let i = 0; i < 3; i++) {
    const db = new Store(file)
    try {
      const c = client(db)
      assert.equal(db.migrated, false)
      assert.equal(
        db.work.read({ action: 'read', project: null, id }).activity.some((x) => x.proof),
        false,
      )
      if (!i) {
        c.move(id, 'Awaiting review')
        c.accept(id)
      }
      assert.equal(c.read(id).status, 'Completed')
      const cards = db.work.read({ action: 'read', project: null, id: null }).cards
      const m = cards.find((x) => x.status === 'Accepted')!
      assert.equal(m.progress?.completed, 1)
      const child = cards.find((x) => x.milestone === m.id)!
      assert.ok(child.archived && child.independent)
      assert.deepEqual(
        db.work
          .read({ action: 'read', project: null, id: child.id })
          .activity.flatMap((x) => x.decision?.outcome ?? []),
        ['Accept', 'Reject'],
      )
    } finally {
      db.close()
    }
  }
})
test('invalid history rolls back earlier rehearsal recovery without repair or private diagnostics', (t) => {
  const { file } = seed(t, (c, db) => {
    db.recipes.seed(builtins)
    const now = new Date().toISOString(),
      recipe = { id: 'SKILL-01', version: 1 }
    db.recipes.begin(randomUUID(), {
      runId: randomUUID(),
      recipe,
      project: null,
      steps: [{ ...recipe, state: 'awaiting input' }],
      sources: [],
      state: 'awaiting input',
      failure: null,
      bytes: 0,
      updated: now,
      started: now,
    })
    const id = c.create()
    c.claim(id)
    return id
  })
  alter(file, (sql) => sql.exec("UPDATE activity SET proof='private-marker' WHERE proof IS NOT NULL"))
  for (let i = 0; i < 2; i++) refuses(file)
  alter(file, (sql) => {
    assert.equal(sql.prepare('PRAGMA user_version').get()?.user_version, 6)
    assert.equal(
      sql.prepare('SELECT proof FROM activity WHERE proof IS NOT NULL').get()?.proof,
      'private-marker',
    )
    assert.equal(
      JSON.parse(String(sql.prepare('SELECT summary FROM rehearsals').get()?.summary)).state,
      'awaiting input',
    )
  })
})
for (const gate of [
  'task submit',
  'task acceptance',
  'milestone delivery',
  'milestone submit',
  'milestone acceptance',
]) {
  test('Runtime proof lookup and rollback · ' + gate, (t) => {
    const db = new Store(':memory:')
    t.after(() => db.close())
    const c = client(db)
    const parent = gate.startsWith('milestone')
    const id = c.create(parent ? milestone : task)
    if (parent) c.complete(c.create({ ...task, milestone: id }))
    else c.move(id, 'In progress')
    c.claim(id)
    c.check(id)
    if (parent && gate !== 'milestone delivery') c.move(id, 'Delivered')
    if (gate.endsWith('acceptance')) c.move(id, 'Awaiting review')
    // Simulate corruption below the Store boundary on its exclusive test connection.
    const sql = db['db']
    const seq = c.read(id).evidence!
    sql.prepare('UPDATE activity SET proof=? WHERE seq=?').run('{"category":"private-marker"}', seq)
    const before = sql.prepare('SELECT * FROM work').all(),
      revision = db.work.revision('personal')
    const attempt = () =>
      gate.endsWith('acceptance')
        ? c.accept(id)
        : c.move(id, gate === 'milestone delivery' ? 'Delivered' : 'Awaiting review')
    assert.throws(attempt, /INVALID_WORK|NEEDS_PROOF/)
    assert.deepEqual(sql.prepare('SELECT * FROM work').all(), before)
    assert.equal(db.work.revision('personal'), revision)
    sql.prepare('UPDATE activity SET proof=? WHERE seq=?').run(JSON.stringify(proof), seq)
    patch(sql, id, { evidence: 999999 })
    assert.throws(attempt, /INVALID_WORK|NEEDS_PROOF/)
    assert.equal(db.work.revision('personal'), revision)
    patch(sql, id, { evidence: seq })
    attempt()
  })
}
test('Independent API sequence · foreign scopes, stale revision and frozen membership leave no partial changes', async (t) => {
  const root = temporary(t),
    { api } = await setup(t)
  async function register(name: string, revision: number) {
    const path = join(root, name)
    mkdirSync(path)
    return String((await api('projects', { revision, fields: { name, path } })).json().projects[0].id)
  }
  const a = await register('First', 0),
    b = await register('Second', 1)
  let revision = 0
  const read = async (project: string | null) =>
    (await api('tasks', { action: 'read', project, id: null })).json()
  const post = (op: Operation, project: string | null = a, at = revision) =>
    api('tasks', { action: 'change', project, revision: at, requestId: randomUUID(), op })
  async function write(op: Operation) {
    const res = await post(op)
    assert.equal(res.statusCode, 200)
    revision = (await read(a)).revision
    return String(res.json().id)
  }
  const m = await write({ type: 'create', fields: milestone })
  const member = { type: 'create' as const, fields: { ...task, milestone: m } }
  const id = await write(member)
  for (const project of [b, null]) {
    assert.equal((await post(member, project, 0)).statusCode, 409)
    assert.equal(
      (await post({ type: 'create', fields: { ...task, dependencies: [id] } }, project, 0)).statusCode,
      409,
    )
    assert.equal((await read(project)).revision, 0)
  }
  await write({ type: 'move', id, status: 'In progress' })
  for (const target of [id, m]) {
    await write({ type: 'check', id: target, index: 0, done: true })
    await write({ type: 'evidence', id: target, value: proof })
    if (target === id) {
      await write({ type: 'move', id, status: 'Awaiting review' })
      await write({ type: 'review', id, value: decision })
    }
  }
  await write({ type: 'move', id: m, status: 'Delivered' })
  const before = await read(a)
  assert.equal((await post({ type: 'move', id, status: 'Backlog' })).statusCode, 409)
  assert.equal((await post(member)).statusCode, 409)
  assert.equal((await post(member, a, revision - 1)).json().error, 'STALE_WORK')
  assert.deepEqual(await read(a), before)
  await write({ type: 'move', id: m, status: 'Awaiting review' })
  await write({ type: 'review', id: m, value: decision })
})
