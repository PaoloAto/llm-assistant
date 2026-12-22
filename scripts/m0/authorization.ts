import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { duration, model, turnTimeout } from './experiment-policy.ts'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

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
  requireValid(dirname(root) === base && /^jarvis-m0-rehearsal-[a-zA-Z0-9]{6}$/.test(basename(root)))
  return identity(root, true)
}
function identity(path: string, directory = false) {
  const stat = lstatSync(path, { bigint: true })
  requireValid(!stat.isSymbolicLink() && relative(realpathSync.native(path), path) === '' && stat.ino !== 0n)
  requireValid(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n)
  if (process.platform !== 'win32') requireValid(stat.uid === BigInt(process.getuid!()) && !(stat.mode & 0o077n))
  return [stat.dev,stat.ino,stat.birthtimeNs].join('/')
}
function location(root: string) {
  const fixture = basename(root).startsWith('jarvis-m0-rehearsal-')
  if (!fixture) requireValid(root === privateRoot(true))
  const dir = fixture ? inspectRoot(root) : identity(root, true)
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

// Use the OS known folder, not a caller-supplied path. No ACL changes.
// The fixture namespace is separate and never holds operational approvals.
function privateRoot(established: boolean) {
  if (process.platform !== 'win32') return join(realpathSync(homedir()), '.jarvis-m0')
  const script = `
    $ErrorActionPreference='Stop'
    $me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted=@($me,'S-1-5-18','S-1-5-32-544')
    $base=[Environment]::GetFolderPath('LocalApplicationData')
    if (!$base -or $base.StartsWith('\\')) { exit 1 }
    $root=Join-Path $base 'JARVIS-M0'
    $paths=@($base)
    ${established ? "$paths+=@($root,(Join-Path $root 'authorization.sqlite'))" : ''}
    foreach ($path in $paths) {
      if ((Get-Item -Force -LiteralPath $path).Attributes -band 1024) { exit 1 }
      $acl=Get-Acl -LiteralPath $path
      $owner=$acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
      if ($owner -notin $trusted -or ($path -ne $base -and $owner -ne $me)) { exit 1 }
      $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
      if (!$rules.Count) { exit 1 }
      foreach ($rule in $rules) {
        if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) { exit 1 }
      }
    }
    [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($root)))`
  const exe = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const encoded = execFileSync(exe, ['-NoProfile','-NonInteractive','-Command',script], {
    stdio: ['ignore','pipe','ignore'], windowsHide: true, encoding: 'ascii', timeout: 10000,
  })
  const root = Buffer.from(encoded, 'base64').toString()
  requireValid(basename(root) === 'JARVIS-M0')
  return root
}

const schema = [
  'CREATE TABLE grant_state (id TEXT PRIMARY KEY, data TEXT NOT NULL, digest TEXT NOT NULL) STRICT',
  'CREATE TABLE registry (slot INTEGER PRIMARY KEY CHECK(slot=1), identity TEXT NOT NULL, nonce TEXT NOT NULL, seal TEXT NOT NULL) STRICT',
]
export type Store = Readonly<{ root: string, identity: string }>

// A small, append-only set of identities. Seal the entire set to detect
// dropped rows as well as accidental record damage. No hostile-user MAC.
function seal(db: DatabaseSync) {
  const rows = db.prepare('SELECT id, data, digest FROM grant_state ORDER BY id').all()
  for (const row of rows) requireValid(row.digest === fingerprint(row.data))
  return fingerprint(rows)
}

function locked<T>(root: string, operation: (db: DatabaseSync, id: string) => T) {
  const { path, id } = location(root)
  const db = new DatabaseSync(path, { timeout: 3000, allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE')
    requireValid(db.prepare('PRAGMA journal_mode').get()?.journal_mode === 'delete')
    requireValid(db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok')
    const result = operation(db, id)
    requireValid(location(root).id === id)
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}

// Explicit provisioning only, before creating any grants. Existing paths
// (including damaged installations) are never implicitly initialized.
export function initializeStore(testRoot?: string): Store {
  return safe(() => {
    const root = testRoot ?? privateRoot(false)
    if (testRoot !== undefined) inspectRoot(root)
    else {
      for (let p = dirname(root); ; p = dirname(p)) {
        requireValid(!existsSync(join(p, '.git')))
        if (dirname(p) === p) break
      }
      mkdirSync(root, { mode: 0o700 })
    }
    closeSync(openSync(join(root, fileName), 'wx', 0o600))
    return locked(root, (db, id) => {
      db.exec('PRAGMA user_version=1')
      for (const sql of schema) db.exec(sql)
      const nonce = randomUUID()
      db.prepare('INSERT INTO registry VALUES (1,?,?,?)').run(id, nonce, seal(db))
      return Object.freeze({ root, identity: fingerprint([id, nonce]) })
    })
  })
}

export function applicationStore(identity: string): Store {
  return safe(() => Object.freeze({ root: privateRoot(true), identity }))
}

function transaction<T>(store: Store, operation: (db: DatabaseSync) => T) {
  return safe(() => locked(store.root, (db, id) => {
    requireValid(db.prepare('PRAGMA user_version').get()?.user_version === 1)
    const objects = db.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name').all()
    requireValid(objects.length === schema.length && objects.every((o, i) => o.sql === schema[i]))
    const registry = db.prepare('SELECT * FROM registry WHERE slot=1').get()
    requireValid(registry?.identity === id && fingerprint([id, registry.nonce]) === store.identity
      && registry.seal === seal(db))
    const result = operation(db)
    const next = seal(db)
    if (registry.seal !== next) requireValid(db.prepare('UPDATE registry SET seal=? WHERE slot=1').run(next).changes === 1)
    return result
  }))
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
export type Ticket = Store & Readonly<{ id: string, scope: string }>

function write(db: DatabaseSync, r: RecordState, register = false) {
  const data = JSON.stringify(record.parse(r))
  const digest = fingerprint(data)
  const written = register
    ? db.prepare('INSERT INTO grant_state VALUES (?, ?, ?)').run(r.id, data, digest)
    : db.prepare('UPDATE grant_state SET data=?, digest=? WHERE id=?').run(data, digest, r.id)
  requireValid(written.changes === 1)
  const stored = db.prepare('SELECT data, digest FROM grant_state WHERE id=?').get(r.id)
  requireValid(stored?.data === data && stored.digest === digest)
}

// The original id is the primary key. No secondary ticket minting or upsert.
export function prepareOffline(store: Store, original: string, evidence: unknown): Ticket {
  return safe(() => {
    const scope = binding.parse(evidence)
    const id = z.uuid().parse(original).toLowerCase()
    const ticket = Object.freeze({ root: store.root, identity: store.identity, id, scope: fingerprint(scope) })
    transaction(ticket, db => {
      const now = Date.now()
      requireValid(scope.purpose === 'offline-rehearsal' && scope.issued <= now && scope.expires > now)
      write(db, { id, scope, state: 'prepared', attempts: 0, confirmation: null, updated: now, deadline: scope.expires }, true)
    })
    return ticket
  })
}

export function receipt(store: Store, original: string) {
  return transaction(store, db => {
    const id = z.uuid().parse(original).toLowerCase()
    const data = db.prepare('SELECT data FROM grant_state WHERE id=?').get(id)?.data
    requireValid(typeof data === 'string')
    const row = record.parse(JSON.parse(data))
    requireValid(row.id === id)
    return { state: row.state, attempts: row.attempts }
  })
}

function access(ticket: Ticket, change?: (row: RecordState, now: number) => void) {
  const result = transaction(ticket, db => {
    const stored = db.prepare('SELECT data, digest FROM grant_state WHERE id=?').get(ticket.id)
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
    return { state: row.state, attempts: row.attempts, deadline: row.deadline, confirmation: row.confirmation }
  })
  // Commit expiry before denying the operation.
  if (change) requireValid(result.state !== 'expired')
  if (change && result.state !== 'invalidated') requireValid(Date.now() < result.deadline)
  return { state: result.state, attempts: result.attempts, confirmation: result.confirmation }
}

export function inspect(ticket: Ticket) {
  const { state, attempts } = access(ticket)
  return { state, attempts }
}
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

// Registration data alone never proves this process won redemption.
// Re-check the original durable scope before opening or spending on a port.
const owners = new WeakMap<object, { ref: Ticket, purpose: Binding['purpose'] }>()
export function checkRedemption(claim: object, expected: Pick<Ticket, 'identity' | 'id' | 'scope'>,
  purpose: Binding['purpose'], index: number, confirmation?: string) {
  const owner = owners.get(claim)
  requireValid(owner && owner.purpose === purpose && owner.ref.identity === expected.identity
    && owner.ref.id === expected.id && owner.ref.scope === expected.scope)
  const row = access(owner.ref)
  requireValid(row.state === 'active' && row.attempts === index && index < 2)
  if (purpose === 'native') requireValid(!!confirmation && row.confirmation === confirmation)
}

// Only the winner gets this in-memory capability. No API reconstructs an
// active lease from a ticket after the parent exits.
export function redeem(ticket: Ticket, scope: Binding) {
  const verified = safe(() => binding.parse(scope))
  requireValid(fingerprint(verified) === ticket.scope)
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
    catch { poisoned = true; owners.delete(claim); throw Error('AUTHORIZATION_DENIED') }
  }
  const claim = Object.freeze({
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
  owners.set(claim, { ref, purpose: verified.purpose })
  return claim
}
