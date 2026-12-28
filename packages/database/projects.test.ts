import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, storage, version } from './index.ts'
import { initial, personalize, projects } from './schema.ts'
import { projectInput } from '@jarvis/contracts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return storage(dir)
}
const fields = projectInput.parse({ name: 'Sample', path: '/fixture' })
const now = new Date().toISOString()
function legacy(file: string, broken = false) {
  const db = new DatabaseSync(file)
  db.exec(initial)
  db.prepare("INSERT INTO settings VALUES(1,'mock',0,?,?)").run(now, now)
  db.exec(personalize)
  db.exec("UPDATE settings SET theme='light',reducedMotion=1")
  const id = randomUUID()
  db.prepare("INSERT INTO conversations VALUES(?,?,'Before','mock','empty',?,?)").run(
    id,
    randomUUID(),
    now,
    broken ? 'invalid' : now,
  )
  db.close()
  return id
}
test('fresh schema is v4 with an empty general workspace', (t) => {
  assert.equal(version, 4)
  const db = new Store(fixture(t))
  assert.deepEqual(db.catalog(), { activeProjectId: null, revision: 0, projects: [] })
  db.close()
})
test('M4.1 v3 migration preserves theme, room and active workspace across restart', (t) => {
  const file = fixture(t),
    room = legacy(file)
  const raw = new DatabaseSync(file)
  raw.exec(projects)
  const key = randomUUID()
  raw
    .prepare('INSERT INTO projects VALUES(?,?,?,?,0,0,?,?,NULL)')
    .run(key, fields.path, '1:2:3', JSON.stringify(fields), now, now)
  raw.prepare('UPDATE settings SET activeProjectId=?').run(key)
  raw.prepare('UPDATE conversations SET projectId=?').run(key)
  raw.close()
  for (const migrated of [true, false]) {
    const db = new Store(file)
    assert.equal(db.migrated, migrated)
    assert.equal(db.settings().theme, 'light')
    assert.equal(db.active(), key)
    assert.equal(db.history(room).conversation.projectId, key)
    assert.equal(db.vault(), null)
    db.close()
  }
})
test('v2 preserves settings and existing general conversation across repeated v4 launch', (t) => {
  const file = fixture(t),
    id = legacy(file)
  for (let i = 0; i < 2; i++) {
    const db = new Store(file)
    assert.equal(db.migrated, i === 0)
    assert.equal(db.settings().theme, 'light')
    assert.equal(db.settings().reducedMotion, true)
    assert.equal(db.settings().enterToSend, false)
    assert.equal(db.list(null)[0]?.id, id)
    assert.equal(db.history(id).conversation.projectId, null)
    db.close()
  }
})
test('invalid legacy record rolls the full migration back to v2', (t) => {
  const file = fixture(t)
  legacy(file, true)
  assert.throws(() => new Store(file))
  const check = new DatabaseSync(file)
  assert.equal(check.prepare('PRAGMA user_version').get()?.user_version, 2)
  assert.equal(check.prepare("SELECT name FROM sqlite_schema WHERE name='projects'").get(), undefined)
  assert.equal(check.prepare('SELECT theme FROM settings').get()?.theme, 'light')
  check.close()
})
test('active workspace and interrupted project turn recover together', (t) => {
  const file = fixture(t)
  let db = new Store(file)
  const id = db.register(fields, '1:2:3', 0).projects[0]?.id
  assert.ok(id)
  const catalog = db.select(id, 1)
  const room = db.create({ requestId: randomUUID(), projectId: id, provider: 'mock' })
  db.begin(room.id, { content: 'prompt', requestId: randomUUID() })
  db.close()
  db = new Store(file)
  assert.deepEqual(db.catalog(), catalog)
  assert.equal(db.list(id)[0]?.status, 'interrupted')
  assert.equal(db.history(room.id).messages[0]?.content, 'prompt')
  assert.equal(db.list(null).length, 0)
  db.close()
})
test('failed registration or missing selection rolls back revision and association', (t) => {
  const db = new Store(fixture(t))
  const before = db.register(fields, '1:2:3', 0)
  assert.throws(() => db.select(randomUUID(), 1))
  assert.throws(() => db.register({ ...fields, path: '/another' }, '1:2:3', 1))
  assert.deepEqual(db.catalog(), before)
  db.close()
})
test('invalid foreign keys and archived active projects cannot survive validation', (t) => {
  const file = fixture(t)
  const db = new Store(file)
  db.register(fields, '1:2:3', 0)
  db.close()
  const check = new DatabaseSync(file)
  assert.throws(() => check.exec("UPDATE settings SET activeProjectId='orphan'"), /FOREIGN KEY/)
  check.exec(
    'UPDATE settings SET activeProjectId=(SELECT id FROM projects); UPDATE projects SET archived=1',
  )
  check.close()
  assert.throws(() => new Store(file), /Invalid active/)
})
