import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { z } from 'zod'

const key = z.string().min(1)
const id = z.union([key, z.number().int()])
const record = z.record(z.string(), z.unknown())
const envelope = z.strictObject({
  id: id.optional(), method: key.optional(), params: record.nullish(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number().int(), message: z.string() }).optional(),
  jsonrpc: z.literal('2.0').optional(),
})
const scope = z.object({ threadId: key, turnId: key, itemId: key })
const turn = z.object({ id: key, status: z.enum(['inProgress', 'completed', 'interrupted', 'failed']) })
const tool = z.object({ type: key, status: key.optional(), exitCode: z.number().nullable().optional() })
type Event = { method: string, params: Record<string, unknown> }

export class Rpc {
  child: ChildProcessWithoutNullStreams
  pending = new Map<number, PromiseWithResolvers<unknown>>()
  next = 0
  failure?: Error
  onEvent: (event: Event) => void = () => {}
  onFailure: (err: Error) => void = () => {}
  closed: Promise<void>

  constructor(file: string, args: string[], cwd: string) {
    const env = { ...process.env }
    for (const key of Object.keys(env)) {
      if (/^(OPENAI_|CODEX_API_KEY|CODEX_ACCESS_TOKEN|AZURE_OPENAI_)/i.test(key)) delete env[key]
    }
    const child = this.child = spawn(file, args, { cwd, env, windowsHide: true })
    this.closed = new Promise(resolve => child.once('close', () => resolve()))
    const fail = () => this.fail(new Error('server disconnected'))
    child.once('error', fail)
    child.once('exit', fail)
    child.stdin.on('error', fail)
    child.stderr.on('error', fail).resume()
    child.stdout.on('error', fail)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('error', fail).on('close', fail).on('line', line => {
      if (this.failure) return
      try { this.receive(JSON.parse(line)) }
      catch { this.fail(new Error('invalid server message')) }
    })
  }

  fail(error: Error) {
    if (this.failure) return
    this.failure = error
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    this.onFailure(error)
  }

  send(value: unknown) {
    if (this.failure) throw this.failure
    this.child.stdin.write(JSON.stringify(value) + '\n')
  }

  async call(method: string, params: object = {}, timeout = 30000) {
    const id = ++this.next
    const timer = setTimeout(() => this.fail(new Error('request timeout')), timeout)
    try {
      this.send({ id, method, params })
      const waiter = Promise.withResolvers<unknown>()
      this.pending.set(id, waiter)
      return await waiter.promise
    } finally {
      clearTimeout(timer)
      this.pending.delete(id)
    }
  }

  receive(value: unknown) {
    const m = envelope.parse(value)
    if (m.method) {
      if ('result' in m || m.error) throw Error()
      const params = m.params ?? {}
      if (m.id !== undefined) {
        if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(m.method)) {
          scope.parse(params)
          this.send({ id: m.id, result: { decision: 'decline' } })
        } else {
          this.send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } })
          return
        }
      } else if (m.method.endsWith('/requestApproval')) throw Error()
      this.onEvent({ method: m.method, params })
      return
    }
    const waiter = typeof m.id === 'number' && this.pending.get(m.id)
    if (!waiter || ('result' in m) === !!m.error) throw Error()
    if (m.error) waiter.reject(new Error('RPC error ' + m.error.code))
    else waiter.resolve(m.result)
  }

  async stop() {
    this.child.stdin.end()
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 2500)
    try { await this.closed } finally { clearTimeout(timer) }
  }
}

export async function runTurn(rpc: Rpc, threadId: string, text: string, interrupt = false, timeout = 90000) {
  const done = Promise.withResolvers<void>()
  // A terminal event or disconnect may precede the start response.
  void done.promise.catch(() => {})
  let turnId: string | undefined
  const early: Event[] = []
  const evidence = { status: 'pending', deltas: 0, reply: '', commands: 0, succeeded: 0, denied: 0 }
  function observe(event: Event) {
    if (!turnId) {
      if (early.length >= 1000) throw Error()
      early.push(event)
      return
    }
    const { method, params } = event
    if (params.threadId !== threadId || evidence.status !== 'pending') return
    if (method === 'turn/completed') {
      const result = turn.parse(params.turn)
      if (result.id !== turnId) return
      if (result.status === 'inProgress') throw Error()
      evidence.status = result.status
      done.resolve()
    } else if (params.turnId === turnId) {
      if (method === 'item/agentMessage/delta') {
        evidence.reply += scope.extend({ delta: z.string() }).parse(params).delta
        evidence.deltas++
      } else if (method === 'item/completed') {
        const item = tool.parse(params.item)
        if (item.type === 'commandExecution') {
          evidence.commands++
          if (item.status === 'completed' && item.exitCode === 0) evidence.succeeded++
        }
      } else if (method.endsWith('/requestApproval')) evidence.denied++
    }
  }
  rpc.onEvent = observe
  rpc.onFailure = done.reject
  const timer = setTimeout(() => rpc.fail(Error('turn timeout')), timeout)
  try {
    const result = await rpc.call('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] })
    turnId = z.object({ turn }).parse(result).turn.id
    for (const event of early) observe(event)
    if (interrupt && evidence.status === 'pending') await rpc.call('turn/interrupt', { threadId, turnId })
    await done.promise
    return evidence
  } finally {
    clearTimeout(timer)
    rpc.onEvent = rpc.onFailure = () => {}
  }
}
