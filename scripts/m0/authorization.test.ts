import { randomUUID } from 'node:crypto'
import { temporaryRegistry } from './fixtures/registry.ts'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { linkSync, readFileSync, renameSync, symlinkSync, truncateSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { approveOffline, fingerprint, inspect, prepareOffline,
  redeem, revoke, type Binding, type Ticket } from './authorization.ts'
import { model } from './experiment-policy.ts'
import { Rpc } from './rpc.ts'

const confirmation = { purpose: 'offline-rehearsal', normalRoute: true, workspace: true, entitlement: true,
  includedUsage: true, noExtraBilling: true, noCreditUseOrPurchase: true, isolation: true,
  noTokenCapUnderstood: true, exactExperiment: true }
function setup(t: TestContext, approve = true) {
  const { store, dispose } = temporaryRegistry()
  const root = store.root
  t.after(dispose)
  const digest = fingerprint('PRIVATE_FIXTURE')
  const scope: Binding = {
    version: 1, purpose: 'offline-rehearsal', scenario: 'restart-recall', provider: 'openai', auth: 'chatgpt',
    model, effort: 'low', tier: 'default', submissions: 2, perTurnMs: 45000, durationMs: 120000,
    issued: Date.now(), expires: Date.now() + 180000,
    account: digest, workspace: digest, directory: fingerprint(root), arguments: digest, versionInfo: digest,
    permissions: digest, configuration: digest, executable: digest, environment: digest,
  }
  const ticket = prepareOffline(store, randomUUID(), scope)
  if (approve) approveOffline(ticket, scope, confirmation)
  return { ticket, scope, file: join(root, 'authorization.sqlite') }
}

test('durable scope, approval and transitions reject missing evidence, replay and native purposes', t => {
  const { ticket, scope, file } = setup(t, false)
  assert.equal(inspect(ticket).state, 'prepared')
  assert.throws(() => prepareOffline(ticket, ticket.id, scope))
  assert.throws(() => prepareOffline(ticket, ticket.id, { ...scope, purpose: 'native' }))
  assert.throws(() => prepareOffline(ticket, ticket.id, { ...scope, version: 2 }))
  assert.throws(() => redeem(ticket, scope))
  assert.throws(() => approveOffline(ticket, scope, undefined))
  assert.throws(() => approveOffline(ticket, scope, { ...confirmation, noExtraBilling: false }))
  assert.throws(() => approveOffline(ticket, { ...scope, workspace: fingerprint('other') }, confirmation))
  approveOffline(ticket, scope, confirmation)
  assert.throws(() => approveOffline(ticket, scope, confirmation))
  assert.throws(() => redeem(ticket, { ...scope, executable: fingerprint('substitution') }))
  const claim = redeem(ticket, scope)
  assert.throws(() => redeem(ticket, scope))
  assert.throws(() => claim.debit(0))
  assert.throws(() => claim.activate())
  assert.doesNotMatch(readFileSync(file, 'latin1'), /PRIVATE_FIXTURE|Bearer|authorization\.sqlite/)
})

test('two committed debits exhaust the entire grant including across child restarts', t => {
  const { ticket, scope } = setup(t)
  const claim = redeem(ticket, scope)
  claim.activate()
  assert.equal(inspect(ticket).attempts, 0)
  claim.debit(0)
  assert.equal(inspect(ticket).attempts, 1)
  claim.debit(1)
  assert.deepEqual(inspect(ticket), { state: 'consumed', attempts: 2 })
  assert.throws(() => claim.debit(2))
  assert.throws(() => redeem(ticket, scope))
})
test('concurrently scheduled duplicate debits on the sole claim spend one attempt', async t => {
  const { ticket, scope } = setup(t)
  const claim = redeem(ticket, scope)
  claim.activate()
  const results = await Promise.allSettled([0,0].map(i => Promise.resolve().then(() => claim.debit(i))))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(inspect(ticket).attempts, 1)
})
test('revoke between turns, including when a different parent opens the database', t => {
  const { ticket, scope } = setup(t)
  const claim = redeem(ticket, scope)
  claim.activate()
  claim.debit(0)
  revoke(structuredClone(ticket))
  assert.throws(() => claim.debit(1))
  assert.equal(inspect(ticket).state, 'invalidated')
  assert.throws(() => prepareOffline(ticket, ticket.id, scope))
})
for (const active of [false,true]) test('persist expiry before ' + (active ? 'debit' : 'redemption'), t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { ticket, scope } = setup(t)
  const claim = active ? redeem(ticket, scope) : undefined
  claim?.activate()
  now += 200000
  assert.throws(() => claim ? claim.debit(0) : redeem(ticket, scope))
  assert.equal(inspect(ticket).state, 'expired')
  assert.throws(() => prepareOffline(ticket, ticket.id, { ...scope, issued: now, expires: now + 120000 }))
})

test('truncated authorization cannot self-initialize', t => {
  const { file, ticket, scope } = setup(t)
  truncateSync(file, 12)
  assert.throws(() => redeem(ticket, scope), /AUTHORIZATION_DENIED/)
})
test('corrupted state fails closed, even with structurally valid SQLite', t => {
  const { file, ticket, scope } = setup(t)
  const db = new DatabaseSync(file)
  try { db.exec("UPDATE grant_state SET digest='bad'") } finally { db.close() }
  assert.throws(() => redeem(ticket, scope), /AUTHORIZATION_DENIED/)
})
test('substituted directory and hard-linked ledger are rejected', t => {
  const { ticket, scope, file } = setup(t)
  const alias = file + '.other'
  linkSync(file, alias)
  try { assert.throws(() => redeem(ticket, scope)) } finally { unlinkSync(alias) }
  const moved = ticket.root + '-moved'
  renameSync(ticket.root, moved)
  try {
    symlinkSync(moved, ticket.root, process.platform === 'win32' ? 'junction' : 'dir')
    try { assert.throws(() => redeem(ticket, scope)) }
    finally { unlinkSync(ticket.root) }
  } finally { renameSync(moved, ticket.root) }
  assert.throws(() => prepareOffline({ ...ticket, root: process.cwd() }, randomUUID(), scope))
})
test('failed durable debit vetoes the actual stdin write', async t => {
  const { ticket, scope, file } = setup(t)
  const claim = redeem(ticket, scope)
  claim.activate()
  const db = new DatabaseSync(file)
  try { db.exec("CREATE TRIGGER deny BEFORE UPDATE ON grant_state BEGIN SELECT RAISE(ABORT,'denied'); END") }
  finally { db.close() }
  const rpc = new Rpc(process.execPath, ['-e','process.stdin.on("data",()=>process.exit(9))'], process.cwd(),
    () => claim.debit(0))
  try { await assert.rejects(rpc.call('simulated')) } finally { await rpc.stop() }
  assert.equal(rpc.child.exitCode, 0)
  const clean = new DatabaseSync(file)
  try { clean.exec('DROP TRIGGER deny') } finally { clean.close() }
  assert.equal(inspect(ticket).attempts, 0)
  assert.throws(() => claim.debit(0))
})

// The supervisor kills a separate parent only after the exact checkpoint is
// acknowledged. The child's stdout is the fake provider wire.
const worker = `
import { redeem } from './scripts/m0/authorization.ts'
import { DatabaseSync } from 'node:sqlite'
import { writeSync } from 'node:fs'
import { join } from 'node:path'
process.once('message', ({ ticket, scope, stage }) => {
  const hit = point => { if (point !== stage) return false; process.send(point); return true }
  try {
    if (hit('before redemption')) return
    const claim = redeem(ticket, scope)
    if (hit('redeemed')) return
    claim.activate()
    if (hit('active')) return
    if (stage === 'uncommitted') {
      const db = new DatabaseSync(join(ticket.root, 'authorization.sqlite'))
      db.exec("BEGIN IMMEDIATE; UPDATE grant_state SET digest='interrupted'")
      hit('uncommitted')
      return
    }
    claim.debit(0)
    if (hit('debited')) return
    writeSync(1, '1')
    if (hit('written')) return
    process.once('message', event => {
      if (event !== 'turn/completed' || hit('terminal')) return
      process.once('message', closed => {
        if (closed !== 'peer closed' || hit('between children')) return
        claim.debit(1)
        writeSync(1, '2')
        hit('last')
      })
      process.send('closing')
    })
    if (!hit('waiting')) process.send('awaiting reply')
  } catch { process.send('denied') }
})
setInterval(()=>{}, 60000)
process.send('ready')
`
function parent(t: TestContext) {
  const { SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const child = spawn(process.execPath, ['--input-type=module','-e',worker], {
    stdio: ['ignore','pipe','ignore','ipc'], windowsHide: true, timeout: 15000,
    env: { SystemRoot, TEMP, TMP, TMPDIR },
  })
  let sent = ''
  child.stdout!.on('data', chunk => { sent += chunk })
  const closed = once(child, 'close')
  const stop = async () => { if (child.exitCode === null && !child.killed) child.kill('SIGKILL'); await closed; return sent }
  t.after(async () => { await stop() })
  async function receive() {
    return Promise.race([once(child, 'message').then(a => a[0]), closed.then(() => { throw Error('Premature exit') })])
  }
  return { ready: receive(), stop, run(ticket: Ticket, scope: Binding, stage: string) {
    const response = receive()
    child.send({ ticket, scope, stage })
    return response.then(async value => {
      if (value !== 'awaiting reply') return value
      const completed = receive()
      child.send('turn/completed')
      const state = await completed
      if (state !== 'closing') return state
      const next = receive()
      child.send('peer closed')
      return next
    })
  } }
}
for (const [stage, attempts, wire] of [
  ['before redemption',0,''], ['redeemed',0,''], ['active',0,''], ['uncommitted',0,''], ['debited',1,''],
  ['written',1,'1'], ['waiting',1,'1'], ['terminal',1,'1'], ['between children',1,'1'], ['last',2,'12'],
] as const) test('parent crash at ' + stage, async t => {
  const { ticket, scope } = setup(t)
  const owner = parent(t)
  assert.equal(await owner.ready, 'ready')
  assert.equal(await owner.run(ticket, scope, stage), stage)
  assert.equal(await owner.stop(), wire)
  assert.equal(inspect(ticket).attempts, attempts)
  assert.throws(() => prepareOffline(ticket, ticket.id, scope))
  if (stage === 'before redemption') assert.equal(inspect(ticket).state, 'approved')
  else assert.throws(() => redeem(ticket, scope))
})
test('two independent parents race redemption, exactly one can debit', async t => {
  const { ticket, scope } = setup(t)
  const owners = [parent(t),parent(t)]
  await Promise.all(owners.map(p => p.ready))
  const results = await Promise.all(owners.map(p => p.run(ticket, scope, 'debited')))
  assert.deepEqual(results.sort(), ['debited','denied'])
  await Promise.all(owners.map(p => p.stop()))
  assert.equal(inspect(ticket).attempts, 1)
})
