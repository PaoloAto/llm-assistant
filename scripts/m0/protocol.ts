import { z } from 'zod'
import { validate, type Event } from './rpc.ts'
import { isControlled, type Controlled } from './experiment.ts'

export abstract class SyntheticTransport {
  onEvent?: (event: Event) => void
  onFailure?: (error: Error) => void
  abstract call(method: string, params: object): Promise<unknown>
  abstract send(message: object): void
  abstract stop(): Promise<void>
}

export const identifier = z.string().min(1).max(128).regex(/^[\w.-]+$/)
const text = z.string().max(65536)
const status = z.enum(['inProgress', 'completed', 'failed', 'interrupted'])
const base = z.object({ type: z.string().min(1), id: identifier })
const assistant = base.extend({
  type: z.literal('agentMessage'), text,
  phase: z.enum(['commentary', 'partial_answer', 'final_answer']).nullable(),
})
const user = base.extend({
  type: z.literal('userMessage'),
  content: z.array(z.object({ type: z.literal('text'), text })).max(16),
})
const item = base.passthrough().transform((value, ctx) => {
  if (value.type === 'agentMessage' || value.type === 'userMessage') {
    const parsed = (value.type === 'agentMessage' ? assistant : user).safeParse(value)
    if (parsed.success) return parsed.data
    ctx.addIssue({ code: 'custom', message: 'Invalid message' })
    return z.NEVER
  }
  return { type: 'unsupported' as const, id: value.id }
})
const turn = z.object({
  id: identifier, status, itemsView: z.enum(['full','summary','notLoaded']), items: z.array(item).max(128),
  error: z.object({ message: z.string() }).nullable(),
}).refine(t => t.status === 'failed' || t.status === 'interrupted' || t.error === null)
const threadResponse = z.object({
  thread: z.object({
    id: identifier, ephemeral: z.literal(false),
    historyMode: z.literal('legacy'),
    status: z.object({ type: z.enum(['idle', 'notLoaded']) }),
    turns: z.array(turn).max(128),
  }),
})
const scope = z.object({ threadId: identifier, turnId: identifier })
const lifecycle = z.object({ threadId: identifier, turn })
const delta = scope.extend({ itemId: identifier, delta: text })
const activity = scope.extend({ item })
const approval = scope.extend({ itemId: identifier })
const failure = scope.extend({ willRetry: z.boolean(), error: z.object({ message: z.string() }) })

export type ProviderTurn = z.infer<typeof turn>
export type Message = {
  id: string
  text: string
  phase: z.infer<typeof assistant>['phase']
  complete: boolean
}

export function history(t: ProviderTurn) {
  if (t.status === 'inProgress' || t.itemsView !== 'full') throw Error('Incomplete history')
  const messages: Message[] = []
  const inputs: string[] = []
  const seen = new Set<string>()
  for (const i of t.items) {
    if (seen.has(i.id)) throw Error('Duplicate history item')
    seen.add(i.id)
    if (i.type === 'userMessage') inputs.push(...i.content.map(part => part.text))
    if (i.type === 'agentMessage') messages.push({ id: i.id, text: i.text, phase: i.phase, complete: true })
  }
  return { providerId: t.id, status: t.status, input: inputs.join(''), messages }
}

// Drop raw errors, private metadata and unsupported item bodies at the boundary.
export function decode({ method, params }: Event, threadId: string, turnId?: string) {
  // Discard identifiable foreign events before validating their payload.
  if (typeof params.threadId === 'string' && params.threadId !== threadId) return
  const nested = params.turn
  const id = (method === 'turn/started' || method === 'turn/completed')
    && nested && typeof nested === 'object' && 'id' in nested ? nested.id : params.turnId
  if (turnId && typeof id === 'string' && id !== turnId) return
  try { return parseSignal(method, params, threadId) }
  catch (error) {
    // Before the reply, only the server knows which turn we are awaiting.
    // Queue a scoped error marker instead of poisoning a different turn.
    if (!turnId && params.threadId === threadId && typeof id === 'string' && identifier.safeParse(id).success) {
      return { kind: 'invalid' as const, turnId: id }
    }
    throw error
  }
}

function parseSignal(method: string, params: Event['params'], threadId: string) {
  switch (method) {
    case 'turn/started':
    case 'turn/completed': {
      const { turn: t } = validate(lifecycle, params)
      if ((method === 'turn/started') !== (t.status === 'inProgress')) throw Error('Invalid status')
      return { kind: 'lifecycle' as const, turnId: t.id, status: t.status, items: t.items }
    }
    case 'item/agentMessage/delta':
      return { kind: 'delta' as const, ...validate(delta, params) }
    case 'item/started':
    case 'item/completed':
      return { kind: 'item' as const, complete: method === 'item/completed', ...validate(activity, params) }
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
    case 'item/permissions/requestApproval':
      return { kind: 'denied' as const, ...validate(approval, params) }
    case 'error': {
      const e = validate(failure, params)
      return { kind: 'error' as const, turnId: e.turnId, retrying: e.willRetry }
    }
    default:
      if (params.threadId === threadId && identifier.safeParse(params.turnId).success) {
        return { kind: 'unsupported' as const, turnId: params.turnId as string }
      }
      return undefined
  }
}
export type Signal = NonNullable<ReturnType<typeof decode>>

const controlledThread = threadResponse.extend({
  thread: threadResponse.shape.thread.extend({ historyMode: z.enum(['legacy', 'paginated']) }),
})

export class CodexAdapter {
  readonly port: SyntheticTransport | Controlled
  readonly provider: 'codex-rehearsal' | 'synthetic-codex'
  constructor(port: SyntheticTransport | Controlled) {
    this.provider = isControlled(port) ? 'codex-rehearsal' : 'synthetic-codex'
    if (!(port instanceof SyntheticTransport || isControlled(port)) || port.onEvent || port.onFailure) {
      throw Error('Synthetic transport required or unowned rehearsal session')
    }
    this.port = port
  }

  async initialize() {
    validate(z.object({ userAgent: z.string().min(1) }), await this.port.call('initialize', {
      clientInfo: { name: 'jarvis_offline', version: '0.0.1', title: 'JARVIS' }, capabilities: null,
    }))
    if (this.port.onEvent) this.port.send({ method: 'initialized' })
  }

  async thread(action: 'start' | 'resume' | 'read', threadId?: string) {
    const options = { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' }
    const params = action === 'read' ? { threadId, includeTurns: true }
      : action === 'start' ? { ...options, ephemeral: false } : { ...options, threadId, excludeTurns: false }
    const schema = isControlled(this.port) ? controlledThread : threadResponse
    const { thread } = validate(schema, await this.port.call('thread/' + action, params))
    if (threadId !== undefined && threadId !== thread.id) throw Error('Thread mismatch')
    if (action === 'start' && thread.turns.length) throw Error('Unexpected history')
    const turns = thread.turns.map(history)
    if (new Set(turns.map(t => t.providerId)).size !== turns.length) throw Error('Duplicate history')
    return { threadId: thread.id, turns }
  }

  async start(threadId: string, input: string) {
    const result = validate(z.object({ turn }), await this.port.call('turn/start', {
      threadId, input: [{ type: 'text', text: input, text_elements: [] }],
    }))
    if (result.turn.status !== 'inProgress') throw Error('Expected active turn')
    return result.turn.id
  }

  async interrupt(threadId: string, turnId: string) {
    validate(z.strictObject({}), await this.port.call('turn/interrupt', { threadId, turnId }))
  }
}
