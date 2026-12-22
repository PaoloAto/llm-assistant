import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { event, type Change } from '@jarvis/contracts'
import { setup } from './fixture.ts'

type Context = Awaited<ReturnType<typeof setup>>
function socket(ctx: Context, extra: Record<string, string> = {}) {
  return new WebSocket('ws://' + ctx.session.host + '/events', {
    headers: { origin: ctx.headers.origin, cookie: ctx.headers.cookie, ...extra },
  })
}
async function subscribe(ctx: Context, path: string) {
  const ws = socket(ctx)
  const received: Change[] = []
  ws.on('message', (message) => received.push(event.parse(JSON.parse(message.toString()))))
  await once(ws, 'open')
  const sub = JSON.stringify({ type: 'subscribe', conversationId: path.split('/')[1] })
  ws.send(sub)
  await once(ws, 'message')
  assert.equal(received[0]?.type, 'subscribed')
  return { ws, received, sub }
}
test('unauthenticated and cross-origin upgrades are forbidden', async (t) => {
  const ctx = await setup(t, true)
  for (const headers of [
    { cookie: 'bad' },
    { origin: 'https://example.invalid' },
    { host: 'other.invalid' },
  ] as Record<string, string>[]) {
    const ws = socket(ctx, headers)
    await assert.rejects(once(ws, 'open'), /403/)
  }
  assert.equal(ctx.sockets.count(), 0)
})
test('invalid frames and forged native actions cannot activate anything', async (t) => {
  const ctx = await setup(t, true)
  const path = await ctx.create()
  for (const payload of ['bad', '{"method":"turn/start"}', 'x'.repeat(1025)]) {
    const { ws } = await subscribe(ctx, path)
    ws.send(payload)
    const [code] = await once(ws, 'close')
    assert.ok([1008, 1009].includes(code))
  }
  assert.equal((await ctx.api(path)).json().turns.length, 0)
})
test('one subscription, ordered deltas, exactly one completion and no history leakage', {
  timeout: 15000,
}, async (t) => {
  const ctx = await setup(t, true)
  const a = await ctx.create(),
    b = await ctx.create()
  const { ws, received, sub } = await subscribe(ctx, a)
  const other = await subscribe(ctx, b)
  ws.send(sub)
  await ctx.api(a + '/messages', { content: 'stream', requestId: randomUUID() })
  while (!received.some((e) => e.type === 'turn.completed')) await once(ws, 'message')
  let answer = ''
  for (const change of received) {
    if (change.type !== 'message.delta') continue
    assert.equal(change.offset, answer.length)
    answer += change.text
  }
  assert.equal(answer, (await ctx.api(a)).json().messages[1].content)
  assert.equal(received.filter((e) => e.type === 'message.completed').length, 1)
  assert.ok(!other.received.some((e) => 'turnId' in e))
  ws.close()
  other.ws.close()
  await Promise.all([once(ws, 'close'), once(other.ws, 'close')])
  await t.waitFor(() => assert.equal(ctx.sockets.count(), 0), { timeout: 2500 })
})
test('reconnect observes existing attempt and cancellation without replay', {
  timeout: 12000,
}, async (t) => {
  const ctx = await setup(t, true)
  const path = await ctx.create()
  const first = await subscribe(ctx, path)
  await ctx.api(path + '/messages', { content: 'cancel', requestId: randomUUID() })
  first.ws.close()
  await once(first.ws, 'close')
  const { ws, received } = await subscribe(ctx, path)
  const turnId = (await ctx.api(path)).json().turns[0].id
  await ctx.api(path + '/cancel', { turnId })
  while (!received.some((e) => e.type === 'turn.cancelled')) await once(ws, 'message')
  assert.equal((await ctx.api(path)).json().turns.length, 1)
  ws.close()
})
