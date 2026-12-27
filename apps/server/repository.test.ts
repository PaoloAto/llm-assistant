import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { synthetic } from './project-fixture.ts'
import { directory } from './workspace.ts'
import { inspect, git, coordinates } from './repository.ts'

async function repo(t: TestContext, empty = false) {
  const base = mkdtempSync(join(tmpdir(), 'jarvis-fixture-'))
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))
  const fixture = synthetic(base, 'Project & files', empty)
  const location = await directory(fixture.path)
  return { ...fixture, base, location, status: () => inspect(location, [location]) }
}

test('clean repo exposes branch, commit and subject without a remote or index write', async (t) => {
  const { status, path, run } = await repo(t)
  const index = join(path, '.git', 'index')
  const original = readFileSync(index)
  const r = await status()
  assert.equal(r.state, 'clean')
  assert.equal(r.commit, run('rev-parse', 'HEAD'))
  assert.equal(r.branch, 'main')
  assert.equal(r.summary, 'Create the local workspace')
  assert.equal(r.remote, null)
  assert.deepEqual(readFileSync(index), original)
})
test('dirty counts include both columns of a file, untracked paths and staged additions', async (t) => {
  const { status, file, path, run } = await repo(t)
  appendFileSync(file, 'stage')
  writeFileSync(join(path, 'new'), 'new')
  run('add', 'sample.txt', 'new')
  appendFileSync(file, 'again')
  writeFileSync(join(path, 'private marker'), 'untracked')
  const r = await status()
  assert.equal(r.state, 'dirty')
  assert.deepEqual([r.modified, r.staged, r.untracked], [1, 2, 1])
  assert.doesNotMatch(JSON.stringify(r), /private marker/)
})
test('empty repository reports unborn branch', async (t) => {
  const r = await (await repo(t, true)).status()
  assert.equal(r.state, 'clean')
  assert.equal(r.branch, 'main')
  assert.equal(r.commit, null)
})
test('detached HEAD and packed refs', async (t) => {
  const { status, run } = await repo(t)
  run('pack-refs', '--all')
  const first = await status()
  assert.equal(first.state, 'clean')
  run('checkout', '-q', '--detach')
  const r = await status()
  assert.equal(r.state, 'clean')
  assert.equal(r.branch, null)
  assert.equal(r.commit, first.commit)
})
test('credentials and queries are stripped and local remotes suppressed', async (t) => {
  const { run, status } = await repo(t)
  run('remote', 'add', 'origin', 'https://user:private@example.invalid/team/project.git?secret=hidden')
  const r = await status()
  assert.equal(r.state, 'clean')
  assert.equal(r.remote, 'https://example.invalid/team/project.git')
  assert.doesNotMatch(JSON.stringify(r), /private|hidden/)
  for (const raw of [
    'file:///outside',
    '.',
    'ext::echo',
    'https://example.invalid/team/github_pat_secret',
  ]) {
    assert.equal(coordinates('[remote "origin"]\nurl = ' + raw), null)
  }
  assert.equal(
    coordinates('[remote "origin"]\nurl = git@example.invalid:team/project.git'),
    'https://example.invalid/team/project.git',
  )
})
test('status ignores repository hooks, filters, includes, and alternate work trees', async (t) => {
  const { file, path, run, status, base } = await repo(t)
  const marker = join(path, 'executed')
  run('config', 'core.fsmonitor', 'echo run > executed')
  run('config', 'filter.bad.clean', 'echo run > executed')
  run('config', 'core.worktree', base)
  writeFileSync(join(path, '.gitattributes'), '*.txt filter=bad\n')
  appendFileSync(file, 'new')
  const r = await status()
  assert.equal(r.state, 'dirty')
  assert.equal(r.modified, 1)
  assert.equal(existsSync(marker), false)
})
test('linked worktrees require the registered main root and reciprocal metadata', async (t) => {
  const { base, location, run } = await repo(t)
  const tree = join(base, 'side')
  run('worktree', 'add', '-q', '-b', 'second', tree)
  const other = await directory(tree)
  assert.equal((await inspect(other, [other])).state, 'restricted')
  const r = await inspect(other, [location, other])
  assert.equal(r.state, 'clean')
  assert.equal(r.branch, 'second')
})
test('gitfiles, object alternates, and redirected control directories are refused', async (t) => {
  const { status, path, base } = await repo(t)
  writeFileSync(join(path, '.git', 'objects', 'info', 'alternates'), base)
  assert.equal((await status()).state, 'restricted')
  const dir = synthetic(base, 'redirect', true).path
  const dot = join(dir, '.git')
  rmSync(dot, { recursive: true })
  writeFileSync(dot, 'gitdir: ' + join(path, '.git'))
  const loc = await directory(dir)
  assert.equal((await inspect(loc, [])).state, 'restricted')
  rmSync(dot)
  symlinkSync(join(path, '.git'), dot, 'junction')
  assert.equal((await inspect(loc, [])).state, 'restricted')
})
test('missing Git yields a distinct local state', async (t) => {
  const { status } = await repo(t)
  const path = process.env.PATH
  try {
    process.env.PATH = ''
    assert.equal((await status()).state, 'no-git')
  } finally {
    process.env.PATH = path
  }
})
test('failed Git process cannot expose stderr', async (t) => {
  const { status, path } = await repo(t)
  writeFileSync(join(path, '.git', 'index'), 'malformed private data')
  assert.equal((await status()).state, 'failed')
})
test('deadline kills Git and overflow discards all output', async (t) => {
  const { base, path } = await repo(t)
  const objects = join(path, '.git', 'objects')
  const dot = join(path, '.git')
  for (const [timeout, bytes, error] of [
    [0, 1024, 'timeout'],
    [2500, 2, 'too-large'],
  ] as const) {
    await assert.rejects(git('subject', dot, path, objects, { timeout, bytes }), { message: error })
  }
  assert.ok(existsSync(base))
})
