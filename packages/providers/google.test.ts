import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { event, type AccountEvidence } from '@jarvis/contracts'
import type { GoogleProfile } from '@jarvis/contracts/google'
import { Registry, EvidenceScope } from './index.ts'
import { maxOfflineAttempts, OfflineGoogle } from './google.ts'

const identity: AccountEvidence = {
  account: 'one',
  workspace: 'home',
  kind: 'personal',
  provider: 'google',
  compatibility: 'verified',
  authentication: 'connected',
  plan: null,
  route: 'account-native',
  model: 'fixture',
  configuration: 'clean',
  capabilities: 'text',
  entitlement: 'allowed',
  workspacePermission: 'allowed',
  transfer: 'allowed',
  usage: 'available',
  billing: 'unknown',
  normalUsage: 'accepted',
  tools: 'denied',
  filesystem: 'denied',
  isolation: 'verified',
}
function setup() {
  const scope = new EvidenceScope()
  const owner = scope.refresh()(identity)
  assert.ok(owner)
  const adapter = new OfflineGoogle(scope)
  const profile: GoogleProfile = {
    model: 'fixture',
    route: 'antigravity-headless',
    version: '1.5.30',
    conversationId: randomUUID(),
    turnId: randomUUID(),
    messageId: randomUUID(),
    capabilities: {
      conversationOnly: true,
      stream: true,
      resume: true,
      cancellation: 'terminal-report',
    },
  }
  return { scope, adapter, owner, profile }
}
function open() {
  const { adapter, owner, profile } = setup()
  return adapter.begin(owner, profile)
}

const conversation_id = 'fixture-one'
const init = {
  event: 'init',
  conversation_id,
  init: { cwd: 'synthetic-private', tools: [], permission_mode: 'request-review', model: 'fixture' },
}
const step = (fields: object = {}) => ({
  event: 'step_update',
  step_update: {
    conversation_id,
    step_index: 2,
    step_type: 'agent_response',
    state: 'DONE',
    ...fields,
  },
})
const result = (fields: object = {}) => ({
  event: 'result',
  result: { conversation_id, status: 'SUCCESS', num_turns: 1, response: 'ok', ...fields },
})
const encode = (s: string) => new TextEncoder().encode(s)
const wire = (...items: unknown[]) => encode(`${items.map((x) => JSON.stringify(x)).join('\n')}\n`)
function decode(data: Uint8Array, exit: number | null = 0) {
  const turn = open()
  turn.push(data)
  const outcome = turn.finish(exit)
  assert.ok(outcome)
  return outcome
}
function reject(data: Uint8Array) {
  const out = decode(data)
  assert.notEqual(out.state, 'completed')
  assert.deepEqual(Object.keys(out).sort(), ['localCancellation', 'state'])
}

test('official single-turn shapes with gaps, repeated text and separate counters', () => {
  const out = decode(
    wire(
      init,
      step({ step_index: 0, step_type: 'user_input' }),
      step({ state: 'ACTIVE', text_delta: 'a' }),
      step({ state: 'ACTIVE', text_delta: 'a' }),
      step({ text_delta: '!', usage: { input_tokens: 0 } }),
      step({ step_index: 5, step_type: 'checkpoint', usage: { cache_read_tokens: 4 } }),
      result({
        response: 'aa!',
        usage: { input_tokens: 15, output_tokens: 0, total_tokens: 16, thinking_tokens: 2 },
      }),
    ),
  )
  assert.ok(out.state === 'completed')
  assert.deepEqual(
    out.deltas.map((d) => [d.offset, d.text]),
    [
      [0, 'a'],
      [1, 'a'],
      [2, '!'],
    ],
  )
  assert.deepEqual(out.usage, [
    { scope: 'step', index: 2, counters: { input_tokens: 0 } },
    { scope: 'step', index: 5, counters: { cache_read_tokens: 4 } },
    {
      scope: 'session',
      counters: { input_tokens: 15, output_tokens: 0, total_tokens: 16, thinking_tokens: 2 },
    },
  ])
  assert.doesNotMatch(JSON.stringify(out), /fixture-one|private|permission_mode/)
})

test('every byte split including UTF-8, escaped quotes, CRLF and one-byte chunks', () => {
  const text = '好🌱 "key": \\'
  const bytes = encode(
    `${[init, step({ text_delta: text }), result({ response: text })]
      .map((x) => JSON.stringify(x))
      .join('\r\n')}\r\n`,
  )
  for (let i = 0; i <= bytes.length; i++) {
    const turn = open()
    turn.push(bytes.slice(0, i))
    turn.push(bytes.slice(i))
    const out = turn.finish(0)
    assert.ok(out?.state === 'completed')
    assert.deepEqual(
      out.deltas.map((d) => d.text),
      [text],
    )
    assert.deepEqual(out.usage, [])
  }
  const turn = open()
  for (const byte of bytes) turn.push(Uint8Array.of(byte))
  assert.equal(turn.finish(0)?.state, 'completed')
})

for (const finalOnly of [true, false]) {
  test(`UTF-16 limits and exact offsets for final-only=${finalOnly}`, () => {
    const text = `${'a'.repeat(511)}🪴${'水'.repeat(7679)}`
    const out = decode(
      wire(init, ...(finalOnly ? [] : [step({ text_delta: text })]), result({ response: text })),
    )
    assert.ok(out.state === 'completed')
    let answer = ''
    for (const delta of out.deltas) {
      assert.ok(event.safeParse(delta).success)
      assert.ok(delta.text.length <= 512 && delta.text.isWellFormed())
      assert.equal(delta.offset, answer.length)
      answer += delta.text
    }
    assert.equal(answer.length, 8192)
    assert.equal(answer, text)
    reject(wire(init, result({ response: `${text}x` })))
    reject(wire(init, step({ state: 'ACTIVE', text_delta: text }), step({ text_delta: 'a' }), result()))
  })
}

const bad: Record<string, unknown[]> = {
  'missing init': [result()],
  'missing result': [init, step({ text_delta: 'ok' })],
  'duplicate init': [init, init, result()],
  'duplicate terminal': [init, result(), result()],
  'trailing update': [init, result(), step()],
  'mismatched snapshot': [init, step({ text_delta: 'partial' }), result()],
  'empty response': [init, result({ response: '' })],
  'missing response': [init, result({ response: undefined })],
  'error on success': [init, result({ error: 'synthetic-private' })],
  surrogate: [init, result({ response: '\ud800' })],
  NUL: [init, result({ response: '\0' })],
  'wrong step association': [init, step({ conversation_id: 'other' }), result()],
  'wrong result association': [init, result({ conversation_id: 'else' })],
  'unsafe identifier': [{ ...init, conversation_id: 'bad/path' }, result()],
  'repeated closed step': [init, step(), step(), result()],
  'two answers': [init, step(), step({ step_index: 4 }), result()],
  'second input': [init, step(), step({ step_index: 4, step_type: 'user_input' }), result()],
  'step overlap': [init, step({ state: 'ACTIVE' }), step({ step_index: 3 }), result()],
  'active at success': [init, step({ state: 'ACTIVE' }), result()],
  'backwards step': [init, step(), step({ step_type: 'checkpoint', step_index: 1 }), result()],
  'non-response text': [init, step({ step_type: 'user_input', text_delta: 'ok' }), result()],
  'unexpected progress state': [init, step({ state: 'DONEISH' }), result()],
  'unknown status': [init, result({ status: 'COMPLETE' })],
  'multiple turns': [init, result({ num_turns: 2 })],
  'zero turns': [init, result({ num_turns: 0 })],
  'negative duration': [init, result({ duration_seconds: -1 })],
  'active usage': [init, step({ state: 'ACTIVE', usage: { input_tokens: 0 } }), step(), result()],
  'excessive counters': [init, result({ usage: { total_tokens: 2 ** 53 } })],
  'fractional index': [init, step({ step_index: 0.1 }), result()],
  'negative usage': [init, result({ usage: { input_tokens: -1 } })],
  'invented charges': [init, result({ usage: { price: 0 } })],
  'extra field': [init, { ...result(), reasoning: 'synthetic-private' }],
  'nested field': [init, result({ unknown: { secret: 'synthetic-private' } })],
}
for (const [label, records] of Object.entries(bad)) test(label, () => reject(wire(...records)))

const valid = new TextDecoder().decode(wire(init, result()))
for (const [label, raw] of Object.entries({
  'blank line': `\n${valid}`,
  'incomplete record': valid.slice(0, -3),
  'missing newline': valid.slice(0, -1),
  'trailing partial': `${valid}{`,
  'bare carriage return': valid.replace('{', '{\r'),
  'byte order mark': `\ufeff${valid}`,
  'invalid JSON': `{]${valid}`,
  primitive: `null\n${valid}`,
  'duplicate top level': valid.replace('{"event"', '{"event":"init","event"'),
  'duplicate nested': valid.replace('"status"', '"status":"ERROR","status"'),
  'escaped duplicate': valid.replace('"status"', '"sta\\u0074us":"ERROR","status"'),
  'prototype key': valid.replace('{"event"', '{"__proto__":{},"event"'),
  'huge exponent': valid.replace('"num_turns":1', '"num_turns":1e400'),
  'rounded integer': valid.replace('"num_turns":1', '"num_turns":1.00000000000000001'),
  'deep nesting': `${'['.repeat(3000) + ']'.repeat(3000)}\n${valid}`,
  'field budget': `${JSON.stringify(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i, 1])))}\n${valid}`,
  'line budget': ' '.repeat(65537) + valid,
  'byte budget': ' '.repeat(1024 * 1024) + valid,
}))
  test(label, () => reject(encode(raw)))

test('fatal invalid UTF-8 even in an otherwise ignored directory field', () => {
  const data = encode(valid)
  data[valid.indexOf('synthetic')] = 0xff
  reject(data)
})

test('record and aggregate budgets across many valid chunks', () => {
  for (const length of [0, 1500]) {
    const turn = open()
    turn.push(wire(init))
    const chunk = encode(`${' '.repeat(length) + JSON.stringify(step({ state: 'ACTIVE' }))}\n`)
    for (let i = 0; i < (length ? 750 : 1024); i++) turn.push(chunk)
    turn.push(wire(step(), result()))
    assert.equal(turn.finish(0)?.state, 'invalid')
  }
})

for (const [status, state] of Object.entries({
  ERROR: 'failed',
  INVALID: 'failed',
  WAITING: 'incomplete',
  RUNNING: 'incomplete',
  INTERRUPTED: 'interrupted',
  CANCELED: 'cancelled',
}))
  test(`terminal ${status} with no disclosure`, () => {
    const out = decode(
      wire(
        init,
        step({ state: 'ACTIVE', text_delta: 'private' }),
        result({ status, error: 'synthetic-private', response: 'private', num_turns: 0 }),
      ),
      1,
    )
    assert.deepEqual(out, { state, localCancellation: false })
  })

for (const blocked of [
  step({ step_type: 'tool', tool_name: 'command', tool_info: { private: true } }),
  step({ step_type: 'permission' }),
  step({ tool_name: 'command' }),
  step({ step_type: 'thinking' }),
  { event: 'control_request' },
  { event: 'unknown' },
])
  test(`unsupported tool or event ${JSON.stringify(blocked)}`, () => {
    const out = decode(wire(init, blocked, result()))
    assert.deepEqual(out, { state: 'blocked', localCancellation: false })
  })

test('no trust in mode, enabled tools or changed model', () => {
  for (const change of [
    { tools: ['command'] },
    { permission_mode: 'always-proceed' },
    { model: 'other' },
  ]) {
    assert.equal(decode(wire({ ...init, init: { ...init.init, ...change } }, result())).state, 'blocked')
  }
})

test('local stop does not prove provider cancellation, even if a success races it', () => {
  for (const terminal of ['SUCCESS', 'CANCELED', null]) {
    const turn = open()
    turn.push(wire(init))
    turn.cancel()
    if (terminal) turn.push(wire(result({ status: terminal })))
    assert.deepEqual(turn.finish(0), {
      state: terminal === 'CANCELED' ? 'cancelled' : 'cancel-requested',
      localCancellation: true,
    })
    assert.equal(turn.finish(0), undefined)
  }
})
test('lost process or exit cannot establish success', () => {
  for (const exit of [null, 1]) assert.equal(decode(wire(init, result()), exit).state, 'incomplete')
  assert.equal(open().finish(0)?.state, 'incomplete')
})

function nextProfile(profile: GoogleProfile): GoogleProfile {
  return { ...profile, turnId: randomUUID(), messageId: randomUUID() }
}

function complete(attempt: ReturnType<OfflineGoogle['begin']>) {
  attempt.push(wire(init, result()))
  const out = attempt.finish(0)
  assert.ok(out?.state === 'completed')
  return out.history
}

test('rejection before admission binds no conversation and spends neither ID', () => {
  const { adapter, owner, profile } = setup()
  const other = { ...profile, conversationId: randomUUID() }
  assert.throws(() => adapter.begin(owner, { ...other, model: 'other' }), /BLOCKED/)
  assert.throws(() => adapter.begin(owner, other, {}), /BLOCKED/)
  const first = adapter.begin(owner, profile)
  const next = nextProfile(profile)
  assert.throws(() => adapter.begin(owner, next), /BLOCKED/)
  const history = complete(first)
  assert.throws(() => adapter.begin(owner, { ...next, conversationId: other.conversationId }, history))
  complete(adapter.begin(owner, next, history))
})

test('M8-A-02 rejects either ID from any admitted turn with the current handle', () => {
  const { adapter, owner, profile } = setup()
  const a = complete(adapter.begin(owner, profile))
  const second = nextProfile(profile)
  const b = complete(adapter.begin(owner, second, a))
  const next = nextProfile(profile)
  assert.throws(() => adapter.begin(owner, next, a), /BLOCKED/)
  for (const old of [profile, second]) {
    assert.throws(() => adapter.begin(owner, old, b), /BLOCKED/)
    for (const turnId of [old.turnId, old.turnId.toUpperCase()])
      assert.throws(() => adapter.begin(owner, { ...next, turnId }, b), /BLOCKED/)
    for (const messageId of [old.messageId, old.messageId.toUpperCase()])
      assert.throws(() => adapter.begin(owner, { ...next, messageId }, b), /BLOCKED/)
  }
  complete(adapter.begin(owner, next, b))
})

test('identity accounting survives refresh and switching away and back', () => {
  const { adapter, scope, owner, profile } = setup()
  const first = complete(adapter.begin(owner, profile))
  const second = nextProfile(profile)
  const renewed = scope.refresh()(identity)
  assert.ok(renewed)
  assert.throws(() => adapter.begin(renewed, profile, first))
  const history = complete(adapter.begin(renewed, second, first))
  const other = scope.refresh()({ ...identity, account: 'two' })
  assert.ok(other)
  const next = nextProfile(profile)
  assert.throws(() => adapter.begin(other, next, history))
  const returned = scope.refresh()(identity)
  assert.ok(returned)
  assert.throws(() => adapter.begin(returned, { ...next, turnId: profile.turnId }, history))
  assert.throws(() => adapter.begin(returned, { ...next, messageId: profile.messageId }, history))
  complete(adapter.begin(returned, next, history))
})

test('accounting stops at 256 admissions without eviction or refresh reset', () => {
  const { adapter, scope, owner, profile } = setup()
  assert.equal(maxOfflineAttempts, 256)
  let history = complete(adapter.begin(owner, profile))
  for (let i = 1; i < maxOfflineAttempts; i++) {
    assert.throws(() => adapter.begin(owner, profile, history), /BLOCKED/)
    history = complete(adapter.begin(owner, nextProfile(profile), history))
  }
  const next = nextProfile(profile)
  assert.throws(() => adapter.begin(owner, next, history), /ATTEMPT_LIMIT/)
  const renewed = scope.refresh()(identity)
  assert.ok(renewed)
  assert.throws(() => adapter.begin(renewed, profile, history), /BLOCKED/)
  assert.throws(() => adapter.begin(renewed, next, history), /ATTEMPT_LIMIT/)
})

test('an admitted native identity mismatch cannot be retried after refresh', () => {
  const { adapter, scope, owner, profile } = setup()
  const history = complete(adapter.begin(owner, profile))
  const next = nextProfile(profile)
  const wrong = adapter.begin(owner, next, history)
  wrong.push(wire({ ...init, conversation_id: 'other' }, result({ conversation_id: 'other' })))
  assert.deepEqual(wrong.finish(0), { state: 'invalid', localCancellation: false })
  const renewed = scope.refresh()(identity)
  assert.ok(renewed)
  assert.throws(() => adapter.begin(renewed, next, history), /RECOVERY_REQUIRED/)
  assert.throws(() => adapter.begin(renewed, nextProfile(profile), history), /RECOVERY_REQUIRED/)
})

const partial = wire(step({ state: 'ACTIVE', text_delta: 'partial' }))
for (const [reason, data, exit, cancel, state] of [
  ['M8-A-01 transport loss', partial, null, false, 'incomplete'],
  ['missing terminal', partial, 0, false, 'incomplete'],
  ['malformed frame', encode('private\n'), 0, false, 'invalid'],
  ['permission event', wire(step({ step_type: 'permission' })), 0, false, 'blocked'],
  ['provider error', wire(result({ status: 'ERROR' })), 1, false, 'failed'],
  ['interruption', wire(result({ status: 'INTERRUPTED' })), 1, false, 'interrupted'],
  ['provider cancellation', wire(result({ status: 'CANCELED' })), 0, false, 'cancelled'],
  ['local stop', partial, null, true, 'cancel-requested'],
  ['success racing stop', wire(result()), 0, true, 'cancel-requested'],
  ['success with bad exit', wire(result()), 1, false, 'incomplete'],
] as const)
  test(`${reason} closes first and resumed attempts without replay or continuation`, () => {
    for (const resume of [false, true]) {
      const { adapter, scope, owner, profile } = setup()
      const history = resume ? complete(adapter.begin(owner, profile)) : undefined
      const input = resume ? nextProfile(profile) : profile
      const attempt = adapter.begin(owner, input, history)
      attempt.push(wire(init))
      if (cancel) attempt.cancel()
      attempt.push(data)
      assert.deepEqual(attempt.finish(exit), { state, localCancellation: cancel })
      assert.throws(() => adapter.begin(owner, input, history), /RECOVERY_REQUIRED/)
      const next = nextProfile(profile)
      assert.throws(() => adapter.begin(owner, next, history), /RECOVERY_REQUIRED/)
      attempt.push(wire(result()))
      attempt.cancel()
      assert.equal(attempt.finish(0), undefined)
      scope.refresh()({ ...identity, account: 'two' })
      const returned = scope.refresh()(identity)
      assert.ok(returned)
      assert.throws(() => adapter.begin(returned, next, history), /RECOVERY_REQUIRED/)
      assert.throws(() => adapter.begin(returned, next), /RECOVERY_REQUIRED/)
      assert.throws(
        () => adapter.begin(returned, { ...next, conversationId: randomUUID() }),
        /RECOVERY_REQUIRED/,
      )
    }
  })

test('an account switch during resume consumes the handle even if success arrived', () => {
  const { adapter, scope, owner, profile } = setup()
  const history = complete(adapter.begin(owner, profile))
  const next = nextProfile(profile)
  const resumed = adapter.begin(owner, next, history)
  resumed.push(wire(init, result()))
  scope.refresh()({ ...identity, account: 'two' })
  const returned = scope.refresh()(identity)
  assert.ok(returned)
  assert.deepEqual(resumed.finish(0), { state: 'stale', localCancellation: false })
  assert.throws(() => adapter.begin(returned, next, history), /RECOVERY_REQUIRED/)
  assert.throws(() => adapter.begin(returned, nextProfile(profile), history), /RECOVERY_REQUIRED/)
})

test('single active attempt, exact resume, scoped counters and late frames', () => {
  const { adapter, scope, profile, owner } = setup()
  const first = adapter.begin(owner, profile)
  assert.throws(() => adapter.begin(owner, profile))
  first.push(wire(init, result({ usage: { input_tokens: 3 } })))
  const answer = first.finish(0)
  assert.ok(answer?.state === 'completed')
  const next = { ...profile, turnId: randomUUID(), messageId: randomUUID() }
  assert.throws(() => adapter.begin(owner, next))
  assert.throws(() => adapter.begin(owner, next, {}))
  assert.throws(() => adapter.begin(owner, profile, answer.history))
  assert.throws(() => adapter.begin(owner, { ...next, conversationId: randomUUID() }, answer.history))
  assert.throws(() =>
    adapter.begin(
      owner,
      { ...next, capabilities: { ...next.capabilities, resume: false } },
      answer.history,
    ),
  )
  // Only pre-admission rejections above. The exact pair and handle remain usable.
  const renewed = scope.refresh()(identity)
  assert.ok(renewed)
  assert.throws(() => adapter.begin(owner, next, answer.history))
  const second = adapter.begin(renewed, next, answer.history)
  second.push(wire(init))
  first.push(wire(step({ text_delta: 'late' }), result()))
  first.cancel()
  assert.equal(first.finish(0), undefined)
  second.push(wire(result({ response: 'new', usage: { input_tokens: 40 } })))
  const resumed = second.finish(0)
  assert.ok(resumed?.state === 'completed')
  assert.deepEqual(resumed.usage, [{ scope: 'unknown', counters: { input_tokens: 40 } }])
  assert.equal(resumed.deltas[0]?.turnId, next.turnId)
  assert.equal(resumed.deltas[0]?.text, 'new')
  assert.throws(() => adapter.begin(renewed, profile, answer.history))
})

test('identity change before settlement, restricted history and no stale restoration', () => {
  for (const change of [
    { account: 'two' },
    { provider: 'codex' },
    { kind: 'managed' },
    { workspace: 'new' },
    { route: 'unknown' },
    { account: null },
    { workspacePermission: 'denied' },
    { model: 'other' },
    { configuration: 'other' },
    { capabilities: 'other' },
    { normalUsage: 'declined' },
  ]) {
    const { scope, owner, adapter, profile } = setup()
    const turn = adapter.begin(owner, profile)
    turn.push(wire(init, result()))
    const pending = scope.refresh()
    assert.deepEqual(turn.finish(0), { state: 'stale', localCancellation: false })
    pending({ ...identity, ...change })
    scope.refresh()(identity)
    assert.throws(() => adapter.begin(owner, profile))
  }
  const { scope, owner, adapter, profile } = setup()
  const first = adapter.begin(owner, profile)
  first.push(wire(init, result()))
  const answer = first.finish(0)
  assert.ok(answer?.state === 'completed')
  for (const change of [
    { account: 'two' },
    { kind: 'managed' },
    { workspace: 'new' },
    { transfer: 'denied' },
  ]) {
    const other = scope.refresh()({ ...identity, ...change })
    assert.ok(other)
    assert.throws(() =>
      adapter.begin(
        other,
        { ...profile, turnId: randomUUID(), messageId: randomUUID() },
        answer.history,
      ),
    )
  }
})

test('an invalid generation cannot deliver partial or completed output after switching back', () => {
  const { scope, adapter, profile, owner } = setup()
  const first = adapter.begin(owner, profile)
  first.push(wire(init, step({ state: 'ACTIVE', text_delta: 'private' })))
  scope.refresh()({ ...identity, account: 'different' })
  const returned = scope.refresh()(identity)
  assert.ok(returned)
  first.push(wire(step({ text_delta: ' text' }), result({ response: 'private text' })))
  assert.deepEqual(first.finish(0), { state: 'stale', localCancellation: false })
  const next = nextProfile(profile)
  assert.throws(() => adapter.begin(returned, profile), /RECOVERY_REQUIRED/)
  assert.throws(() => adapter.begin(returned, next), /RECOVERY_REQUIRED/)
  const fresh = new OfflineGoogle(scope).begin(returned, { ...next, conversationId: randomUUID() })
  first.push(wire(init, result()))
  assert.equal(fresh.finish(0)?.state, 'incomplete')
})

test('explicit zero and missing counters never become inferred turn usage', () => {
  const out = decode(wire(init, result({ duration_seconds: 0.5, usage: { cache_read_tokens: 0 } })))
  assert.ok(out.state === 'completed')
  assert.deepEqual(out.usage, [{ scope: 'session', counters: { cache_read_tokens: 0 } }])
})

test('no execution or compatibility inferred from synthetic evidence', () => {
  const { scope, owner, adapter, profile } = setup()
  for (const change of [
    { version: 'unreviewed' },
    { route: 'api' },
    { model: 'other' },
    { grant: true },
    { capabilities: {} },
  ])
    assert.throws(() => adapter.begin(owner, { ...profile, ...change }))
  for (const change of [
    { route: 'api' },
    { entitlement: 'denied' },
    { tools: 'enabled' },
    { provider: 'codex' },
  ]) {
    const denied = scope.refresh()({ ...identity, ...change })
    assert.ok(denied)
    assert.throws(() => adapter.begin(denied, profile))
  }
  const registry = new Registry()
  assert.equal(registry.list()[2].execution, 'planned')
  assert.throws(() => registry.executor('google'))
})

test('offline module imports exclude launch, transport, filesystem and registry dependencies', () => {
  for (const path of ['./google.ts', './google-decoder.ts', '../contracts/google.ts']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    const imports = [...source.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1])
    for (const name of imports)
      assert.ok(
        [
          '@jarvis/contracts',
          '@jarvis/contracts/google',
          './google-decoder.ts',
          './readiness.ts',
          './schema.ts',
          './index.ts',
        ].includes(name ?? ''),
      )
    assert.doesNotMatch(source, /\b(?:process|fetch|WebSocket|require|import)\s*\(|node:|scripts\/m0/)
  }
  assert.doesNotMatch(readFileSync(new URL('./index.ts', import.meta.url), 'utf8'), /from ['"].*google/)
})
