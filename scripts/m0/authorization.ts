import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { duration, model, turnTimeout } from './experiment-policy.ts'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

// Digests commit the decision to private evidence without copying raw
// identifiers, command lines, endpoints or credentials into the journal.
const yes = z.literal(true)
export const binding = z.strictObject({
  version: z.literal(1), purpose: z.enum(['offline-rehearsal','native']),
  scenario: z.literal('restart-recall'), provider: z.literal('openai'), auth: z.literal('chatgpt'),
  account: hash, workspace: hash, executable: hash, versionInfo: hash, arguments: hash,
  environment: hash, configuration: hash, directory: hash, permissions: hash,
  model: z.literal(model), effort: z.literal('low'), tier: z.literal('default'),
  submissions: z.literal(2), perTurnMs: z.literal(turnTimeout), durationMs: z.literal(duration),
  issued: z.int().positive(), expires: z.int().positive(),
}).refine(v => v.expires > v.issued && v.expires - v.issued <= 300_000)
export type Binding = z.infer<typeof binding>
const decision = z.strictObject({
  purpose: z.literal('offline-rehearsal'), normalRoute: yes, workspace: yes, entitlement: yes,
  includedUsage: yes, noExtraBilling: yes, noCreditUseOrPurchase: yes,
  isolation: yes, noTokenCapUnderstood: yes, exactExperiment: yes,
})
const state = z.enum(['prepared','approved','redeemed','active','consumed','retired','expired','invalidated'])
const record = z.strictObject({
  id: z.uuid(), scope: binding, state, attempts: z.int().min(0).max(2),
  confirmation: hash.nullable(), updated: z.int(), deadline: z.int(),
}).refine(r => r.scope.purpose === 'offline-rehearsal'
  && r.updated >= r.scope.issued && r.deadline <= r.scope.expires
  && (!['approved','redeemed','active','consumed'].includes(r.state) || r.confirmation !== null)
  && (r.state !== 'consumed' || r.attempts === 2)
  && (r.state !== 'active' || r.attempts < 2)
  && (!['prepared','approved','redeemed'].includes(r.state) || r.attempts === 0))
type RecordState = z.infer<typeof record>
export type Ticket = Readonly<{ root: string, identity: string, id: string, scope: string }>
const fileName = 'authorization.sqlite'
function requireValid(value: unknown): asserts value {
  if (!value) throw Error('AUTHORIZATION_DENIED')
}
function safe<T>(fn: () => T) {
  try { return fn() } catch { throw Error('AUTHORIZATION_DENIED') }
}
function tempRoot() {
  const base = realpathSync(tmpdir())
  for (let dir = base; ; dir = dirname(dir)) {
    requireValid(!existsSync(join(dir, '.git')))
    if (dirname(dir) === dir) break
  }
  return base
}
export function createRoot() {
  return safe(() => mkdtempSync(join(tempRoot(), 'jarvis-m0-rehearsal-')))
}
export function inspectRoot(root: string) {
  const base = tempRoot()
  requireValid(dirname(root) === base && root.startsWith(join(base, 'jarvis-m0-rehearsal-')))
  return identity(root, true)
}
function identity(path: string, directory = false) {
  const stat = lstatSync(path, { bigint: true })
  requireValid(!stat.isSymbolicLink() && realpathSync(path) === path && stat.ino !== 0n)
  requireValid(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n)
  if (process.platform !== 'win32') requireValid(stat.uid === BigInt(process.getuid!()) && !(stat.mode & 0o077n))
  return [stat.dev,stat.ino,stat.birthtimeNs].join('/')
}
function location(root: string) {
  const dir = inspectRoot(root)
  const path = join(root, fileName)
  const id = fingerprint([dir, identity(path)])
  for (const suffix of ['-wal','-shm','-journal']) {
    // A journal can be transient during a competing transaction. Never
    // follow a substituted sidecar. Refusal under contention is safe.
    try {
      const file = path + suffix
      lstatSync(file)
      requireValid(suffix === '-journal')
      identity(file)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
  return { path, id }
}

function transaction<T>(ticket: Ticket, operation: (db: DatabaseSync) => T) {
  return safe(() => {
    const { path, id } = location(ticket.root)
    requireValid(id === ticket.identity)
    const db = new DatabaseSync(path, { timeout: 3000, allowExtension: false })
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE')
      requireValid(db.prepare('PRAGMA journal_mode').get()?.journal_mode === 'delete')
      requireValid(db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok')
      const result = operation(db)
      requireValid(location(ticket.root).id === id)
      db.exec('COMMIT')
      return result
    } finally { db.close() } // An uncommitted write rolls back.
  })
}

function write(db: DatabaseSync, r: RecordState) {
  const data = JSON.stringify(record.parse(r))
  const digest = fingerprint(data)
  const written = db.prepare('INSERT OR REPLACE INTO grant_state VALUES (1, ?, ?)').run(data, digest)
  requireValid(written.changes === 1)
  const stored = db.prepare('SELECT data, digest FROM grant_state WHERE slot=1').get()
  requireValid(stored?.data === data && stored.digest === digest)
}

// The only issuer is for a fixed offline peer. Native records cannot be
// prepared, approved or redeemed through this interface.
export function prepareOffline(root: string, evidence: unknown): Ticket {
  return safe(() => {
    const scope = binding.parse(evidence)
    const now = Date.now()
    requireValid(scope.purpose === 'offline-rehearsal' && scope.issued <= now && scope.expires > now)
    inspectRoot(root)
    closeSync(openSync(join(root, fileName), 'wx', 0o600))
    const ticket = Object.freeze({ root, identity: location(root).id, id: randomUUID(), scope: fingerprint(scope) })
    transaction(ticket, db => {
      db.exec('CREATE TABLE grant_state (slot INTEGER PRIMARY KEY CHECK(slot=1), data TEXT, digest TEXT) STRICT')
      write(db, { id: ticket.id, scope, state: 'prepared', attempts: 0, confirmation: null, updated: now, deadline: scope.expires })
    })
    return ticket
  })
}

function access(ticket: Ticket, change?: (row: RecordState, now: number) => void) {
  const result = transaction(ticket, db => {
    const stored = db.prepare('SELECT data, digest FROM grant_state WHERE slot=1').get()
    requireValid(typeof stored?.data === 'string' && stored.digest === fingerprint(stored.data))
    const row = record.parse(JSON.parse(stored.data))
    requireValid(row.id === ticket.id && fingerprint(row.scope) === ticket.scope)
    const now = Date.now()
    requireValid(now >= row.updated)
    const terminal = ['expired','invalidated','retired'].includes(row.state)
    if (!terminal && now >= row.deadline) {
      row.state = 'expired'
      row.updated = now
      write(db, row)
    } else if (change) {
      requireValid(!terminal)
      change(row, now)
      row.updated = now
      write(db, row)
    }
    return { state: row.state, attempts: row.attempts, deadline: row.deadline }
  })
  // Commit expiry before denying the operation.
  if (change) requireValid(result.state !== 'expired')
  if (change && result.state !== 'invalidated') requireValid(Date.now() < result.deadline)
  return { state: result.state, attempts: result.attempts }
}

export function inspect(ticket: Ticket) { return access(ticket) }
export function approveOffline(ticket: Ticket, scope: Binding, confirmation: unknown) {
  const verified = decision.safeParse(confirmation)
  requireValid(verified.success && safe(() => fingerprint(binding.parse(scope))) === ticket.scope)
  access(ticket, row => {
    requireValid(row.state === 'prepared')
    row.confirmation = fingerprint(verified.data)
    row.state = 'approved'
  })
}
export function revoke(ticket: Ticket) {
  access(ticket, row => { row.state = 'invalidated' })
}

// Only the winner gets this in-memory capability. No API reconstructs an
// active lease from a ticket after the parent exits.
export function redeem(ticket: Ticket, scope: Binding) {
  requireValid(safe(() => fingerprint(binding.parse(scope))) === ticket.scope)
  const ref = Object.freeze({ ...ticket })
  const start = performance.now()
  access(ref, (row, now) => {
    requireValid(row.state === 'approved')
    row.deadline = Math.min(now + duration, row.deadline)
    row.state = 'redeemed'
  })
  let poisoned = false
  const update = (change: (row: RecordState) => void) => {
    requireValid(!poisoned && performance.now() - start < duration)
    try {
      access(ref, change)
      requireValid(performance.now() - start < duration)
    }
    catch { poisoned = true; throw Error('AUTHORIZATION_DENIED') }
  }
  return Object.freeze({
    activate() {
      update(row => { requireValid(row.state === 'redeemed'); row.state = 'active' })
    },
    debit(index: number) {
      update(row => {
        requireValid(row.state === 'active' && row.attempts === index && index < 2)
        row.attempts++
        if (row.attempts === 2) row.state = 'consumed'
      })
    },
    retire() {
      update(row => { requireValid(row.state === 'consumed'); row.state = 'retired' })
    },
  })
}

// Only the temporary rehearsal owner calls this after all peers have exited.
export function disposeOffline(ticket: Ticket) {
  safe(() => {
    requireValid(location(ticket.root).id === ticket.identity)
    // A killed writer may leave a non-hot rollback journal that SQLite
    // legitimately ignores on the next read. Only the fixture owner deletes it.
    const journal = join(ticket.root, fileName + '-journal')
    if (existsSync(journal)) {
      identity(journal)
      unlinkSync(journal)
    }
    unlinkSync(join(ticket.root, fileName))
    rmdirSync(ticket.root)
  })
}
