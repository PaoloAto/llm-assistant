import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { synthetic } from './project-fixture.ts'
import { directory } from './workspace.ts'
import { inspect } from './repository.ts'

async function repo(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'jarvis-ignore-'))
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))
  const { path, run } = synthetic(base, 'main')
  const info = join(path, '.git', 'info')
  mkdirSync(info, { recursive: true })
  const exclude = join(info, 'exclude')
  const root = await directory(path)
  return { base, root, path, run, exclude, info, status: () => inspect(root, [root]) }
}

test('M4-AUD-02 local exclude matches ordinary status and refresh reads changes', async (t) => {
  const { path, run, exclude, status } = await repo(t)
  writeFileSync(exclude, 'local-cache.txt\n')
  writeFileSync(join(path, 'local-cache.txt'), 'cache')
  assert.equal(run('status', '--porcelain'), '')
  const r = await status()
  assert.equal(r.state, 'clean')
  assert.equal(r.untracked, 0)
  writeFileSync(exclude, 'different\n')
  const changed = await status()
  assert.equal(changed.state, 'dirty')
  assert.equal(changed.untracked, 1)
})
test('M4-AUD-02 tracked .gitignore still applies and external excludesFile is ignored', async (t) => {
  const { base, path, run, status } = await repo(t)
  writeFileSync(join(path, '.gitignore'), 'ignored.txt\n')
  run('add', '.gitignore')
  run('commit', '-qm', 'Ignore scratch data')
  writeFileSync(join(path, 'ignored.txt'), 'cache')
  assert.equal((await status()).state, 'clean')
  writeFileSync(join(base, 'external'), 'visible.txt\n')
  run('config', 'core.excludesFile', join(base, 'external'))
  writeFileSync(join(path, 'visible.txt'), 'visible')
  assert.equal((await status()).state, 'dirty')
})
test('M4-AUD-02 oversize, malformed and redirected local exclusions never produce clean', async (t) => {
  const { base, info, exclude, status } = await repo(t)
  writeFileSync(exclude, 'x'.repeat(65537))
  assert.equal((await status()).state, 'too-large')
  writeFileSync(exclude, '*\0')
  assert.equal((await status()).state, 'restricted')
  rmSync(info, { recursive: true })
  symlinkSync(base, info, 'junction')
  assert.equal((await status()).state, 'restricted')
})
test('M4-AUD-02 worktree shares the explicitly registered common exclude', async (t) => {
  const { base, root, run, exclude } = await repo(t)
  const tree = join(base, 'linked')
  run('worktree', 'add', '-q', '-b', 'topic', tree)
  writeFileSync(exclude, 'ignore.me\n')
  writeFileSync(join(tree, 'ignore.me'), 'cache')
  const side = await directory(tree)
  assert.equal((await inspect(side, [side])).state, 'restricted')
  assert.equal((await inspect(side, [side, root])).state, 'clean')
})
test('M4-AUD-02 specialized ref storage cannot report a clean result', async (t) => {
  const { path, status } = await repo(t)
  mkdirSync(join(path, '.git', 'reftable'))
  assert.equal((await status()).state, 'restricted')
})
