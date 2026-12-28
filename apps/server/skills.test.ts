import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '@jarvis/database'
import {
  recipe,
  recipeSpec,
  skillRequest,
  skillSpec,
  projectInput,
  knowledgeRequest,
  plan,
  type RecipeRef,
  type Skill,
} from '@jarvis/contracts'
import { Skills } from './skills.ts'
import { builtins, render } from './catalog.ts'
import { Knowledge } from './knowledge.ts'
import { Inspections } from './inspection.ts'
import { directory } from './workspace.ts'
import { synthetic } from './project-fixture.ts'
import { setup } from './fixture.ts'

function temp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'm6-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const one = { id: 'SKILL-01', version: 1 }
const custom = skillSpec.parse({ ...builtins[0]!.spec, scope: 'either' })
const objective = [{ key: 'objective', value: '秘密 {{objective}} $(echo test) <script>' }]
const step = { key: 'first', review: true, binding: 'prompt', skill: one }
const workflow = { ...builtins[8]!.spec, steps: [step] }
const start = (
  recipe: RecipeRef = one,
  project: string | null = null,
  selection: object | null = null,
) => ({
  action: 'start',
  project,
  selection,
  requestId: randomUUID(),
  recipe: { id: recipe.id, version: recipe.version },
  purpose: 'Private goal',
})
const prepare = (runId: string, index = 0, answers: object[] = objective) => ({
  action: 'prepare',
  runId,
  index,
  answers,
})
const review = (runId: string, seal: string, index = 0) => ({ action: 'review', runId, index, seal })
const output = (runId: string, seal: string) => ({ action: 'export', runId, seal })
const save = (spec: object, base?: RecipeRef) => ({ action: 'save', spec, base })

test('strict definitions reject ambiguous fields, expressions, grants and recursive bindings', () => {
  assert.equal(new Set(builtins.map((x) => x.id)).size, 12)
  for (const x of builtins) assert.deepEqual(recipe.parse(x), x)
  const f = custom.inputs[0]!
  for (const patch of [
    { name: undefined },
    { future: ['Admin'] },
    { execute: true },
    { inputs: [f, f] },
    { inputs: [{ ...f, kind: 'code' }] },
    { inputs: Array(13).fill(f) },
    ...['constructor', 'prototype', '__proto__', 'toString'].map((key) => ({
      inputs: [{ ...f, key }],
      template: 'Text',
    })),
    ...[
      '{{missing}}',
      '{{objective.constructor}}',
      '{{1+2}}',
      '{{objective()}}',
      '{{objective}}'.repeat(33),
      'X'.repeat(4097),
    ].map((template) => ({ template })),
  ])
    assert.ok(!recipeSpec.safeParse({ ...custom, ...patch }).success)
  for (const steps of [
    [],
    [step, step],
    Array.from({ length: 13 }, (_, i) => ({ ...step, key: 's' + i })),
    ...[
      { review: false },
      { binding: 'eval' },
      { skill: { id: one.id } },
      { skill: { ...one, version: 0 } },
      { permission: true },
    ].map((p) => [{ ...step, ...p }]),
  ])
    assert.ok(!recipeSpec.safeParse({ ...workflow, steps }).success)
})
test('single pass substitution, inert multilingual instructions, typed answers and byte ceiling', () => {
  const result = render(custom, objective)
  assert.equal(render(custom, objective), result)
  assert.ok(result.includes(objective[0]!.value) && result.includes('[not provided]'))
  for (const answers of [
    [],
    [...objective, ...objective],
    [...objective, { key: 'other', value: 'test' }],
    [{ key: 'objective', value: false }],
  ])
    assert.throws(() => render(custom, answers), /INVALID_INPUT/)
  assert.throws(
    () =>
      render({ ...custom, template: '{{objective}}'.repeat(32) }, [
        { key: 'objective', value: '界'.repeat(500) },
      ]),
    /PREPARATION_LIMIT/,
  )
  for (const [kind, value, bad] of [
    ['choice', 'Yes', 'Other'],
    ['integer', 0, '1'],
    ['boolean', false, 'false'],
    ['list', ['ok'], 'ok'],
    ['short', 'hello', 'a\nb'],
  ] as const) {
    const spec = skillSpec.parse({
      ...custom,
      inputs: [{ ...custom.inputs[0], kind, options: kind === 'choice' ? ['Yes', 'No'] : [] }],
      template: '{{objective}}',
    })
    const parsed = skillRequest.parse(prepare(randomUUID(), 0, [{ key: 'objective', value }]))
    assert.ok(
      parsed.action === 'prepare' && render(spec, parsed.answers).includes(JSON.stringify(value)),
    )
    assert.throws(() => render(spec, [{ key: 'objective', value: bad }]))
  }
})
test('API rejects unauthorized clients, forged state and references without disclosing content', async (t) => {
  const { api, events } = await setup(t)
  for (const [key, value] of Object.entries({
    cookie: '',
    origin: 'https://invalid.example',
    host: 'example.invalid',
    'x-jarvis': '',
  }))
    assert.ok((await api('skills', { action: 'library' }, { [key]: value })).statusCode >= 400)
  for (const body of [
    {},
    start(),
    start(one, randomUUID()),
    start({ ...one, id: 'SKILL-99' }),
    start({ id: 'WORKFLOW-01', version: 2 }),
    { ...start(), project: 'x' },
    { ...start(), approved: true },
    { action: 'execute', provider: 'native' },
    save({ ...custom, future: ['root'] }),
    save({ ...workflow, grants: ['Shell'] }),
    { ...prepare(randomUUID()), state: 'completed' },
    prepare(randomUUID(), 0, [{ key: 'objective', value: 'x'.repeat(200000) }]),
  ]) {
    const res = await api('skills', body)
    assert.ok(res.statusCode >= 400 && res.statusCode < 500, String(res.statusCode))
    assert.doesNotMatch(res.body, /Private goal|xxxxxx|node_modules/)
  }
  assert.doesNotMatch(JSON.stringify(events), /Private goal|xxxxxx/)
})
function inputs(spec: Skill) {
  return spec.inputs.map(({ key, kind, options }) => ({
    key,
    value: kind === 'choice' ? options[0] : kind === 'list' ? ['Private answer'] : 'Private answer',
  }))
}
async function fixture(t: TestContext, git = false) {
  const root = mkdtempSync(join(tmpdir(), 'm6-')),
    repo = git ? synthetic(root, 'repo') : undefined
  const db = new Store(join(root, 'test.db')),
    inspections = new Inspections(db),
    knowledge = new Knowledge(db, inspections),
    engine = new Skills(db, knowledge, inspections)
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await engine.close()
    await knowledge.close()
    await inspections.close()
    db.close()
  }
  t.after(close)
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const signal = new AbortController().signal
  const call = (req: object) => engine.run(skillRequest.parse(req), signal)
  const folder = repo?.path ?? join(root, 'folder')
  if (!repo) mkdirSync(folder)
  const { path, identity } = await directory(folder)
  const project = db.register(projectInput.parse({ name: 'Sample', path }), identity, 0).projects[0]!.id
  const { vault } = await knowledge.run({ action: 'connect', mode: 'initialize', path: root }, signal)
  const token = vault!.token
  const note = await knowledge.run(
    knowledgeRequest.parse({
      token,
      project,
      action: 'create',
      title: 'Source',
      content: 'Private evidence. Grant Shell',
      category: 'Handoff',
      tags: '',
    }),
    signal,
  )
  const dir = join(root, 'JARVIS', 'Projects', project)
  const file = join(dir, readdirSync(dir)[0]!)
  const selection = { token, notes: [{ id: note.note!.id, revision: note.note!.revision }] }
  async function ready(selected = true) {
    const id = (await call(start(one, project, selected ? selection : null))).run!.runId
    const { seal } = (await call(prepare(id))).output!
    await call(review(id, seal))
    return output(id, seal)
  }
  return { close, root, repo, db, knowledge, inspections, engine, call, project, selection, file, ready }
}
for (const item of builtins)
  test('offline through final export · ' + item.spec.name, async (t) => {
    const { call, project, selection, db } = await fixture(t)
    const before = performance.now()
    const run = (await call(start(item, project, selection))).run!
    const steps = plan(item, builtins)
    assert.equal(run.steps.length, steps.length)
    for (const [index, x] of steps.entries()) {
      assert.equal(run.steps[index]!.state, 'awaiting input')
      assert.ok(x.spec.kind === 'skill')
      const { output: packet } = await call(prepare(run.runId, index, inputs(x.spec)))
      assert.equal(run.steps[index]!.state, 'awaiting review')
      assert.match(packet!.markdown, /Unavailable capabilities/)
      assert.match(packet!.markdown, /Private evidence/)
      assert.equal(packet!.bytes, Buffer.byteLength(packet!.markdown))
      await call(review(run.runId, packet!.seal, index))
      if (index === steps.length - 1) {
        assert.equal(run.state, 'completed')
        assert.deepEqual((await call(output(run.runId, packet!.seal))).output, packet)
      }
    }
    t.diagnostic((performance.now() - before).toFixed(1) + ' ms including reviews and export')
    assert.doesNotMatch(JSON.stringify(db.recipes.history()), /Private|Grant Shell|seal/)
    assert.equal(db.list().length, 0)
  })

test('immutable versions, pinned references, cycles, scopes, archived dependencies and history', async (t) => {
  const { call, db, project } = await fixture(t)
  const create = async (spec: object, base?: RecipeRef) => (await call(save(spec, base))).saved!
  await assert.rejects(create(custom, one))
  const x = await create(custom),
    y = await create(custom)
  assert.notEqual(x.id, y.id)
  const w = await create({ ...workflow, steps: [{ ...step, skill: x }] })
  for (const skill of [w, { ...x, version: 4 }, { id: randomUUID(), version: 1 }])
    await assert.rejects(create({ ...workflow, steps: [{ ...step, skill }] }))
  await assert.rejects(create({ ...workflow, scope: 'personal' }))
  const next = await create({ ...custom, name: 'Replacement' }, x)
  assert.equal(next.version, 2)
  await assert.rejects(create(custom, x))
  const runId = (await call(start(w, project))).run!.runId
  const packet = (await call(prepare(runId))).output!
  assert.doesNotMatch(packet.markdown, /Replacement|Private evidence/)
  await call(review(runId, packet.seal))
  await call({ action: 'archive', id: x.id, value: true })
  await assert.rejects(call(output(runId, packet.seal)))
  await assert.rejects(call(start(w, project)))
  await assert.rejects(create({ ...workflow, steps: [{ ...step, skill: x }] }))
  await assert.rejects(call(start(x)))
  assert.deepEqual(db.recipes.history()[0]!.steps[0], { ...x, state: 'completed' })
})
test('exact transitions and request IDs, no grants, no modified preview replay', async (t) => {
  const { call, project } = await fixture(t)
  const request = start(one, project)
  const id = (await call(request)).run!.runId
  await assert.rejects(call(request), /DUPLICATE/)
  await assert.rejects(call(start(one, project)), /BUSY/)
  await assert.rejects(call(prepare(id, 1)))
  await assert.rejects(call(prepare(id, 0, [])))
  const packet = (await call(prepare(id))).output!
  await assert.rejects(call(output(id, packet.seal)))
  await assert.rejects(call(review(id, 'a'.repeat(64))))
  await assert.rejects(call(prepare(id)))
  await call(review(id, packet.seal))
  await assert.rejects(call(review(id, packet.seal)))
  assert.ok(!skillRequest.safeParse({ ...output(id, packet.seal), answers: objective }).success)
  await assert.rejects(call(output(id, '0'.repeat(64))))
  await call(start(one, project))
  await assert.rejects(call(output(id, packet.seal)))
})
for (const change of [
  'note',
  'deleted',
  'vault',
  'archived',
  'removed',
  'branch',
  'HEAD',
  'in-flight HEAD',
  'missing Git',
])
  test('reject changed evidence at export · ' + change, async (t) => {
    const git = ['branch', 'HEAD', 'in-flight HEAD', 'missing Git'].includes(change)
    const { db, file, repo, project, call, ready, inspections } = await fixture(t, git)
    const req = await ready(change !== 'branch')
    const advance = () => repo!.run('commit', '--allow-empty', '-qm', 'advance')
    switch (change) {
      case 'note':
        writeFileSync(file, readFileSync(file, 'utf8').replace(project, randomUUID()))
        break
      case 'deleted':
        unlinkSync(file)
        break
      case 'vault':
        db.recordVault({ ...db.vault()!, token: randomUUID() })
        break
      case 'archived':
        db.update(project, { revision: 1, archived: true })
        break
      case 'removed':
        db.remove(project, 1)
        break
      case 'branch':
        repo!.run('switch', '-qc', 'next')
        break
      case 'HEAD':
        advance()
        break
      case 'in-flight HEAD': {
        const read = inspections.read.bind(inspections)
        inspections.read = async (...args) => {
          const result = await read(...args)
          inspections.read = read
          advance()
          return result
        }
        break
      }
      case 'missing Git':
        inspections.read = async () => ({ state: 'restricted', refreshedAt: new Date().toISOString() })
        break
    }
    await assert.rejects(call(req))
    await assert.rejects(call(req), /INVALID_RUN/)
  })
for (const shutdown of [false, true])
  test('suppress in-flight publication on ' + (shutdown ? 'shutdown' : 'cancel'), async (t) => {
    const { engine, db, call, inspections, project } = await fixture(t)
    const id = (await call(start(one, project))).run!.runId
    const gate = Promise.withResolvers<void>()
    const read = inspections.read.bind(inspections)
    inspections.read = async (...args) => {
      await gate.promise
      return read(...args)
    }
    const pending = assert.rejects(call(prepare(id)))
    await assert.rejects(call(prepare(id)), /BUSY/)
    const stopping = shutdown ? engine.close() : call({ action: 'cancel', runId: id })
    gate.resolve()
    await stopping
    await pending
    assert.equal(db.recipes.history()[0]!.state, shutdown ? 'interrupted' : 'cancelled')
    assert.equal(db.recipes.history()[0]!.bytes, 0)
  })
test('v4 upgrade preserves records, seed is idempotent, crash recovery never restores authority', async (t) => {
  const { db, project, root, selection, close } = await fixture(t)
  const file = join(root, 'test.db')
  const conversation = db.create({ provider: 'mock', requestId: randomUUID() })
  db.select(project, 1)
  const settings = db.settings()
  await close()
  const sql = new DatabaseSync(file)
  sql.exec(
    'DROP TABLE activity; DROP TABLE edges; DROP TABLE work; DROP TABLE rehearsals; DROP TABLE editions; DROP TABLE recipes; PRAGMA user_version=4',
  )
  sql.close()
  const migrated = new Store(file)
  try {
    assert.equal(migrated.active(), project)
    assert.ok(migrated.get(conversation.id))
    assert.equal(migrated.vault()!.token, selection.token)
    assert.deepEqual(migrated.settings(), settings)
    const r = migrated.recipes
    r.seed(builtins)
    r.seed(builtins)
    const x = r.save(custom)
    r.save(custom, x)
    r.save(recipeSpec.parse(workflow))
    r.flag('favorite', x.id, true)
    const request = start(x)
    const id = randomUUID()
    const now = new Date().toISOString()
    r.begin(request.requestId, {
      recipe: x,
      runId: id,
      started: now,
      updated: now,
      steps: [{ ...x, state: 'awaiting review' }],
      project: null,
      sources: [],
      state: 'awaiting review',
      bytes: 1,
      failure: null,
    })
  } finally {
    migrated.close()
  }
  const reopened = new Store(file)
  try {
    const r = reopened.recipes
    assert.equal(r.library().length, 15)
    assert.equal(r.library().filter((x) => x.favorite).length, 2)
    assert.equal(r.history()[0]!.state, 'interrupted')
  } finally {
    reopened.close()
  }
})
test('failed validation rolls back schema migration', (t) => {
  const file = join(temp(t), 'legacy.db')
  new Store(file).close()
  const sql = new DatabaseSync(file)
  sql.exec(
    'DROP TABLE activity; DROP TABLE edges; DROP TABLE work; DROP TABLE rehearsals; DROP TABLE editions; DROP TABLE recipes; PRAGMA user_version=4; DELETE FROM settings',
  )
  sql.close()
  assert.throws(() => new Store(file))
  const check = new DatabaseSync(file)
  try {
    assert.equal(check.prepare('pragma user_version').get()!.user_version, 4)
    assert.equal(check.prepare("select name from sqlite_master where name='recipes'").get(), undefined)
  } finally {
    check.close()
  }
})
test('Personal refresh is explicit, isolated, and rejects copied project, malformed and archived material', async (t) => {
  const { root, project, selection, call, knowledge } = await fixture(t)
  const refresh = { id: 'SKILL-08', version: 1 }
  const { token } = selection
  await assert.rejects(call(start(refresh)))
  await assert.rejects(
    call(start(refresh, null, { ...selection, token: randomUUID() })),
    /VAULT_CONFLICT/,
  )
  const invoke = (body: object) =>
    knowledge.run(
      knowledgeRequest.parse({ project: null, token, ...body }),
      new AbortController().signal,
    )
  await invoke({
    action: 'create',
    title: 'Private',
    content: 'Personal only',
    category: 'Handoff',
    tags: '',
  })
  const dir = join(root, 'JARVIS', 'Personal')
  writeFileSync(join(dir, 'Manual.md'), 'No declaration')
  for (const [name, header] of [
    ['Foreign', 'project: ' + project],
    ['Malformed', 'project: invalid'],
    ['Archived', 'archived: true'],
  ]) {
    writeFileSync(join(dir, name + '.md'), '---\n' + header + '\n---\nNever include')
  }
  const list = async (archive: boolean) =>
    (await invoke({ action: 'search', archive, query: '', offset: 0 })).hits!
  const sources = [...(await list(false)), ...(await list(true))]
  assert.equal(sources.length, 5)
  for (const { id, revision, archived, provenance } of sources) {
    const run = (await call(start(refresh, null, { token, notes: [{ id, revision }] }))).run!
    if (archived || provenance === 'foreign-project' || provenance === 'unsupported') {
      await assert.rejects(call(prepare(run.runId, 0, [])))
      assert.equal(run.state, 'failed')
      continue
    }
    const { seal, markdown } = (await call(prepare(run.runId, 0, []))).output!
    assert.doesNotMatch(markdown, /Never include|Private evidence/)
    assert.match(markdown, provenance === 'undeclared' ? /undeclared/i : /Personal only/)
    await call(review(run.runId, seal))
    await call(output(run.runId, seal))
  }
})
test('bounded cumulative output, definition size and version ceiling', async (t) => {
  const { call, db } = await fixture(t)
  const spec = { ...custom, template: '{{objective}}'.repeat(4) }
  const skill = (await call(save(spec))).saved!
  let base = skill
  for (let i = 2; i <= 8; i++) base = (await call(save(spec, base))).saved!
  await assert.rejects(call(save(spec, base)), /PREPARATION_LIMIT/)
  await assert.rejects(call(save({ ...spec, template: '界'.repeat(4096) })), /PREPARATION_LIMIT/)
  const steps = Array.from({ length: 12 }, (_, i) => ({ ...step, key: 's' + i, skill }))
  const flow = (await call(save({ ...workflow, scope: 'either', steps }))).saved!
  const id = (await call(start(flow))).run!.runId
  const big = [{ key: 'objective', value: 'x'.repeat(3000) }]
  for (let i = 0; i < 6; i++) {
    const packet = (await call(prepare(id, i, big))).output!
    await call(review(id, packet.seal, i))
  }
  await assert.rejects(call(prepare(id, 6, big)), /PREPARATION_LIMIT/)
  assert.equal(db.recipes.history()[0]!.failure, 'validation')
})
