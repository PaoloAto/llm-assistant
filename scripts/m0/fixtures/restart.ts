// Offline child only. The peer owns the history, never the client.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { model, ready } from '../experiment-policy.ts'
import { responses } from './responses.ts'

const mode = process.argv[2]!
const threadId = 'fixture-thread'
const cwd = realpathSync(process.cwd())
if (basename(cwd) !== 'empty' || !/^jarvis-m0-rehearsal-[A-Za-z0-9]{6}$/.test(basename(dirname(cwd)))
  || dirname(dirname(cwd)) !== realpathSync(tmpdir())) process.exit(6)
const send = (value: object) => console.log(JSON.stringify(value))
const history = '../fixture-history.json'
const data = responses()
if (mode === 'routing-drift') Object.assign(data['account/read'], { workspaceRouting: {
  chatgptAccountId: existsSync(history) ? 'other' : 'sample',
  backendOrigin: 'https://chatgpt.com', accountRoutingOverride: 'NO_CONSTRAINT',
} })
let submitted = false
let second = false
let marker = ''
let initialized = false
let pending = false
let checks = 0
const lines = createInterface({ input: process.stdin })
lines.on('close', () => {
  if (pending || mode === 'late-exit') process.exitCode = 7
  const params = { threadId, turnId: 'one', itemId: 'late' }
  switch (mode) {
    case 'late-command':
    case 'late-file':
      send({ method: 'item/started', params: { ...params, item: {
        id: 'late', type: mode === 'late-command' ? 'commandExecution' : 'fileChange',
      } } })
      break
    case 'late-approval': send({ id: 99, method: 'item/permissions/requestApproval', params }); break
    case 'late-unknown': send({ id: 99, method: 'unsupported', params }); break
    case 'late-terminal': send({ method: 'turn/completed', params }); break
    case 'late-idle': send({ method: 'thread/status/changed', params: { threadId, status: { type: 'idle' } } }); break
    case 'late-invalid': console.log('{'); break
  }
})
lines.on('line', line => {
  const { id, method, params, result, error } = JSON.parse(line)
  const reply = (result: unknown) => send({ id, result })
  const notify = (method: string, data: object) => {
    const timing = method === 'item/started' ? { startedAtMs: 1000 }
      : method === 'item/completed' ? { completedAtMs: 2000 } : {}
    send({ method, params: { threadId, ...timing, ...data } })
  }
  if (id === 'challenge') {
    if (mode === 'approval' ? result?.decision === 'decline'
      : mode === 'permission' ? JSON.stringify(result) === '{"permissions":{},"scope":"turn"}'
      : error?.code === -32601) pending = false
    return
  }
  if (method === 'initialize') return reply({ userAgent: 'offline', codexHome: cwd,
    platformFamily: 'fixture', platformOs: 'fixture' })
  if (method === 'initialized') { initialized = true; return }
  if (!initialized) process.exit(1)
  if (mode === 'drift' && method === 'config/read' && !submitted && existsSync(history)) {
    data['config/read'].config.features.shell_tool = true
  }
  if (method === 'config/read') {
    checks++
    if (checks === 2 && mode === 'permission-drift') data['config/read'].config.approval_policy = 'never'
    if (checks === 2 && mode === 'scope-drift') Object.assign(data['config/read'].config, { extra: 'changed' })
    if (checks === 2 && mode === 'account-drift') data['account/read'].userId = 'other'
    if (checks === 2 && mode === 'workspace-drift') data['account/read'].account.workspaceName = 'other'
    if (checks === 2 && mode === 'model-drift') data['model/list'].data = []
    if (checks === 2 && mode === 'effort-drift') data['config/read'].config.model_reasoning_effort = 'high'
    if ((mode === 'billing-restart' && !submitted && existsSync(history)) ||
      (mode === 'billing-post' && submitted) ||
      (checks === 2 && mode === 'billing-submit' && second)) {
      data['account/rateLimits/read'].rateLimits.credits.hasCredits = true
    }
  }
  if (Object.hasOwn(data, method)) return reply(data[method as keyof typeof data])
  if (method === 'thread/turns/list') {
    if (!second || params.threadId !== threadId || params.itemsView !== 'full') process.exit(5)
    const turns = JSON.parse(readFileSync(history, 'utf8'))
    if (mode === 'history') turns[0].items[0].content[0].text = 'changed'
    return reply({ data: turns, nextCursor: mode === 'cursor' ? 'more' : null, backwardsCursor: 'anchor' })
  }
  if (method === 'thread/start' || method === 'thread/resume') {
    second = method === 'thread/resume'
    const turns = second ? JSON.parse(readFileSync(history, 'utf8')) : []
    if (second) {
      if (params.threadId !== threadId || params.excludeTurns !== true) process.exit(2)
      marker = turns[0].items[0].content[0].text.match(/JARVIS-M0-TEST-[a-f0-9]+/)[0]
    }
    const pin = { cwd, model, modelProvider: 'openai', reasoningEffort: 'low' }
    const thread = { ...pin, sessionId: second && mode === 'session-drift' ? 'other' : 'session',
      projectId: null, id: second && mode === 'replacement' ? 'other' : threadId, gitInfo: null,
      cliVersion: mode === 'release-180' ? '0.180.0' : '0.179.0', createdAt: 1, updatedAt: 2,
      preview: '', source: 'appServer', forkedFromId: null, parentThreadId: null, ephemeral: false,
      status: { type: 'idle' }, historyMode: mode === 'legacy' ? 'legacy' : 'paginated', turns: [] }
    if (!second) notify('thread/started', { thread })
    return reply({ ...pin, instructionSources: mode === 'context' ? ['fixture'] : [], disabledPluginIds: [], serviceTier: mode === 'premium' ? 'priority' : null,
      approvalPolicy: 'on-request', approvalsReviewer: 'user',
      sandbox: { type: 'readOnly', networkAccess: mode === 'network' },
      turnsBackwardsCursor: 'anchor', itemsBackwardsCursor: null,
      thread })
  }
  if (method !== 'turn/start' || params.threadId !== threadId || (second && line.includes(marker))) process.exit(4)
  submitted = true
  if (mode === 'malformed') { console.log('{'); return }
  if (mode === 'lost') process.exit(0)
  if (mode === 'error') return send({ id, error: { code: -1, message: 'PRIVATE_FIXTURE_TOKEN' } })
  const turnId = second && mode !== 'reused' ? 'two' : 'one'
  const itemId = 'answer-' + turnId
  const turn = { id: turnId, status: 'inProgress', itemsView: 'full', items: [], error: null }
  notify('turn/started', { turn })
  reply({ turn })
  const scope = { turnId, itemId }
  if (['approval','permission','unknown'].includes(mode)) {
    pending = true
    return send({ id: 'challenge', params: { threadId, ...scope }, method: mode === 'unknown' ? 'unknown'
      : mode === 'approval' ? 'item/commandExecution/requestApproval' : 'item/permissions/requestApproval' })
  }
  if (mode === 'retry') return notify('error', { turnId, willRetry: true, error: { message: 'PRIVATE' } })
  if (mode === 'tool') return notify('item/started', { turnId, item: { type: 'commandExecution', id: itemId } })
  if (mode === 'file') return notify('item/started', { turnId, item: { type: 'fileChange', id: itemId } })
  if (mode === 'classified-tool') return notify('item/completed', { turnId, item: {
    type: 'functionCallOutput', id: itemId, name: 'sample', output: [], kind: 'delegation', isSteer: false,
  } })
  const text = second ? mode === 'wrong' ? 'incorrect' : marker : ready
  const item = { type: 'agentMessage', id: itemId, text, phase: 'final_answer' }
  if (mode === 'release-180') Object.assign(item, { fileEnvironment: {
    environmentId: 'PRIVATE', cwd: null, workspaceRoots: ['/synthetic'],
  } })
  notify('item/started', { turnId, item: { ...item, text: '' } })
  if (mode !== 'no-stream') {
    notify('item/agentMessage/delta', { ...scope, delta: text.slice(0, 3),
      ...(mode === 'misdirected-delta' ? { turnId: 'other' } : {}) })
    notify('item/agentMessage/delta', { ...scope, delta: text.slice(3) })
  }
  if (mode !== 'no-completion') notify('item/completed', { turnId, item })
  const user = { type: 'userMessage', id: 'input', content: params.input }
  const completed = { ...turn, status: 'completed', items: [user, item] }
  if (!second) writeFileSync(history, JSON.stringify([completed]), { flag: 'wx' })
  notify('turn/completed', { turn: completed })
  if (mode === 'duplicate-terminal') notify('turn/completed', { turn: completed })
})
