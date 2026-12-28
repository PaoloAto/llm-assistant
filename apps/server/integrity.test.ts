import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  copyFileSync,
  renameSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { randomUUID } from 'node:crypto'
import { Store } from '@jarvis/database'
import { projectInput, knowledgeRequest, Problem } from '@jarvis/contracts'
import { Knowledge } from './knowledge.ts'
import { Inspections } from './inspection.ts'
import { directory } from './workspace.ts'
import { synthetic } from './project-fixture.ts'
import { setup } from './fixture.ts'

function temporary(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'integrity-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const create = {
  action: 'create',
  title: 'Handoff',
  content: 'Alpha material',
  tags: '',
  category: 'Handoff',
}
const list = { action: 'search', query: '', archive: false, offset: 0 }
const select = ({ id, revision }: { id: string; revision: string }) => ({
  action: 'preview',
  notes: [{ id, revision }],
  purpose: 'Review',
})
const seal = ({ at, seal }: { at: string; seal: string }) => ({ action: 'export', at, seal })

test('M5-AUD-01 copied Alpha handoff cannot enter a Beta export', async (t) => {
  const root = temporary(t),
    { api } = await setup(t)
  const register = async (name: string, revision: number) => {
    const path = join(root, name)
    mkdirSync(path)
    const result = await api('projects', { revision, fields: { name, path } })
    return String(result.json().projects[0].id)
  }
  const alpha = await register('Alpha', 0),
    beta = await register('Beta', 1)
  const { vault } = (
    await api('knowledge', { action: 'connect', mode: 'initialize', path: root })
  ).json()
  const call = (body: object, project = beta) =>
    api('knowledge', { project, token: vault.token, ...body })
  await call(create, alpha)
  await call({ ...create, title: 'Beta', content: 'Beta material' })
  const dir = (project: string) => join(root, 'JARVIS', 'Projects', project)
  const name = String(readdirSync(dir(alpha))[0])
  const copy = join(dir(beta), name)
  copyFileSync(join(dir(alpha), name), copy)
  const original = readFileSync(copy, 'utf8')
  assert.ok(original.includes(alpha))
  const hit = (await call({ ...list, query: 'Alpha material' })).json().hits[0]
  const preview = select(hit)
  const response = await call(preview)
  if (response.statusCode === 200) {
    const exported = await call({ ...preview, ...seal(response.json().packet) })
    assert.equal(exported.statusCode, 200)
    assert.ok(exported.json().packet.markdown.includes(alpha))
    assert.ok(exported.json().packet.markdown.includes(beta))
    assert.fail('Beta export succeeded with Alpha UUID and content')
  }
  assert.equal(response.statusCode, 409)
  assert.equal(hit.provenance, 'foreign-project')
  assert.equal(response.json().error, 'INELIGIBLE_SOURCE')
  const forged = await call({
    ...preview,
    action: 'export',
    at: new Date().toISOString(),
    seal: 'a'.repeat(64),
  })
  assert.equal(forged.statusCode, 409)
  assert.equal(forged.json().error, 'INELIGIBLE_SOURCE')
  assert.equal(readFileSync(copy, 'utf8'), original)
})

async function repository(t: TestContext, plain = false) {
  const root = temporary(t)
  const repo = synthetic(root, 'project')
  if (plain) renameSync(join(repo.path, '.git'), join(root, 'control'))
  const db = new Store(':memory:'),
    inspections = new Inspections(db),
    service = new Knowledge(db, inspections)
  t.after(async () => {
    await service.close()
    await inspections.close()
    db.close()
  })
  const { path, identity } = await directory(repo.path)
  const project = db.register(projectInput.parse({ name: 'Sample', path }), identity, 0).projects[0]!.id
  const controller = new AbortController()
  const { vault } = await service.run(
    { action: 'connect', mode: 'initialize', path: root },
    controller.signal,
  )
  const run = (req: object) =>
    service.run(knowledgeRequest.parse({ token: vault!.token, project, ...req }), controller.signal)
  const { note } = await run(create)
  const dir = join(root, 'JARVIS', 'Projects', project)
  const file = join(dir, String(readdirSync(dir)[0]))
  const preview = select(note!)
  const packet = (await run(preview)).packet!
  const exportNote = () => run({ ...preview, ...seal(packet) })
  const advance = () => repo.run('commit', '--allow-empty', '-qm', 'Advance HEAD')
  return {
    root,
    repo,
    db,
    inspections,
    service,
    project,
    controller,
    run,
    note: note!,
    file,
    preview,
    packet,
    exportNote,
    advance,
  }
}
test('M5-AUD-02 real HEAD advances immediately after first export observation', async (t) => {
  const { repo, inspections, packet, exportNote, advance } = await repository(t)
  const first = repo.run('rev-parse', 'HEAD')
  assert.ok(packet.markdown.includes(first))
  const read = inspections.read.bind(inspections)
  let count = 0
  inspections.read = async (...args) => {
    const observed = await read(...args)
    if (++count === 1) {
      assert.ok('commit' in observed && observed.commit === first)
      advance()
      assert.notEqual(repo.run('rev-parse', 'HEAD'), first)
    }
    return observed
  }
  const result = await exportNote().catch((e) => e)
  if (!(result instanceof Problem)) {
    assert.deepEqual(result.packet, packet)
    assert.fail('Export returned the original sealed commit A after genuine HEAD advanced to B')
  }
  assert.equal(result.message, 'STALE_CONTEXT')
  assert.equal(count, 2)
})
test('moved, archived and removed foreign declarations stay readable and excluded', async (t) => {
  const { root, db, run, project, file } = await repository(t, true)
  const other = join(root, 'other')
  mkdirSync(other)
  const { identity } = await directory(other)
  const beta = db.register(projectInput.parse({ name: 'Beta', path: other }), identity, 1).projects[0]!
    .id
  await run({ ...create, project: beta, title: 'Beta' })
  const moved = join(root, 'JARVIS', 'Projects', beta, 'Moved.md')
  renameSync(file, moved)
  const original = readFileSync(moved, 'utf8')
  for (const state of ['active', 'archived', 'removed']) {
    if (state === 'archived') db.update(project, { archived: true, revision: 2 })
    if (state === 'removed') db.remove(project, 3)
    const hit = (await run({ ...list, project: beta })).hits!.find((h) => h.title === 'Handoff')!
    assert.equal(hit.provenance, 'foreign-project')
    assert.equal((await run({ action: 'open', project: beta, id: hit.id })).note?.content, original)
    await assert.rejects(run({ ...select(hit), project: beta }), /INELIGIBLE_SOURCE/)
    assert.equal(readFileSync(moved, 'utf8'), original)
  }
})
test('personal null, project UUID and both cross-scope copies', async (t) => {
  const { root, project, run, file, note } = await repository(t, true)
  assert.equal(note.provenance, 'project')
  const personal = (await run({ ...create, title: 'Personal', project: null })).note!
  assert.equal(personal.provenance, 'personal')
  const dir = join(root, 'JARVIS', 'Personal')
  const personalPath = join(dir, String(readdirSync(dir)[0]))
  copyFileSync(personalPath, join(root, 'JARVIS', 'Projects', project, 'Copy.md'))
  copyFileSync(file, join(dir, 'Copy.md'))
  const foreign = (await run(list)).hits!.find((h) => h.title === 'Personal')!
  const misplaced = (await run({ ...list, project: null })).hits!.find((h) => h.title === 'Handoff')!
  assert.equal(foreign.provenance, 'foreign-personal')
  assert.equal(misplaced.provenance, 'foreign-project')
  await assert.rejects(run(select(foreign)), /INELIGIBLE_SOURCE/)
  await assert.rejects(run({ ...select(misplaced), project: null }), /INELIGIBLE_SOURCE/)
})
test('unsupported declarations cannot impersonate missing metadata or a personal null', async (t) => {
  const { file, run, project } = await repository(t, true)
  for (const fields of [
    'project: bad',
    'project: "null"',
    'project:',
    'project: [x]',
    'Project: null',
    'project: ' + project + '\nproject: ' + project,
    'project: "unterminated',
  ]) {
    writeFileSync(file, '---\n' + fields + '\n---\nbody')
    const hit = (await run(list)).hits![0]!
    assert.equal(hit.provenance, 'unsupported', fields)
    await assert.rejects(run(select(hit)), /INELIGIBLE_SOURCE/)
  }
})
test('ordinary external Markdown works until a conflicting declaration is introduced', async (t) => {
  const { root, project, run } = await repository(t, true)
  const path = join(root, 'JARVIS', 'Projects', project, 'External.md')
  writeFileSync(path, 'Original external text')
  const hit = (await run(list)).hits!.find((h) => h.title === 'External')!
  assert.equal(hit.provenance, 'undeclared')
  assert.equal(hit.editable, false)
  const req = select(hit)
  const packet = (await run(req)).packet!
  const exp = { ...req, ...seal(packet) }
  assert.deepEqual((await run(exp)).packet, packet)
  writeFileSync(path, '---\nproject: null\n---\nOriginal external text')
  await assert.rejects(run(exp), /NOTE_CONFLICT/)
  const changed = (await run(list)).hits!.find((h) => h.title === 'External')!
  await assert.rejects(run({ ...select(changed), ...seal(packet) }), /INELIGIBLE_SOURCE/)
})
test('stable Git export, branch change at same commit and HEAD change before export', async (t) => {
  const { repo, packet, exportNote, advance } = await repository(t)
  assert.deepEqual((await exportNote()).packet, packet)
  repo.run('switch', '-qc', 'side')
  await assert.rejects(exportNote(), /STALE_CONTEXT/)
  repo.run('switch', '-q', 'main')
  advance()
  await assert.rejects(exportNote(), /STALE_CONTEXT/)
})
test('stable plain directory remains eligible without fabricated HEAD', async (t) => {
  const { packet, exportNote } = await repository(t, true)
  assert.match(packet.markdown, /Observed HEAD .*unavailable/)
  assert.deepEqual((await exportNote()).packet, packet)
})
test('HEAD change during the actual Markdown scan rejects preview', async (t) => {
  const { file, run, preview, advance } = await repository(t)
  let changed = false
  const open = fs.open
  const mock = t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await open(...args)
    if (args[0] === file && !changed) {
      changed = true
      advance()
    }
    return handle
  })
  syncBuiltinESMExports()
  try {
    await assert.rejects(run(preview), /STALE_CONTEXT/)
    assert.equal(changed, true)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
})
for (const state of ['timeout', 'busy', 'restricted'] as const) {
  test('final inspection fails closed on ' + state, async (t) => {
    const { inspections, exportNote } = await repository(t)
    const read = inspections.read.bind(inspections)
    let calls = 0
    inspections.read = async (...args) =>
      ++calls === 2 ? { state, refreshedAt: new Date().toISOString() } : read(...args)
    await assert.rejects(exportNote(), /STALE_CONTEXT/)
    assert.equal(calls, 2)
  })
}
for (const event of [
  'repository unavailable',
  'archived',
  'removed',
  'note changed',
  'note deleted',
  'vault replaced',
  'token changed',
  'cancelled',
  'shutdown',
]) {
  test('in-flight export rejects ' + event, async (t) => {
    const { root, repo, db, inspections, service, project, controller, file, exportNote } =
      await repository(t, event !== 'repository unavailable')
    const read = inspections.read.bind(inspections)
    let calls = 0
    inspections.read = async (...args) => {
      const value = await read(...args)
      if (++calls === 1 && event === 'repository unavailable')
        renameSync(repo.path, repo.path + 'Offline')
      if (calls === 2)
        switch (event) {
          case 'archived':
            db.update(project, { archived: true, revision: 1 })
            break
          case 'removed':
            db.remove(project, 1)
            break
          case 'note changed':
            writeFileSync(file, '---\nproject: null\n---\nChanged')
            break
          case 'note deleted':
            unlinkSync(file)
            break
          case 'vault replaced':
            renameSync(join(root, 'JARVIS'), join(root, 'old'))
            mkdirSync(join(root, 'JARVIS'))
            break
          case 'token changed':
            db.recordVault({ ...db.vault()!, token: randomUUID() })
            break
          case 'cancelled':
            controller.abort()
            break
          case 'shutdown':
            void service.close()
            break
        }
      return value
    }
    await assert.rejects(exportNote(), Problem)
    assert.equal(calls, 2)
  })
}
