import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  existsSync,
  symlinkSync,
  renameSync,
  readFileSync,
} from 'node:fs'
import { setup } from './fixture.ts'
import { synthetic } from './project-fixture.ts'
import { parseStatus } from './changes.ts'
import { panel, projectInput } from '@jarvis/contracts'
import { Store } from '@jarvis/database'
import { Inspections } from './inspection.ts'
import { directory } from './workspace.ts'

async function fixture(t: TestContext, empty = false) {
  const ctx = await setup(t)
  const base = mkdtempSync(join(tmpdir(), 'jarvis-read-'))
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))
  const f = synthetic(base, 'Local', empty)
  const { api } = ctx
  async function add(path: string, revision = 0) {
    const result = await api('projects', { revision, fields: { name: 'Example', path } })
    assert.equal(result.statusCode, 200)
    return result.json().projects[0].id as string
  }
  const id = await add(f.path)
  const endpoint = 'projects/' + id + '/inspect'
  async function view(view: string, extra: object = {}) {
    const response = await api(endpoint, { view, revision: 1, ...extra })
    assert.equal(response.statusCode, 200)
    panel.parse(response.json())
    return response.json()
  }
  return { ...ctx, ...f, id, base, add, view, endpoint }
}

test('only authenticated same-origin exact requests with the current revision can inspect', async (t) => {
  const { api, endpoint, view } = await fixture(t)
  for (const request of [
    { path: '..' },
    { command: 'status' },
    { args: ['fetch'] },
    { provider: 'codex' },
    { limit: 100000 },
    { selection: 'unsafe' },
    { native: true },
    { shell: true },
    { rev: 'HEAD~1' },
    { revision: -1 },
    { view: 'diff', selection: '../unknown', side: 'working' },
    { view: 'structure', folder: '/outside' },
  ])
    assert.equal((await api(endpoint, { view: 'changes', revision: 1, ...request })).statusCode, 400)
  for (const headers of [
    { cookie: '' },
    { origin: 'https://example.invalid' },
    { origin: '' },
    { 'x-jarvis': '' },
  ] as Record<string, string>[])
    assert.equal((await api(endpoint, { view: 'history', revision: 1 }, headers)).statusCode, 403)
  assert.equal((await view('changes', { revision: 0 })).reason, 'stale')
  assert.equal((await api('providers')).json()[1].execution, 'blocked')
})

test('unborn repository, empty history and no local branches', async (t) => {
  const { view } = await fixture(t, true)
  assert.deepEqual((await view('changes')).rows, [])
  assert.deepEqual((await view('history')).rows, [])
  const refs = await view('branches')
  assert.deepEqual(refs.rows, [])
  assert.equal(refs.head, 'main')
  assert.equal(refs.tip, null)
})
test('history uses full IDs, UTC and inert subjects without email addresses', async (t) => {
  const { view, run, file } = await fixture(t)
  appendFileSync(file, 'example')
  run('commit', '-qam', '<b>Render as text</b>')
  const h = await view('history')
  assert.equal(h.rows.length, 2)
  assert.equal(h.rows[0].oid, run('rev-parse', 'HEAD'))
  assert.equal(h.rows[0].subject, '<b>Render as text</b>')
  assert.deepEqual(h.rows[0].parents, [h.rows[1].oid])
  assert.match(h.rows[0].time, /Z$/)
  assert.doesNotMatch(JSON.stringify(h), /fixture@example/)
})
test('packed refs, loose overrides, merge parents and detached HEAD', async (t) => {
  const { view, run, path } = await fixture(t)
  run('checkout', '-qb', 'review/one')
  writeFileSync(join(path, 'feature'), 'test')
  run('add', 'feature')
  run('commit', '-qm', 'feature')
  run('checkout', '-q', 'main')
  run('pack-refs', '--all')
  run('merge', '--no-ff', '-qm', 'Merge topic', 'review/one')
  assert.equal((await view('history')).rows[0].parents.length, 2)
  const r = await view('branches')
  assert.equal(r.rows.length, 2)
  assert.deepEqual(
    r.rows.map((x: { current: boolean }) => x.current),
    [true, false],
  )
  assert.equal(r.rows[0].oid, run('rev-parse', 'HEAD'))
  run('checkout', '-q', '--detach')
  const detached = await view('branches')
  assert.equal(detached.head, null)
  assert.ok(detached.rows.every((row: { current: boolean }) => !row.current))
})
test('linked worktree overview, history and local heads require both registrations', async (t) => {
  const { run, base, api, add } = await fixture(t)
  const path = join(base, 'linked')
  run('worktree', 'add', '-q', '-b', 'linked', path)
  const id = await add(path, 1)
  for (const view of ['history', 'branches', 'changes']) {
    const r = await api('projects/' + id + '/inspect', { view, revision: 2 })
    assert.equal(r.json().view, view)
  }
})
test('missing objects and unsafe ref metadata fail closed', async (t) => {
  const { view, path, run } = await fixture(t)
  const oid = run('rev-parse', 'HEAD')
  rmSync(join(path, '.git', 'objects', oid.slice(0, 2), oid.slice(2)))
  assert.equal((await view('history')).view, 'notice')
  writeFileSync(join(path, '.git', 'HEAD'), 'ref: refs/heads/../other\n')
  assert.equal((await view('branches')).reason, 'restricted')
})
test('bounded 20-commit history and explicit truncation', async (t) => {
  const { view, run } = await fixture(t)
  for (let n = 0; n < 20; n++) run('commit', '--allow-empty', '-qm', 'change ' + n)
  const r = await view('history')
  assert.equal(r.rows.length, 20)
  assert.equal(r.truncated, true)
  assert.equal(r.rows[0].subject, 'change 19')
})
test('bounded local branch list retains current head', async (t) => {
  const { view, path, run } = await fixture(t)
  const oid = run('rev-parse', 'HEAD')
  for (let i = 0; i < 63; i++)
    writeFileSync(join(path, '.git', 'refs', 'heads', 'branch' + i), oid + '\n')
  const r = await view('branches')
  assert.equal(r.rows.length, 60)
  assert.equal(r.truncated, true)
  assert.equal(r.rows[0].name, 'main')
})
test('status handles conflicts, whitespace, tabs, unusual names and corrupt streams', () => {
  const rows = parseStatus('UU conflict\0AM spaces here\0?? line\tbreak\0 D old\0')
  assert.equal(rows[0]?.index, 'conflict')
  assert.equal(rows[1]?.index, 'added')
  assert.equal(rows[1]?.worktree, 'modified')
  assert.equal(rows[2]?.name, 'line\tbreak')
  assert.equal(rows[3]?.worktree, 'deleted')
  for (const raw of ['?? incomplete', 'ZZ invalid\0', 'R  a\0b\0']) assert.throws(() => parseStatus(raw))
})
test('staged and working diff require distinct explicit requests, leave index untouched', async (t) => {
  const { file, path, run, view, events } = await fixture(t)
  appendFileSync(file, 'added to index\n')
  run('add', 'sample.txt')
  appendFileSync(file, 'working only\n')
  const original = readFileSync(join(path, '.git', 'index'))
  const changed = await view('changes')
  assert.doesNotMatch(JSON.stringify(changed), /working only/)
  const { index, worktree, selection } = changed.rows[0]
  assert.deepEqual([index, worktree], ['modified', 'modified'])
  const staged = await view('diff', { selection, side: 'staged' })
  assert.ok(staged.lines.includes('+added to index'))
  assert.ok(!staged.lines.includes('+working only'))
  const working = await view('diff', { selection, side: 'working' })
  assert.ok(working.lines.includes('+working only'))
  assert.doesNotMatch(JSON.stringify(events), /sample.txt|working only/)
  assert.deepEqual(readFileSync(join(path, '.git', 'index')), original)
})
test('literal Unicode, spaces and leading dash names never become Git arguments', async (t) => {
  const { view, path, run } = await fixture(t)
  const name = '--output=範例 file.txt'
  writeFileSync(join(path, name), 'only example\n')
  run('add', '--', name)
  const r = await view('changes')
  assert.equal(r.rows[0].name, name)
  assert.equal(r.rows[0].index, 'added')
  const diff = await view('diff', { selection: r.rows[0].selection, side: 'staged' })
  assert.ok(diff.lines.includes('+only example'))
  assert.equal(existsSync(join(path, '範例 file.txt')), false)
})
test('deleted files support tracked diffs while untracked files have no selection', async (t) => {
  const { view, file, path } = await fixture(t)
  rmSync(file)
  writeFileSync(join(path, 'unknown'), 'never display')
  const r = await view('changes')
  assert.equal(r.rows[0].worktree, 'deleted')
  assert.equal(r.rows[1].selection, null)
  assert.ok(
    (await view('diff', { selection: r.rows[0].selection, side: 'working' })).lines.includes('-fixture'),
  )
})
test('state and path changes invalidate a previously observed selection', async (t) => {
  const { view, file, run } = await fixture(t)
  appendFileSync(file, 'before\n')
  const { selection } = (await view('changes')).rows[0]
  appendFileSync(file, 'after\n')
  assert.equal((await view('diff', { selection, side: 'working' })).reason, 'stale')
  const next = (await view('changes')).rows[0]
  run('add', 'sample.txt')
  assert.equal((await view('diff', { selection: next.selection, side: 'working' })).reason, 'stale')
  assert.equal((await view('diff', { selection: '0'.repeat(64), side: 'working' })).reason, 'stale')
})
test('binary and oversized patches cannot expose binary content or unlimited lines', async (t) => {
  const { file, view } = await fixture(t)
  async function preview() {
    const { selection } = (await view('changes')).rows[0]
    return view('diff', { selection, side: 'working' })
  }
  writeFileSync(file, Buffer.from([1, 0, 2, 3]))
  const bin = await preview()
  assert.equal(bin.binary, true)
  assert.deepEqual(bin.lines, [])
  writeFileSync(file, 'line\n'.repeat(400))
  const long = await preview()
  assert.equal(long.truncated, true)
  assert.equal(long.lines.length, 240)
})
test('external diffs, textconv, hooks and filters are never invoked', async (t) => {
  const { view, run, file, path } = await fixture(t)
  const marker = join(path, 'executed')
  for (const key of [
    'diff.external',
    'diff.bad.command',
    'diff.bad.textconv',
    'filter.bad.clean',
    'core.fsmonitor',
  ])
    run('config', key, 'echo run > executed')
  writeFileSync(join(path, '.gitattributes'), '*.txt diff=bad filter=bad\n')
  appendFileSync(file, 'updated\n')
  const entry = (await view('changes')).rows.find((v: { name: string }) => v.name === 'sample.txt')
  const diff = await view('diff', { selection: entry.selection, side: 'working' })
  assert.ok(diff.lines.includes('+updated'))
  assert.ok(!existsSync(marker))
})
test('tracked private files are unavailable for preview and changed rows are capped', async (t) => {
  const { view, path, run } = await fixture(t)
  writeFileSync(join(path, '.env'), 'hidden')
  run('add', '-f', '.env')
  for (let i = 0; i < 110; i++) writeFileSync(join(path, 'u' + i), 'change')
  const changes = await view('changes')
  assert.equal(changes.truncated, true)
  assert.equal(changes.rows.length, 100)
  assert.equal(changes.rows[0].selection, null)
  assert.doesNotMatch(JSON.stringify(changes), /hidden/)
})

test('structure uses names only, excludes private paths and ignores junctions', async (t) => {
  const { view, base, path } = await fixture(t)
  for (const name of ['.venv', 'dist', '.cache', 'build', 'node_modules', 'src'])
    mkdirSync(join(path, name))
  for (const name of [
    '.env',
    '.env.local',
    'auth.json',
    'store.sqlite-wal',
    'test.pem',
    'package.json',
    'src/entry.ts',
  ])
    writeFileSync(join(path, name), 'hidden content')
  symlinkSync(base, join(path, 'link'), 'junction')
  const tree = await view('structure')
  assert.equal(tree.omitted, true)
  assert.deepEqual(
    tree.rows.map((r: { name: string }) => r.name),
    ['src', 'package.json', 'sample.txt'],
  )
  assert.equal(tree.rows[1].hint, 'Node.js')
  assert.doesNotMatch(JSON.stringify(tree), /hidden content|entry.ts|jarvis-read-/)
  const { folder } = tree.rows[0]
  assert.equal((await view('structure', { folder })).rows[0].name, 'entry.ts')
  renameSync(join(path, 'src'), join(path, 'old'))
  mkdirSync(join(path, 'src'))
  assert.equal((await view('structure', { folder })).view, 'notice')
})
test('limited tree depth and shared expansion budget', async (t) => {
  const { view, path } = await fixture(t)
  mkdirSync(join(path, 'a', 'a', 'a', 'a', 'a'), { recursive: true })
  let tree = await view('structure')
  for (let i = 0; i < 4; i++) tree = await view('structure', { folder: tree.rows[0].folder })
  assert.equal(tree.rows[0].folder, null)
  for (let i = 0; i < 85; i++) writeFileSync(join(path, 'a', 'item' + i), '')
  const { folder } = (await view('structure')).rows[0]
  let total = 0
  for (let n = 0; n < 5; n++) {
    const page = await view('structure', { folder })
    assert.ok(page.rows.length <= 80 && page.truncated)
    total += page.rows.length
  }
  assert.equal(total, 318)
})
test('expansion and change handles cannot be moved to other registrations', async (t) => {
  const { view, id, base, file, add, path, api } = await fixture(t)
  const other = synthetic(base, 'Other')
  const b = await add(other.path, 1)
  assert.notEqual(b, id)
  mkdirSync(join(path, 'src'))
  appendFileSync(file, 'test')
  appendFileSync(other.file, 'test')
  const { folder } = (await view('structure', { revision: 2 })).rows[0]
  const { selection } = (await view('changes', { revision: 2 })).rows[0]
  for (const req of [
    { view: 'diff', selection, side: 'working' },
    { view: 'structure', folder },
  ])
    assert.equal(
      (await api('projects/' + b + '/inspect', { revision: 2, ...req })).json().view,
      'notice',
    )
})
test('redirected tracked parent never yields an outside patch', async (t) => {
  const { view, path, base, run } = await fixture(t)
  const src = join(path, 'src')
  mkdirSync(src)
  writeFileSync(join(src, 'sample'), 'original')
  run('add', 'src')
  run('commit', '-qm', 'nested')
  writeFileSync(join(src, 'sample'), 'updated')
  const { selection } = (await view('changes')).rows[0]
  assert.ok(selection)
  const outside = join(base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'sample'), 'outside contents')
  renameSync(src, join(path, 'old'))
  symlinkSync(outside, src, 'junction')
  const res = await view('diff', { selection, side: 'working' })
  assert.equal(res.view, 'notice')
  assert.doesNotMatch(JSON.stringify(res), /outside contents/)
})
test('relink, archive, restore and removal invalidate observations', async (t) => {
  const { app, headers, view, base, id, endpoint, api, file } = await fixture(t)
  async function patch(revision: number, body: object) {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/projects/' + id,
      headers,
      payload: { revision, ...body },
    })
    assert.equal(response.statusCode, 200)
  }
  appendFileSync(file, 'modified')
  const { selection } = (await view('changes')).rows[0]
  const other = synthetic(base, 'Replacement')
  appendFileSync(other.file, 'modified')
  await patch(1, { fields: { name: 'New', path: other.path } })
  assert.equal((await view('diff', { revision: 2, side: 'working', selection })).reason, 'stale')
  const { selection: fresh } = (await view('changes', { revision: 2 })).rows[0]
  await patch(2, { archived: true })
  for (const view of ['history', 'changes', 'branches', 'structure'])
    assert.equal((await api(endpoint, { revision: 3, view })).statusCode, 404)
  await patch(3, { archived: false })
  assert.equal((await view('diff', { revision: 4, side: 'working', selection: fresh })).reason, 'stale')
  assert.equal((await api('projects/' + id + '/remove', { confirm: true, revision: 4 })).statusCode, 200)
  assert.equal((await api(endpoint, { revision: 5, view: 'changes' })).statusCode, 404)
  assert.ok(existsSync(file) && existsSync(other.file))
})
test('malformed packed heads cannot masquerade as an unborn repository', async (t) => {
  const { view, path, run } = await fixture(t)
  run('pack-refs', '--all')
  writeFileSync(join(path, '.git', 'packed-refs'), 'invalid refs/heads/main\n')
  for (const name of ['branches', 'changes', 'history'])
    assert.equal((await view(name)).reason, 'restricted')
})
test('non-Git directory supports only the bounded structure view', async (t) => {
  const { view, path } = await fixture(t)
  rmSync(join(path, '.git'), { recursive: true })
  assert.equal((await view('history')).reason, 'folder')
  assert.equal((await view('structure')).rows[0].name, 'sample.txt')
})
test('only two simultaneous local inspections can run, and slots recover', async (t) => {
  const { view } = await fixture(t)
  const results = await Promise.all([view('changes'), view('history'), view('branches')])
  assert.equal(results.filter((v) => v.reason === 'busy').length, 1)
  assert.equal((await view('history')).view, 'history')
})
test('working-only change cannot request the staged side, likely secrets suppressed', async (t) => {
  const { view, file } = await fixture(t)
  appendFileSync(file, 'password=example-value\n')
  const { selection } = (await view('changes')).rows[0]
  assert.equal((await view('diff', { selection, side: 'staged' })).reason, 'restricted')
  const diff = await view('diff', { selection, side: 'working' })
  assert.ok(diff.lines.includes('+[Sensitive line withheld]'))
  assert.doesNotMatch(JSON.stringify(diff), /example-value/)
})

for (const action of ['archive', 'remove'] as const) {
  test('in-flight Git and directory results discarded on ' + action, async (t) => {
    const { path } = await fixture(t)
    const db = new Store(':memory:')
    const jobs = new Inspections(db)
    try {
      const location = await directory(path)
      const result = db.register(
        projectInput.parse({ path: location.path, name: 'Local' }),
        location.identity,
        0,
      )
      const key = result.projects[0]?.id
      assert.ok(key)
      const signal = new AbortController().signal
      const reads = [
        jobs.read(key, { view: 'history', revision: 1 }, signal),
        jobs.read(key, { view: 'structure', revision: 1 }, signal),
      ]
      if (action === 'archive') db.update(key, { archived: true, revision: 1 })
      else db.remove(key, 1)
      jobs.invalidate()
      for (const value of await Promise.all(reads))
        assert.deepEqual(value, { view: 'notice', reason: 'stale' })
    } finally {
      await jobs.close()
      db.close()
    }
  })
}

test('oversized text, non-UTF8 and malformed object data are withheld', async (t) => {
  const { view, path, run, file } = await fixture(t)
  writeFileSync(file, Buffer.from([255, 254, 250]))
  const { selection } = (await view('changes')).rows[0]
  assert.equal((await view('diff', { selection, side: 'working' })).view, 'notice')
  writeFileSync(file, 'x'.repeat(600000))
  const updated = (await view('changes')).rows[0]
  assert.equal(
    (await view('diff', { selection: updated.selection, side: 'working' })).reason,
    'too-large',
  )
  const oid = run('rev-parse', 'HEAD')
  const object = join(path, '.git', 'objects', oid.slice(0, 2), oid.slice(2))
  rmSync(object)
  writeFileSync(object, 'corrupt data')
  assert.equal((await view('history')).view, 'notice')
})
