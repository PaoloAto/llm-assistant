import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Conversation } from './conversation.ts'
import { SyntheticTransport } from './protocol.ts'
import { Rpc } from './rpc.ts'

// A fixed Node-only peer. The parent holds synthetic provider history across
// restarts, separately from the association serialized by Conversation.
const script = `
const send = value => console.log(JSON.stringify(value))
const threadId = 'synthetic-thread'
const turns = JSON.parse(process.argv[1])
let ready = false
let approval
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result } = JSON.parse(line)
  const reply = result => send({ id, result })
  const notify = (method, data) => send({ method, params: { threadId, ...data }, emittedAtMs: 1 })
  if (method === 'initialize') return reply({ userAgent: 'offline' })
  if (method === 'initialized') { ready = true; return }
  if (!ready) process.exit(1)
  if (id === 'approval') {
    if (result?.decision !== 'decline') process.exit(2)
    notify('turn/completed', { turn: approval })
    return
  }
  if (method === 'thread/start' && turns.length) process.exit(3)
  if (method !== 'thread/start' && params.threadId !== threadId) process.exit(4)
  if (['thread/start','thread/resume','thread/read'].includes(method)) {
    if (method === 'thread/read' && params.includeTurns !== true) process.exit(5)
    return reply({ thread: { id: threadId, status: { type: 'idle' }, ephemeral: false, historyMode: 'legacy', turns } })
  }
  if (method !== 'turn/start') process.exit(6)
  const input = params.input[0].text
  if (input === 'exit') process.exit(7)
  const n = turns.length
  const turnId = 'turn-' + n
  const itemId = 'item-' + n
  const turn = { id: turnId, itemsView: 'full', status: 'inProgress', items: [], error: null }
  notify('turn/started', { turn })
  reply({ turn })
  const text = n ? turns[n-1].items[1].text + '!' : 'hello'
  const item = { type: 'agentMessage', id: itemId, text, phase: 'final_answer' }
  notify('item/started', { turnId, item: { ...item, text: '' }, startedAtMs: 1 })
  notify('item/agentMessage/delta', { turnId, itemId, delta: text })
  notify('item/completed', { turnId, item, completedAtMs: 2 })
  approval = { ...turn, status: 'completed', items: [
    { type: 'userMessage', id: 'u' + n, content: params.input }, item,
  ] }
  turns.push(approval)
  send({ method: 'item/commandExecution/requestApproval', id: 'approval',
    params: { threadId, turnId, itemId: 'cmd' } })
})
`

class Peer extends SyntheticTransport {
  readonly rpc: Rpc
  history: unknown = []
  constructor(history: unknown = []) {
    super()
    this.rpc = new Rpc(process.execPath, ['-e', script, JSON.stringify(history)], process.cwd())
    this.rpc.onEvent = e => this.onEvent?.(e)
    this.rpc.onFailure = e => this.onFailure?.(e)
  }
  send(message: object) { this.rpc.send(message) }
  async call(method: string, params: object) {
    const result = await this.rpc.call(method, params)
    if (method === 'thread/read') this.history = (result as { thread: { turns: unknown } }).thread.turns
    return result
  }
  stop() { return this.rpc.stop() }
}

test('stdio restart restores provider history separately from logical identity', async t => {
  const first = new Peer()
  const engine = new Conversation(first)
  t.after(() => engine.close())
  const events: string[] = []
  engine.subscribe(e => events.push(e.type))
  const { link } = await engine.create()
  const reply = await engine.send('synthetic question')
  assert.equal(reply.status, 'completed')
  assert.equal(reply.messages[0]?.text, 'hello')
  assert.deepEqual(events, ['conversation.created','turn.started','message.started',
    'message.delta','message.completed','approval.denied','turn.ended'])
  assert.equal((await engine.send('follow up')).messages[0]?.text, 'hello!')
  assert.equal((await engine.read()).turns.length, 2)
  const saved = engine.save()
  assert.doesNotMatch(saved, /question|hello/)
  await engine.close()
  assert.equal(first.rpc.child.exitCode, 0)
  assert.equal(first.rpc.pending.size, 0)
  const second = new Peer(first.history)
  const restored = new Conversation(second)
  t.after(() => restored.close())
  const resumed: string[] = []
  restored.subscribe(e => resumed.push(e.type))
  const snapshot = await restored.resume(saved)
  assert.deepEqual(snapshot.link, link)
  assert.deepEqual(resumed, ['conversation.resumed'])
  assert.equal(snapshot.turns[0]?.input, 'synthetic question')
  assert.equal(snapshot.turns[0]?.providerId, reply.providerId)
  assert.equal(snapshot.turns[1]?.messages[0]?.text, 'hello!')
  assert.equal((await restored.send('continue')).messages[0]?.text, 'hello!!')
  await restored.close()
  assert.equal(second.rpc.child.exitCode, 0)
  assert.equal(second.rpc.pending.size, 0)
})
test('process exit during start settles without success', async t => {
  const peer = new Peer()
  const engine = new Conversation(peer)
  t.after(() => engine.close())
  await engine.create()
  assert.equal((await engine.send('exit')).status, 'disconnected')
  await engine.close()
  assert.equal(peer.rpc.pending.size, 0)
})
test('raw RPC, absent transport and shared synthetic transports are rejected', async t => {
  const peer = new Peer()
  const engine = new Conversation(peer)
  t.after(() => engine.close())
  for (const transport of [peer.rpc, undefined, peer, { mode: 'synthetic' }]) {
    assert.throws(() => new Conversation(transport as SyntheticTransport), /Synthetic transport required/)
  }
})
test('native diagnostic boundary rejects writes even with a synthetic child', async t => {
  const rpc = new Rpc(process.execPath, ['-e', 'process.stdin.on("data",()=>process.exit(55))', 'app-server'], process.cwd())
  t.after(() => rpc.stop())
  for (const method of ['thread/start','thread/resume','turn/start','account/login/start','config/value/write']) {
    assert.throws(() => rpc.send({ method }), { code: 'UNSUPPORTED_REQUEST' })
  }
  assert.throws(() => rpc.send([{ method: 'turn/start' }]), { code: 'UNSUPPORTED_REQUEST' })
  assert.throws(() => rpc.send({ method: 'model/list', toJSON: () => ({ method: 'turn/start' }) }),
    { code: 'UNSUPPORTED_REQUEST' })
  await assert.rejects(rpc.call('turn/start'), { code: 'UNSUPPORTED_REQUEST' })
  await rpc.stop()
  assert.equal(rpc.child.exitCode, 0)
})
test('package has only diagnostic probes and rejects unsupported actions before discovery', () => {
  const pkg = JSON.parse(readFileSync('package.json','utf8'))
  assert.deepEqual(Object.entries(pkg.scripts).filter(([k]) => k.startsWith('probe')).map(([,v]) => v),
    ['', ' doctor',' account',' models',' usage',' activation',' routing'].map(arg => 'node scripts/m0/probe.ts' + arg))
  assert.doesNotMatch(JSON.stringify(pkg.scripts), /live|turn\/start|conversation\.ts/)
  for (const args of [['--live'], ['routing','--live'], ['activation','--live'], ['turn/start']]) {
    const child = spawnSync(process.execPath, ['scripts/m0/probe.ts', ...args], {
      encoding: 'utf8', env: { PATH: '', SystemRoot: process.env.SystemRoot }, timeout: 5000,
    })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /unsupported diagnostic/)
    assert.equal(child.stdout, '')
  }
})
