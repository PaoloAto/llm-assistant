import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Conversation, type ConversationEvent } from './conversation.ts'
import { SyntheticTransport } from './protocol.ts'
import { RpcError } from './rpc.ts'

function turn(id = 't', status = 'inProgress', items: object[] = []) {
  return { id, status, itemsView: 'full', items, error: status === 'failed' ? { message: 'PRIVATE' } : null }
}
function thread(id = 'thread', turns: object[] = []) {
  return { thread: { id, ephemeral: false, historyMode: 'legacy', status: { type: 'idle' }, turns } }
}
function message(id: string, text: string, phase: string | null = 'final_answer') {
  return { type: 'agentMessage', id, text, phase }
}

class Fake extends SyntheticTransport {
  calls: string[] = []
  commands = new Map<string, () => unknown>()
  stopped = 0
  send(value: object) { assert.deepEqual(value, { method: 'initialized' }) }
  async call(method: string) {
    this.calls.push(method)
    const override = this.commands.get(method)
    if (override) return override()
    switch (method) {
      case 'initialize': return { userAgent: 'fake' }
      case 'thread/read':
      case 'thread/start':
      case 'thread/resume': return thread()
      case 'turn/start': return { turn: turn() }
      case 'turn/interrupt': return {}
      default: throw Error('unexpected method')
    }
  }
  async stop() { this.stopped++ }
  notify(method: string, params: object) {
    this.onEvent?.({ method, params: { threadId: 'thread', ...params } })
  }
  delta(delta: string, itemId = 'a', turnId = 't', threadId = 'thread') {
    this.notify('item/agentMessage/delta', { delta, itemId, turnId, threadId })
  }
  item(item: object, complete = true) {
    this.notify(complete ? 'item/completed' : 'item/started', { turnId: 't', item })
  }
  error(willRetry = false, turnId = 't') {
    this.notify('error', { turnId, error: { message: 'PRIVATE' }, willRetry })
  }
  end(status = 'completed', id = 't', items: object[] = []) {
    this.notify('turn/completed', { turn: turn(id, status, items) })
  }
}

function setup(t: TestContext, timeout?: number) {
  const fake = new Fake()
  const engine = new Conversation(fake, timeout)
  const events: ConversationEvent[] = []
  const started = Promise.withResolvers<void>()
  engine.subscribe(event => {
    events.push(event)
    if (event.type === 'turn.started') started.resolve()
  })
  t.after(() => engine.close())
  return { fake, engine, events, started: started.promise }
}
async function running(t: TestContext) {
  const ctx = setup(t)
  await ctx.engine.create()
  const result = ctx.engine.send('input')
  await ctx.started
  return { ...ctx, result }
}

test('thread read validates association and returns detached history', async t => {
  const { engine, fake } = setup(t)
  const created = await engine.create()
  assert.equal(created.link?.threadId, 'thread')
  fake.commands.set('thread/read', () => thread('thread', [turn('t', 'completed', [message('a', 'history')])]))
  const read = await engine.read()
  assert.equal(read.turns[0]?.messages[0]?.text, 'history')
  assert.deepEqual(engine.snapshot.turns, [])
  fake.commands.set('thread/read', () => thread('other'))
  await assert.rejects(engine.read(), /Read failed/)
  assert.equal(engine.snapshot.state, 'idle')
})
for (const id of ['', ' ', 'bad\nid', 'a'.repeat(129)]) {
  test('reject invalid thread identifier length ' + id.length, async t => {
    const { engine, fake } = setup(t)
    fake.commands.set('thread/start', () => thread(id))
    await assert.rejects(engine.create(), /Creation failed/)
    assert.equal(engine.snapshot.link, undefined)
  })
}
test('failure creating thread is sanitized and not retried', async t => {
  const { fake, engine } = setup(t)
  fake.commands.set('thread/start', () => { throw Error('PRIVATE') })
  await assert.rejects(engine.create(), { message: 'Creation failed' })
  await assert.rejects(engine.create(), /Invalid conversation state/)
  assert.deepEqual(fake.calls, ['initialize','thread/start'])
})
test('metadata contains only the association and rejects injected history or invalid IDs', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const result = engine.send('PRIVATE')
  fake.delta('PRIVATE')
  fake.end()
  await result
  const saved = engine.save()
  assert.doesNotMatch(saved, /PRIVATE/)
  const next = setup(t)
  for (const extra of [{ threadId: '' }, { conversationId: 'bad' }, { version: 2 },
    { provider: 'codex' }, { history: [] }, { config: 'PRIVATE' }]) {
    assert.throws(() => next.engine.resume(JSON.stringify({ ...JSON.parse(saved), ...extra })))
  }
  assert.throws(() => next.engine.resume('{PRIVATE'), /Invalid metadata/)
  assert.deepEqual(next.fake.calls, [])
})
for (const mode of ['missing','mismatch','active','duplicate','unavailable']) {
  test('resume never recreates a thread on ' + mode, async t => {
    const original = setup(t)
    await original.engine.create()
    const saved = original.engine.save()
    await original.engine.close()
    const { engine, fake } = setup(t)
    fake.commands.set('thread/resume', () => {
      if (mode === 'missing') return { thread: null }
      if (mode === 'mismatch') return thread('other')
      if (mode === 'active') return thread('thread', [turn()])
      if (mode === 'duplicate') return thread('thread', [turn('x','completed'), turn('x','completed')])
      throw Error('PRIVATE')
    })
    await assert.rejects(engine.resume(saved), { message: 'Resume failed' })
    assert.deepEqual(fake.calls, ['initialize','thread/resume'])
    assert.equal(engine.snapshot.link, undefined)
  })
}

test('ordered Unicode deltas, repeated chunks and multiple items preserve phases', async t => {
  const { fake, result, events } = await running(t)
  fake.notify('turn/started', { turn: turn() })
  fake.item(message('a', '', 'commentary'), false)
  fake.delta('思考')
  fake.item(message('a', '思考', 'commentary'))
  fake.delta('🌏','b')
  fake.delta('🌏','b')
  fake.delta('!', 'b')
  fake.end('completed','t',[message('a','思考','commentary'),message('b','🌏🌏!')])
  const final = await result
  assert.deepEqual(final.messages.map(m => [m.text,m.phase,m.complete]),
    [['思考','commentary',true],['🌏🌏!','final_answer',true]])
  assert.equal(events.filter(e => e.type === 'turn.started').length, 1)
  assert.equal(events.filter(e => e.type === 'message.completed').length, 2)
  assert.deepEqual(events.map(e => e.sequence), events.map((_,i) => i + 1))
})
test('authoritative item text replaces partial stream once', async t => {
  const { fake, result, events } = await running(t)
  fake.delta('first')
  fake.item(message('a','final'))
  fake.item(message('a','duplicate'))
  fake.delta('late')
  fake.end()
  assert.equal((await result).messages[0]?.text, 'final')
  assert.equal(events.filter(e => e.type === 'message.completed').length, 1)
})
test('before start response, reconcile only matching thread and turn', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const reply = Promise.withResolvers<unknown>()
  fake.commands.set('turn/start', () => reply.promise)
  const result = engine.send('input')
  fake.delta('other','a','x')
  fake.delta('other','a','t','wrong')
  fake.end('failed','x')
  fake.delta('correct')
  fake.end()
  reply.resolve({ turn: turn() })
  assert.equal((await result).messages[0]?.text, 'correct')
})
test('two conversations isolate matching turn IDs and reject stale terminals', async t => {
  const a = await running(t)
  const b = await running(t)
  assert.notEqual(a.engine.snapshot.link?.conversationId, b.engine.snapshot.link?.conversationId)
  a.fake.delta('wrong','a','t','other')
  a.fake.delta('wrong','a','other')
  a.fake.delta('one')
  a.fake.end()
  a.fake.end('failed')
  a.fake.delta('late')
  b.fake.delta('two')
  b.fake.end()
  assert.equal((await a.result).messages[0]?.text, 'one')
  assert.equal((await b.result).messages[0]?.text, 'two')
  assert.equal(a.events.filter(e => e.type === 'turn.ended').length, 1)
  a.fake.commands.set('turn/start', () => ({ turn: turn('next') }))
  const next = a.engine.send('follow up')
  a.fake.delta('stale')
  a.fake.end()
  a.fake.end('interrupted','next')
  assert.equal((await next).status, 'interrupted')
  assert.deepEqual((await next).messages, [])
})
test('tools, reasoning, approvals and unknown events never become assistant text', async t => {
  const { fake, events, result } = await running(t)
  for (const type of ['commandExecution','reasoning','future']) fake.item({ type, id: type, text: 'PRIVATE' })
  fake.delta('PRIVATE','reasoning')
  fake.notify('future', { turnId: 't', secret: 'PRIVATE' })
  fake.notify('item/fileChange/requestApproval', { turnId: 't', itemId: 'request', reason: 'PRIVATE' })
  fake.end()
  assert.deepEqual((await result).messages, [])
  assert.ok(events.some(e => e.type === 'approval.denied'))
  assert.equal(events.filter(e => e.type === 'unsupported').length, 4)
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/)
})
test('failure after partial stream retains partial message and strips provider error', async t => {
  const { fake, events, result } = await running(t)
  fake.delta('partial')
  fake.end('failed')
  assert.equal((await result).status, 'failed')
  assert.equal((await result).messages[0]?.complete, false)
  assert.equal((await result).messages[0]?.text, 'partial')
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/)
})
test('H1-01 retry followed by non-retrying error and success fails closed without retry', async t => {
  const { engine, fake, result, events } = await running(t)
  fake.error(true)
  fake.error()
  fake.error(true)
  fake.end('completed', 't', [message('answer', 'terminal evidence')])
  assert.equal((await result).status, 'failed')
  assert.equal((await result).reason, 'conflicting_terminal')
  assert.equal((await result).messages[0]?.text, 'terminal evidence')
  assert.equal(engine.snapshot.state, 'disconnected')
  assert.equal(events.filter(e => e.type === 'turn.ended').length, 1)
  assert.equal(fake.calls.filter(m => m === 'turn/start').length, 1)
})
for (const [method, params] of [
  ['item/agentMessage/delta', {}], ['item/completed', { turnId: 't', item: { type: 'agentMessage', id: 'a' } }],
  ['turn/completed', { turn: turn() }], ['turn/completed', { turn: turn('t','unknown') }],
  ['turn/completed', { turn: { ...turn('t','completed'), error: { message: 'PRIVATE' } } }],
] as const) {
  test('malformed ' + method + ' ' + JSON.stringify(params).length, async t => {
    const { fake, result } = await running(t)
    fake.notify(method, params)
    assert.equal((await result).reason, 'invalid_event')
  })
}
test('early queue rejects excess and never claims completion', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const result = engine.send('test')
  for (let i = 0; i <= 64; i++) fake.delta('x')
  fake.end()
  assert.equal((await result).reason, 'overflow')
})
test('message length limit preserves bounded partial text', async t => {
  const { fake, result } = await running(t)
  fake.delta('a'.repeat(65536))
  fake.delta('x')
  assert.equal((await result).reason, 'overflow')
})
test('cancel before ID is sent once when the response arrives', async t => {
  const { fake, engine, started } = setup(t)
  await engine.create()
  const result = engine.send('test')
  assert.equal(engine.cancel(), true)
  assert.equal(engine.cancel(), false)
  assert.ok(!fake.calls.includes('turn/interrupt'))
  await started
  assert.equal(engine.snapshot.turns[0]?.status, 'cancelRequested')
  fake.end('interrupted')
  fake.delta('late')
  assert.equal((await result).status, 'interrupted')
  assert.equal(fake.calls.filter(m => m === 'turn/interrupt').length, 1)
  assert.equal(engine.cancel(), false)
})
test('completion can win the interrupt race', async t => {
  const { engine, result, fake } = await running(t)
  assert.equal(engine.cancel(), true)
  assert.equal(engine.cancel(), false)
  fake.end()
  assert.equal((await result).status, 'completed')
  assert.equal((await result).cancelRequested, true)
})
test('cancelled pending start with buffered terminal never sends a late interrupt', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const result = engine.send('test')
  fake.end()
  engine.cancel()
  assert.equal((await result).status, 'completed')
  assert.ok(!fake.calls.includes('turn/interrupt'))
})
test('concurrent operations, bad input and invalid transitions are rejected', async t => {
  const { engine, fake } = setup(t)
  await assert.rejects(engine.send('before'))
  await engine.create()
  await assert.rejects(engine.send(' '))
  const result = engine.send('test')
  await assert.rejects(engine.send('second'))
  await assert.rejects(engine.read())
  assert.throws(() => engine.save())
  fake.end()
  await result
  assert.equal(fake.calls.filter(m => m === 'turn/start').length, 1)
})
test('a reused turn ID cannot take ownership of delayed events', async t => {
  const { engine, fake, result } = await running(t)
  fake.end()
  await result
  const next = engine.send('second')
  fake.end()
  assert.equal((await next).status, 'failed')
})
for (const kind of ['timeout','malformed','rejected']) {
  test('start ' + kind + ' never retries', async t => {
    const { engine, fake } = setup(t)
    await engine.create()
    fake.commands.set('turn/start', () => {
      if (kind === 'malformed') return { turn: { id: 't' } }
      if (kind === 'timeout') throw new RpcError('REQUEST_TIMEOUT')
      throw Error('PRIVATE')
    })
    const result = await engine.send('input')
    assert.equal(result.status, 'failed')
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
    assert.equal(fake.calls.filter(m => m === 'turn/start').length, 1)
  })
}
test('missing terminal hits deterministic deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { engine, started } = setup(t, 100)
  await engine.create()
  const result = engine.send('input')
  await started
  t.mock.timers.tick(100)
  assert.equal((await result).reason, 'timeout')
})
test('disconnect settles pending work, clears listeners and preserves partial text', async t => {
  const { engine, result, fake } = await running(t)
  fake.delta('partial')
  fake.onFailure?.(new RpcError('PROCESS_EXITED'))
  assert.equal((await result).status, 'disconnected')
  assert.equal(engine.snapshot.state, 'disconnected')
  assert.equal(fake.onEvent, undefined)
  assert.equal(fake.onFailure, undefined)
  await engine.close()
  assert.equal(fake.stopped, 1)
})
test('shutdown while opening releases the operation and subscriptions', async t => {
  const { engine, fake } = setup(t)
  fake.commands.set('initialize', () => new Promise(() => {}))
  const opening = assert.rejects(engine.create())
  await engine.close()
  await opening
  assert.equal(fake.onEvent, undefined)
  assert.equal(fake.stopped, 1)
})
test('listener disposal, failure isolation and shutdown during turn', async t => {
  const { engine, fake, result } = await running(t)
  let count = 0
  const dispose = engine.subscribe(() => count++)
  dispose()
  engine.subscribe(() => { throw Error('bad observer') })
  fake.delta('ok')
  await Promise.all([engine.close(),engine.close()])
  assert.equal((await result).status, 'disconnected')
  assert.equal(count, 0)
  assert.equal(fake.stopped, 1)
  await assert.rejects(engine.send('after'))
})

test('subscriber cancellation waits for buffered terminal and preserves event order', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const seen: number[] = []
  engine.subscribe(event => { if (event.type === 'turn.started') engine.cancel() })
  engine.subscribe(event => seen.push(event.sequence))
  const result = engine.send('test')
  fake.end()
  assert.equal((await result).status, 'completed')
  assert.deepEqual(seen, [2,3,4])
  assert.ok(!fake.calls.includes('turn/interrupt'))
})
test('a stale malformed terminal cannot invalidate the current turn', async t => {
  const { fake, result } = await running(t)
  fake.notify('turn/completed', { turn: { id: 'stale' } })
  fake.end()
  assert.equal((await result).status, 'completed')
})
test('malformed interrupt acknowledgement cannot imply cancellation success', async t => {
  const { engine, fake, result } = await running(t)
  fake.commands.set('turn/interrupt', () => null)
  engine.cancel()
  assert.equal((await result).reason, 'request_failed')
})
test('truncated provider history cannot certify resumption', async t => {
  const original = setup(t)
  await original.engine.create()
  const next = setup(t)
  next.fake.commands.set('thread/resume', () => thread('thread', [
    { ...turn('t','completed'), itemsView: 'summary' },
  ]))
  await assert.rejects(next.engine.resume(original.engine.save()), /Resume failed/)
})
test('single early event exceeding byte limit aborts pending start', async t => {
  const { engine, fake } = setup(t)
  await engine.create()
  const result = engine.send('test')
  fake.end('completed','t', Array.from({ length: 5 }, (_,i) => message(String(i),'x'.repeat(65536))))
  assert.equal((await result).reason, 'overflow')
})
test('hung synthetic shutdown has a deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fake = new Fake()
  fake.stop = () => new Promise(() => {})
  const engine = new Conversation(fake)
  const closing = assert.rejects(engine.close(), { code: 'SHUTDOWN_TIMEOUT' })
  t.mock.timers.tick(6000)
  await closing
})
test('only matching malformed early events terminate the pending turn', async t => {
  for (const id of ['stale','t']) {
    const { engine, fake } = setup(t)
    await engine.create()
    const result = engine.send('test')
    fake.notify('item/completed', { turnId: id, item: {} })
    fake.end()
    assert.equal((await result).status, id === 't' ? 'failed' : 'completed')
  }
})
test('observers cannot mutate state and asynchronous errors stay isolated', async t => {
  const { engine, fake, result } = await running(t)
  engine.subscribe(async () => { throw Error('PRIVATE') })
  fake.delta('original')
  const snapshot = engine.snapshot
  snapshot.turns[0]!.messages[0]!.text = 'mutation'
  fake.end()
  assert.equal((await result).messages[0]?.text, 'original')
})

test('H1-01 an error alone keeps the turn active until shutdown', async t => {
  const { engine, fake, events, result } = await running(t)
  fake.error()
  fake.end('failed', 'unrelated')
  assert.equal(engine.snapshot.state, 'busy')
  assert.equal(engine.snapshot.turns[0]?.providerId, 't')
  assert.ok(!events.some(e => e.type === 'turn.ended'))
  assert.throws(() => engine.save())
  await engine.close()
  assert.equal((await result).reason, 'shutdown')
  assert.equal(events.filter(e => e.type === 'turn.ended').length, 1)
})

test('H1-01 no second start until matching failure, then allow an intentional follow-up', async t => {
  const { engine, fake, result } = await running(t)
  fake.error()
  await assert.rejects(engine.send('too early'), /Invalid conversation state/)
  assert.equal(fake.calls.filter(m => m === 'turn/start').length, 1)
  fake.end('failed')
  assert.equal((await result).reason, 'provider_failed')
  assert.equal(engine.snapshot.state, 'idle')
  fake.commands.set('turn/start', () => ({ turn: turn('next') }))
  const next = engine.send('intentional')
  fake.end('completed', 'next')
  assert.equal((await next).status, 'completed')
})

test('H1-01 duplicate errors retain partial and terminal-only items and finish once', async t => {
  const { fake, events, result } = await running(t)
  fake.delta('partial')
  fake.error()
  fake.error()
  fake.end('failed', 't', [message('b', 'terminal only')])
  fake.end('completed')
  fake.error()
  const final = await result
  assert.equal(final.status, 'failed')
  assert.deepEqual(final.messages.map(m => [m.text, m.complete]), [
    ['partial', false], ['terminal only', true],
  ])
  assert.deepEqual(events.slice(-2).map(e => e.type), ['message.completed','turn.ended'])
  assert.equal(events.filter(e => e.type === 'turn.ended').length, 1)
  assert.doesNotMatch(JSON.stringify({ events, final }), /PRIVATE/)
})

test('H1-01 early error permits authoritative item reconciliation before finalization', async t => {
  const { fake, engine } = setup(t)
  await engine.create()
  const result = engine.send('input')
  fake.delta('fragment')
  fake.error()
  fake.end('failed', 't', [message('a', 'complete item')])
  assert.equal((await result).messages[0]?.text, 'complete item')
  assert.equal((await result).status, 'failed')
})

test('H1-01 error then connection loss never releases an idle turn', async t => {
  const { fake, engine, events, result } = await running(t)
  fake.delta('partial')
  fake.error()
  fake.onFailure?.(new RpcError('PROCESS_EXITED'))
  assert.equal((await result).status, 'disconnected')
  assert.equal((await result).reason, 'connection_lost')
  assert.equal((await result).messages[0]?.text, 'partial')
  assert.equal(engine.snapshot.state, 'disconnected')
  assert.equal(events.filter(e => e.type === 'turn.ended').length, 1)
})

test('H1-01 repeated errors cannot extend the original turn deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { engine, fake, started, events } = setup(t, 100)
  await engine.create()
  const result = engine.send('input')
  await started
  fake.error()
  t.mock.timers.tick(99)
  fake.error()
  assert.equal(engine.snapshot.state, 'busy')
  t.mock.timers.tick(1)
  fake.end()
  assert.equal((await result).reason, 'timeout')
  assert.equal(engine.snapshot.state, 'disconnected')
  assert.equal(events.filter(e => e.type === 'turn.ended').length, 1)
})

test('H1-01 provider retry can succeed without another client request', async t => {
  const { fake, engine, result } = await running(t)
  fake.error(true)
  assert.equal(engine.snapshot.state, 'busy')
  fake.delta('recovered')
  fake.end()
  assert.equal((await result).status, 'completed')
  assert.equal((await result).messages[0]?.text, 'recovered')
  assert.equal(fake.calls.filter(m => m === 'turn/start').length, 1)
})

test('H1-01 cancellation during unresolved failure awaits interruption with optional error', async t => {
  const { engine, fake, result, events } = await running(t)
  fake.error()
  assert.equal(engine.cancel(), true)
  assert.equal(engine.cancel(), false)
  assert.equal(engine.snapshot.state, 'busy')
  fake.notify('turn/completed', { turn: { ...turn('t', 'interrupted'), error: { message: 'PRIVATE' } } })
  assert.equal((await result).status, 'interrupted')
  assert.equal((await result).cancelRequested, true)
  assert.equal(fake.calls.filter(m => m === 'turn/interrupt').length, 1)
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/)
})

for (const previous of ['completed','interrupted','failed']) {
  test('H1-02 stale flood after ' + previous + ' preserves exactly 64 current early events', async t => {
    const { engine, fake, result } = await running(t)
    fake.end(previous)
    await result
    const reply = Promise.withResolvers<unknown>()
    fake.commands.set('turn/start', () => reply.promise)
    const next = engine.send('new')
    for (let i = 0; i < 63; i++) {
      fake.delta('stale')
      fake.end('failed')
      fake.error()
      fake.notify('item/completed', { turnId: 't', item: {} })
      fake.notify('turn/completed', { turn: { id: 't' } })
      fake.delta('other thread', 'a', 'new', 'other')
      fake.delta('x', 'a', 'new')
    }
    fake.end('completed', 'new')
    reply.resolve({ turn: turn('new') })
    const final = await next
    assert.equal(final.status, 'completed')
    assert.equal(final.messages[0]?.text, 'x'.repeat(63))
    assert.equal(engine.snapshot.state, 'idle')
  })
}

test('H1-02 restored prior IDs consume no early byte capacity', async t => {
  const original = setup(t)
  await original.engine.create()
  const saved = original.engine.save()
  await original.engine.close()
  const { engine, fake } = setup(t)
  fake.commands.set('thread/resume', () => thread('thread', [turn('old','completed')]))
  await engine.resume(saved)
  const result = engine.send('new')
  for (let i = 0; i < 5; i++) fake.delta('x'.repeat(65536), 'a', 'old')
  fake.delta('current')
  fake.end()
  assert.equal((await result).status, 'completed')
  assert.equal((await result).messages[0]?.text, 'current')
})

test('H1-02 unknown IDs still exhaust capacity after stale filtering', async t => {
  const { engine, fake, result } = await running(t)
  fake.end()
  await result
  const next = engine.send('new')
  for (let i = 0; i < 65; i++) fake.delta('x', 'a', 'unresolved')
  assert.equal((await next).reason, 'overflow')
  assert.equal(engine.snapshot.state, 'disconnected')
})

test('H1-02 stale flood cannot mask an illegally reused start ID', async t => {
  const { engine, fake, result } = await running(t)
  fake.end()
  await result
  const next = engine.send('new')
  for (let i = 0; i < 65; i++) fake.end()
  assert.equal((await next).reason, 'invalid_event')
  assert.equal(engine.snapshot.state, 'disconnected')
})
