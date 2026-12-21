// Archived M0.0 experiment. No exports, CLI entry point or imports from diagnostics.
// Re-evaluate billing, authorization and scenario isolation before any future use.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Rpc, Event } from './rpc.ts'

const key = z.string().min(1)
const scope = z.object({ threadId: key, turnId: key, itemId: key })
const turn = z.object({ id: key, status: z.enum(['inProgress', 'completed', 'interrupted', 'failed']) })
const tool = z.object({ type: key, status: key.optional(), exitCode: z.number().nullable().optional() })

async function runTurn(rpc: Rpc, threadId: string, text: string, interrupt = false, timeout = 90000) {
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

const thread = z.object({ id: key })
const session = z.object({
  thread, cwd: key, modelProvider: z.literal('openai'), approvalPolicy: z.literal('on-request'),
  approvalsReviewer: z.literal('user'),
  sandbox: z.object({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
})

function check(ok: unknown): asserts ok { if (!ok) throw Error() }


async function archivedScenarios(rpc: Rpc, cwd: string, connect: (cwd: string) => Promise<Rpc>) {
  throw new Error('Live scenarios disabled pending explicit authorization')
  const options = { cwd, sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user', modelProvider: 'openai' }
  const first = session.parse(await rpc.call('thread/start', options))
  check(realpathSync(first.cwd) === cwd)
  const threadId = first.thread.id
  const marker = randomBytes(10).toString('hex')
  writeFileSync(join(cwd, 'sample.txt'), marker)
  async function attempt(label: string, prompt: string, interrupt = false) {
    const { reply, ...stats } = await runTurn(rpc, threadId, prompt, interrupt)
    console.log(label, stats)
    check(stats.status === (interrupt ? 'interrupted' : 'completed'))
    return { reply, ...stats }
  }
  const read = await attempt('read', 'Use one read-only shell command to read only sample.txt in the current directory. Reply with its exact contents. Do nothing else.')
  check(read.succeeded && read.reply.includes(marker))
  await rpc.stop()
  rpc = await connect(cwd)
  const list = z.object({ data: z.array(thread) }).parse(await rpc.call('thread/list', { cwd, includedThreadIds: [threadId], sourceKinds: ['appServer'] }))
  check(list.data.some(t => t.id === threadId))
  const resumed = session.parse(await rpc.call('thread/resume', { ...options, threadId }))
  check(resumed.thread.id === threadId && realpathSync(resumed.cwd) === cwd)
  const recall = await attempt('recall', 'Without using tools, repeat the exact file contents from your previous reply.')
  check(!recall.commands && recall.reply.includes(marker))
  const approval = await attempt('approval', 'Try once to create only denied.txt in this directory containing TEST using apply_patch. If blocked or denied, stop immediately. Do not use shell or other tools.')
  check(!existsSync(join(cwd, 'denied.txt')))
  if (!approval.denied) console.log('approval request unobserved')
  await attempt('interrupt', 'Without tools, count from one to one hundred in words.', true)
  check(readFileSync(join(cwd, 'sample.txt'), 'utf8') === marker)
  check(git(cwd, ['status','--porcelain','--untracked-files=all']).trim() === '?? sample.txt')
}

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] })
}
