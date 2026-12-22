import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Store, storage } from './index.ts'

function file(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-db-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return storage(root)
}
function seed(db: Store) {
  const { id } = db.create({ provider: 'mock', requestId: randomUUID() })
  const link = db.begin(id, { requestId: randomUUID(), content: 'first' })
  db.append(id, link.turnId, 'partial')
  return link
}
test('empty data root migrates once, preserves settings across three launches', (t) => {
  const path = file(t)
  for (let i = 0; i < 3; i++) {
    const db = new Store(path)
    assert.equal(db.migrated, i === 0)
    assert.equal(db.settings().enterToSend, i === 0)
    db.save({ provider: 'mock', enterToSend: false })
    db.close()
  }
})
test('turns and messages keep stable associations and ordering after restart', (t) => {
  const path = file(t)
  let db = new Store(path)
  const { conversationId: id, turnId } = seed(db)
  db.finish(id, turnId, 'completed', null)
  const tid = db.begin(id, { requestId: randomUUID(), content: 'second' }).turnId
  db.finish(id, tid, 'cancelled', 'user')
  const history = db.history(id)
  assert.deepEqual(
    history.messages.map((m) => m.content),
    ['first', 'partial', 'second', ''],
  )
  db.close()
  db = new Store(path)
  assert.deepEqual(db.history(id), history)
  db.close()
})
test('restart preserves partial text as interrupted without resubmission', (t) => {
  const path = file(t)
  let db = new Store(path)
  const { conversationId } = seed(db)
  db.close()
  db = new Store(path)
  const h = db.history(conversationId)
  assert.equal(h.turns[0]?.reason, 'restart')
  assert.equal(h.messages[1]?.content, 'partial')
  assert.equal(h.messages[1]?.state, 'interrupted')
  assert.equal(h.turns.length, 1)
  db.close()
})
test('second instance cannot interrupt running work', (t) => {
  const path = file(t)
  const db = new Store(path)
  const { conversationId } = seed(db)
  assert.throws(() => new Store(path))
  assert.equal(db.get(conversationId).status, 'running')
  db.close()
})
test('foreign keys reject unassociated messages', (t) => {
  const path = file(t)
  new Store(path).close()
  const db = new DatabaseSync(path)
  assert.throws(
    () => db.exec("INSERT INTO messages VALUES('a','b','c','assistant','test',1,'running','today')"),
    /FOREIGN KEY/,
  )
  db.close()
})
test('failed terminal validation rolls back all changes', (t) => {
  const db = new Store(file(t))
  const link = seed(db)
  const before = db.history(link.conversationId)
  assert.throws(() => db.finish(link.conversationId, link.turnId, 'failed', 'forged' as never))
  assert.deepEqual(db.history(link.conversationId), before)
  db.close()
})
for (const [name, sql] of Object.entries({
  native: "PRAGMA ignore_check_constraints=ON; UPDATE settings SET provider='codex'",
  future: 'PRAGMA user_version=99',
  unversioned: 'PRAGMA user_version=0',
  drift: 'DROP INDEX recent',
  invalid: "UPDATE conversations SET status='nonsense'",
  association: "UPDATE messages SET sequence=100 WHERE role='assistant'",
  settings: 'DELETE FROM settings',
})) {
  test('rejects ' + name + ' without erasing history', (t) => {
    const path = file(t)
    const db = new Store(path)
    seed(db)
    db.close()
    const raw = new DatabaseSync(path)
    raw.exec(sql)
    raw.close()
    assert.throws(() => new Store(path))
    const check = new DatabaseSync(path)
    assert.equal(check.prepare('SELECT count(*) AS n FROM messages').get()?.n, 2)
    check.close()
  })
}
test('corrupt file preserved and relative or repository location refused', (t) => {
  const path = file(t)
  writeFileSync(path, 'broken storage')
  assert.throws(() => new Store(path))
  assert.equal(readFileSync(path, 'utf8'), 'broken storage')
  assert.throws(() => storage('.'))
  assert.throws(() => storage(process.cwd()))
})
