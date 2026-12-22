import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { inspectRoot, initializeStore, receipt, type Store } from './authorization.ts'
import { rehearse } from './experiment.ts'
import { grantFor, temporaryRegistry } from './fixtures/registry.ts'

// Observe actual synthetic stdin writes independently of the application
// result. Instrument only an isolated test parent, never the native adapter.
const worker = `
import { writeSync } from 'node:fs'
import { dirname } from 'node:path'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
const spawn = childProcess.spawn
let crash = false, launches = 0
childProcess.spawn = (...args) => {
  if (args[0] !== process.execPath || !args[1][0].endsWith('restart.ts')) process.exit(90)
  if (crash && ++launches === 2) {
    writeSync(1, JSON.stringify(dirname(args[2].cwd)))
    process.exit(42)
  }
  const child = spawn(...args)
  const write = child.stdin.write.bind(child.stdin)
  child.stdin.write = (line,...rest) => {
    const ok = write(line,...rest)
    if (JSON.parse(line).method === 'turn/start') writeSync(1, 'w')
    return ok
  }
  return child
}
syncBuiltinESMExports()
const { rehearse } = await import('./scripts/m0/experiment.ts')
process.once('message', async ({ grant, mode, root }) => {
  crash = mode === 'crash'
  const r = await rehearse(grant, crash ? 'normal' : mode, root)
  if (!r.cleaned && r.attempts) process.exitCode = 91
  process.disconnect()
})
process.send('ready')
`

function setup(t: TestContext) {
  const { store, dispose } = temporaryRegistry()
  t.after(dispose)
  return { store, grant: grantFor(store.identity), file: join(store.root, 'authorization.sqlite') }
}

function parent(t: TestContext, store: Store) {
  const { SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const child = spawn(process.execPath, ['--input-type=module','-e',worker], {
    stdio: ['ignore','pipe','ignore','ipc'], windowsHide: true, timeout: 30000,
    env: { SystemRoot, TEMP, TMP, TMPDIR },
  })
  let wire = ''
  child.stdout!.on('data', chunk => { wire += chunk })
  const closed = once(child, 'close')
  t.after(async () => { if (child.exitCode === null) child.kill(); await closed })
  const ready = Promise.race([once(child, 'message'), closed]).then(([msg]) => assert.equal(msg, 'ready'))
  return { ready, async run(grant: unknown, mode = 'normal') {
    await ready
    const crashed = mode === 'crash'
    child.send({ grant, mode, root: store.root })
    const [code] = await closed
    assert.equal(code, crashed ? 42 : 0)
    if (crashed) {
      const root = JSON.parse(wire.slice(1))
      wire = wire.slice(0,1)
      inspectRoot(root)
      assert.notEqual(root, store.root)
      unlinkSync(join(root, 'fixture-history.json'))
      rmdirSync(join(root, 'empty'))
      rmdirSync(root)
    }
    assert.match(wire, /^w{0,2}$/)
    return wire.length
  } }
}

for (const mode of ['sequential','concurrent','lost','crash']) test('B2-01 independent parents ' + mode, async t => {
  const { store, grant } = setup(t)
  const first = parent(t, store)
  const counts: number[] = []
  if (mode === 'concurrent') {
    const second = parent(t, store)
    await Promise.all([first.ready, second.ready])
    counts.push(...await Promise.all([first.run(grant), second.run(grant)]))
  } else {
    counts.push(await first.run(grant, mode === 'sequential' ? 'normal' : mode))
    counts.push(await parent(t, store).run(grant))
  }
  const state = mode === 'lost' ? 'invalidated' : mode === 'crash' ? 'active' : 'retired'
  const attempts = state === 'retired' ? 2 : 1
  const durable = receipt(store, grant.id)
  t.diagnostic('writes=' + counts.join('+') + ' durable=' + durable.attempts + ' ' + durable.state)
  assert.deepEqual(durable, { state, attempts })
  if (mode === 'concurrent') counts.sort((a,b) => b-a)
  assert.deepEqual(counts, [attempts, 0])
})

test('B2-01 same parent, distinct grants and altered replays across restarts', async t => {
  const { store, grant } = setup(t)
  const run = (g: unknown) => rehearse(g, 'normal', store.root)
  assert.ok((await run(grant)).passed)
  assert.equal((await run(grant)).attempts, 0)
  assert.equal(await parent(t, store).run({ ...grant, id: grant.id.toUpperCase(), expires: grant.expires + 1 }), 0)
  assert.equal(await parent(t, store).run({ ...grant, confirmations: { ...grant.confirmations, isolation: false } }), 0)
  assert.equal(await parent(t, store).run({ ...grant, mode: 'native' }), 0)
  const other = grantFor(store.identity)
  assert.equal(await parent(t, store).run(other), 2)
  for (const g of [grant,other]) assert.deepEqual(receipt(store, g.id), { state: 'retired', attempts: 2 })
})

test('B2-01 unexpected disappearance, copied ledger and different installation cannot accept original grant', async t => {
  const { store, grant, file } = setup(t)
  const second = setup(t)
  assert.throws(() => initializeStore(store.root))
  assert.throws(() => initializeStore(process.cwd()))
  assert.equal((await rehearse(grant, 'normal', second.store.root)).attempts, 0)
  const moved = file + '.moved'
  renameSync(file, moved)
  try {
    assert.equal(await parent(t, store).run(grant), 0)
    assert.equal(existsSync(file), false)
    copyFileSync(moved, file)
    assert.equal(await parent(t, store).run(grant), 0)
  } finally {
    if (existsSync(file)) unlinkSync(file)
    renameSync(moved, file)
  }
})

for (const sql of ['PRAGMA user_version=2','DROP TABLE registry','DELETE FROM grant_state',
  'ALTER TABLE grant_state ADD COLUMN extra TEXT']) test('B2-01 incompatible or missing records ' + sql, async t => {
  const { store, grant, file } = setup(t)
  assert.equal((await rehearse(grant, 'lost', store.root)).attempts, 1)
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
  assert.equal(await parent(t, store).run(grant), 0)
  assert.throws(() => receipt(store, grant.id))
})

test('B2-01 contended registration fails before any wire submission', async t => {
  const { store, grant, file } = setup(t)
  const db = new DatabaseSync(file)
  try {
    db.exec('BEGIN IMMEDIATE')
    assert.equal(await parent(t, store).run(grant), 0)
  } finally { db.close() }
  assert.throws(() => receipt(store, grant.id))
})
