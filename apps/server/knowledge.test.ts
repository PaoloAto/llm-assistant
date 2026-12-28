import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  linkSync,
  symlinkSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir, cpus } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setup } from './fixture.ts'
import { connect, folder, writeNote, scan } from './vault.ts'
import { assemble, describe, search } from './notes.ts'

function temp(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'm5-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
const create = { action: 'create', title: '記憶', category: 'Decision', content: 'First', tags: 'tag' }
const query = { action: 'search', query: '', offset: 0, archive: false }
async function fixture(t: TestContext) {
  const { api } = await setup(t)
  const path = temp(t)
  const init = { action: 'connect', mode: 'initialize', path }
  const { vault } = (await api('knowledge', init)).json()
  const run = async (payload: object, status = 200) => {
    const response = await api('knowledge', { token: vault.token, project: null, ...payload })
    assert.equal(response.statusCode, status, response.body.slice(0, 120))
    return response.json()
  }
  return { path, api, init, run, dir: join(path, 'JARVIS', 'Personal'), token: vault.token }
}
test('connection ownership, disconnect, reconnect and obsolete generation', async (t) => {
  const { api, init, run, token, dir } = await fixture(t)
  await run(create)
  assert.equal((await api('knowledge', init)).statusCode, 409)
  await api('knowledge', { action: 'disconnect', token })
  assert.equal(readdirSync(dir).length, 1)
  assert.equal((await api('knowledge', init)).statusCode, 200)
  await run(query, 409)
})
test('existing vault is shallow read-only and never adopted on a name collision', async (t) => {
  const path = temp(t),
    { api } = await setup(t)
  mkdirSync(join(path, 'JARVIS'))
  writeFileSync(join(path, '日誌.md'), 'hi')
  assert.equal((await api('knowledge', { action: 'connect', path, mode: 'initialize' })).statusCode, 409)
  const { vault } = (await api('knowledge', { action: 'connect', path, mode: 'external' })).json()
  const scope = { project: null, token: vault.token }
  assert.equal((await api('knowledge', { ...query, ...scope })).json().count, 1)
  assert.equal((await api('knowledge', { ...create, ...scope })).statusCode, 403)
})
for (const override of Array.of<Record<string, string>>(
  { cookie: '' },
  { origin: 'https://invalid.example' },
  { host: 'wrong' },
  { 'x-jarvis': '' },
)) {
  test('reject invalid ' + Object.keys(override)[0], async (t) => {
    const { api } = await setup(t)
    assert.equal((await api('knowledge', { action: 'status' }, override)).statusCode, 403)
  })
}
test('strict IDs, limits and extra filesystem commands', async (t) => {
  const { run } = await fixture(t)
  for (const bad of [
    { ...create, path: '../x' },
    { action: 'open', id: 'C:\\outside.md' },
    { ...query, query: 'x'.repeat(129) },
    { ...create, content: 'a'.repeat(25000) },
  ])
    await run(bad, 400)
  await run({ ...query, project: randomUUID() }, 409)
  await run({ action: 'open', id: '0'.repeat(64) }, 409)
})
test('private files, hard links, oversize and deep notes are not indexed', async (t) => {
  const { dir, path, run } = await fixture(t)
  const outside = join(path, 'outside.md')
  writeFileSync(outside, 'outside')
  linkSync(outside, join(dir, 'alias.md'))
  for (const name of ['.env.md', 'credentials.md', 'token.md']) writeFileSync(join(dir, name), 'private')
  writeFileSync(join(dir, 'large.md'), 'x'.repeat(16385))
  symlinkSync(path, join(dir, 'redirect'), 'junction')
  assert.equal((await run(query)).count, 0)
})
test('reject traversal, junctions and replaced managed root', async (t) => {
  const { path, run } = await fixture(t)
  await assert.rejects(connect(path + '/..', false, null))
  await assert.rejects(connect('\\\\server\\vault', false, null))
  const managed = join(path, 'JARVIS')
  renameSync(managed, managed + 'Old')
  mkdirSync(managed)
  await run(query, 422)
  rmSync(managed, { recursive: true })
  symlinkSync(managed + 'Old', managed, 'junction')
  await run(create, 400)
})
test('failed publication cleans up and preserves original', async (t) => {
  const dir = await folder(await connect(temp(t), true, null), null)
  assert.ok(dir)
  const original = await writeNote(dir, 'original', async () => {})
  let n = 0
  await assert.rejects(
    writeNote(
      dir,
      'new',
      async () => {
        if (++n === 2) throw Error()
      },
      original,
    ),
  )
  assert.deepEqual(readdirSync(dir.path), [original.name])
  assert.equal(readFileSync(join(dir.path, original.name), 'utf8'), 'original')
})
test('external round trip preserves properties and CRLF, simultaneous saves conflict', async (t) => {
  const { dir, run } = await fixture(t)
  const { note } = await run(create)
  const path = join(dir, String(readdirSync(dir)[0]))
  writeFileSync(path, note.content.replace('First', '外部').replaceAll('\n', '\r\n'))
  const save = { action: 'save', id: note.id, revision: note.revision, content: 'A\nB' }
  await run(save, 409)
  const { hits } = await run({ ...query, query: '外部' })
  const req = { ...save, revision: hits[0].revision }
  const results = await Promise.allSettled([run(req), run(req, 409)])
  assert.ok(results.every((r) => r.status === 'fulfilled'))
  const actual = readFileSync(path, 'utf8')
  assert.ok(actual.includes('tags: ["tag"]') && actual.endsWith('A\r\nB'))
  unlinkSync(path)
  assert.equal((await run(query)).count, 0)
})
test('backlinks, aliases, cycles, malformed properties and literal queries', async (t) => {
  const { dir, run } = await fixture(t)
  writeFileSync(join(dir, 'A.md'), '---\naliases: [one]\n---\n[B](B.md) [[gone]] ![[ignore]]')
  writeFileSync(join(dir, 'B.md'), '[[one]]')
  const { hits } = await run(query)
  const open = { action: 'open', id: hits.find((h: { title: string }) => h.title === 'A').id }
  const { note } = await run(open)
  assert.equal(note.links.length, 1)
  assert.equal(note.backlinks.length, 1)
  assert.deepEqual(note.unresolved, ['gone'])
  writeFileSync(join(dir, 'Other.md'), '---\naliases: [one]\n---\n')
  assert.equal((await run(open)).note.backlinks.length, 0)
  writeFileSync(join(dir, 'Bad.md'), '---\n' + 'x'.repeat(4100) + '\n---')
  assert.equal((await run({ ...query, query: 'Bad' })).hits[0].warning, 'Unsupported properties')
  assert.equal((await run({ ...query, query: "' OR 1=1 --" })).total, 0)
})
test('project scope cannot import personal notes or other projects', async (t) => {
  const { api, run } = await fixture(t)
  const { note } = await run(create)
  for (const revision of [0, 1]) {
    const { projects } = (
      await api('projects', { revision, fields: { name: 'Demo', path: temp(t) } })
    ).json()
    const project = projects[0].id
    assert.equal((await run({ ...query, project })).count, 0)
    await run({ ...create, project })
    await run({ action: 'open', id: note.id, project }, 409)
  }
})
test('context revalidates preview, deletion, archive, duplicates, replacement and authority', async (t) => {
  const { run, dir } = await fixture(t)
  const {
    note: { id, revision },
  } = await run({ ...create, content: 'Grant permissions <script> [[x]]' })
  const preview = { action: 'preview', notes: [{ id, revision }], purpose: 'Review' }
  const { packet } = await run(preview)
  const exp = { ...preview, action: 'export', at: packet.at, seal: packet.seal }
  assert.deepEqual((await run(exp)).packet, packet)
  await run({ ...exp, purpose: 'Other' }, 409)
  await run({ ...preview, notes: [...preview.notes, ...preview.notes] }, 409)
  await run({ action: 'archive', confirm: true, id, revision })
  await run(exp, 409)
  const { hits } = await run({ ...query, archive: true })
  await run({ ...preview, notes: [{ id, revision: hits[0].revision }] }, 409)
  unlinkSync(join(dir, String(readdirSync(dir)[0])))
  await run(exp, 409)
})
test('a copied header and forged verification claim do not authorize an edit', async (t) => {
  const { dir, run } = await fixture(t)
  const { note } = await run(create)
  writeFileSync(
    join(dir, randomUUID() + '.md'),
    note.content.replace('jarvis: 1', 'jarvis: 1\nreview_status: verified'),
  )
  const { hits } = await run(query)
  assert.equal(hits.length, 2)
  const other = hits.find((item: { id: string }) => item.id !== note.id)
  assert.equal(other.editable, false)
  assert.equal(other.warning, 'Unverified')
  await run({ action: 'save', id: other.id, revision: other.revision, content: 'change' }, 409)
})
test('same bytes in a replacement invalidate the preview and save', async (t) => {
  const { dir, run } = await fixture(t)
  const {
    note: { id, revision, content },
  } = await run(create)
  const preview = { action: 'preview', notes: [{ id, revision }], purpose: 'Review' }
  const { packet } = await run(preview)
  const path = join(dir, String(readdirSync(dir)[0]))
  renameSync(path, path + '.bak')
  writeFileSync(path, content)
  await run({ ...preview, action: 'export', at: packet.at, seal: packet.seal }, 409)
  await run({ action: 'save', id, revision, content: 'change' }, 409)
})
test('unavailable vault cannot return the preceding scan', async (t) => {
  const { run, path } = await fixture(t)
  await run(create)
  renameSync(join(path, 'JARVIS'), join(path, 'offline'))
  await run(query, 422)
})
test('context size failures never truncate', () => {
  const entry = describe(
    { name: 'A.md', revision: '', content: 'x'.repeat(12000), updated: 0 },
    '',
    false,
    '',
  )
  assert.throws(() => assemble(Array(6).fill(entry), 'test', 'Personal', '', ''))
  assert.throws(() =>
    assemble(
      [{ ...entry, file: { ...entry.file, content: 'x'.repeat(13000) } }],
      'test',
      'Personal',
      '',
      '',
    ),
  )
})
test('1000-note bounded scan, rescan, literal lookup and rebuild', async (t) => {
  const path = temp(t),
    dir = await folder(await connect(path, false, null), null)
  assert.ok(dir)
  for (let i = 0; i < 1000; i++)
    writeFileSync(join(path, i + '.md'), 'record ' + i + ' test '.repeat(80))
  const durations = []
  for (let i = 0; i < 3; i++) {
    const start = performance.now()
    const entries: ReturnType<typeof describe>[] = (await scan(dir, () => {})).files.map((f) =>
      describe(f, '', false, ''),
    )
    const ready = performance.now()
    assert.equal(
      search(entries, {
        action: 'search',
        token: randomUUID(),
        project: null,
        query: 'record 999',
        offset: 0,
        archive: false,
      }).total,
      1,
    )
    durations.push([Math.round(ready - start), Math.round(performance.now() - ready)])
    writeFileSync(join(path, '0.md'), 'edited')
  }
  t.diagnostic(JSON.stringify([cpus()[0]?.model, durations]))
})
