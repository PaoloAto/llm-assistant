import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { Rpc, runTurn } from './rpc.ts'

const windows = process.platform === 'win32'
const dirs = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
function find(names: string[]) {
  return dirs.flatMap(dir => names.map(name => join(dir, name))).find(existsSync)
}
const codex = find(windows ? ['codex.exe',
  'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'
] : ['codex'])
const live = process.argv.includes('--live')
const key = z.string().min(1)
const account = z.object({ account: z.object({ type: key, planType: key.optional() }).nullable() })
const bucket = z.object({ usedPercent: z.number().min(0).max(100) }).nullable()
const limits = z.object({ rateLimits: z.object({ primary: bucket, secondary: bucket,
  spendControlReached: z.boolean().nullish(), rateLimitReachedType: key.nullish() }) })
const thread = z.object({ id: key })
const session = z.object({
  thread, cwd: key, modelProvider: z.literal('openai'), approvalPolicy: z.literal('on-request'),
  approvalsReviewer: z.literal('user'),
  sandbox: z.object({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
})
let stage = 'detect'
let active: Rpc | undefined
function check(ok: unknown): asserts ok { if (!ok) throw Error() }

async function auth(rpc: Rpc) {
  stage = 'account/read'
  const a = account.parse(await rpc.call(stage, { refreshToken: false })).account
  const type = z.enum(['apiKey','chatgpt','amazonBedrock','gcp']).safeParse(a?.type).data
  console.log('auth', a ? type ?? 'unknown' : 'signed out')
  if (type !== 'chatgpt') return false
  const plan = z.enum(['plus','pro','prolite','promax','go','free','team','business','edu','enterprise']).safeParse(a?.planType).data
  console.log('plan', plan ?? 'unverified')
  return !!plan && !['free','business','team','enterprise','edu'].includes(plan)
}

async function connect(cwd: string) {
  check(codex)
  stage = 'initialize'
  const rpc = active = new Rpc(codex, ['app-server', '--stdio'], cwd)
  const hello = await rpc.call(stage, { clientInfo: { name: 'jarvis_m0', title: 'JARVIS', version: '0.0.1' }, capabilities: null })
  z.object({ userAgent: key }).parse(hello)
  rpc.send({ method: 'initialized' })
  console.log('initialized')
  return rpc
}

async function inspect(rpc: Rpc, cwd: string) {
  const eligible = await auth(rpc)
  stage = 'model/list'
  const models = z.object({ data: z.array(z.object({ id: key, isDefault: z.boolean() })).nonempty() }).parse(await rpc.call(stage))
  console.log('visible models (first page)', models.data.length)
  if (!eligible) { check(!live); return }
  stage = 'account/rateLimits/read'
  const { rateLimits: r } = limits.parse(await rpc.call(stage))
  const windows = [r.primary, r.secondary].filter(w => w !== null)
  console.log('usage windows', windows.length)
  if (!live) return
  check(windows.length && windows.every(w => w.usedPercent < 100) && !r.spendControlReached && !r.rateLimitReachedType)
  stage = 'config/read'
  const config = z.object({ config: z.looseObject({ model_provider: z.literal('openai').nullable() }) })
    .parse(await rpc.call(stage, { cwd })).config
  check(!config.openai_base_url && !config.chatgpt_base_url && !config.profile)
  const options = { cwd, sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user', modelProvider: 'openai' }
  stage = 'thread/start'
  const first = session.parse(await rpc.call(stage, options))
  check(realpathSync(first.cwd) === cwd)
  const threadId = first.thread.id
  const marker = randomBytes(10).toString('hex')
  writeFileSync(join(cwd, 'sample.txt'), marker)
  async function attempt(label: string, prompt: string, interrupt = false) {
    check(await auth(rpc))
    stage = label
    const { reply, ...stats } = await runTurn(rpc, threadId, prompt, interrupt)
    console.log(label, stats)
    check(stats.status === (interrupt ? 'interrupted' : 'completed'))
    return { reply, ...stats }
  }
  const read = await attempt('read', 'Use one read-only shell command to read only sample.txt in the current directory. Reply with its exact contents. Do nothing else.')
  check(read.succeeded && read.reply.includes(marker))
  await rpc.stop()
  rpc = await connect(cwd)
  check(await auth(rpc))
  stage = 'thread/list'
  const list = z.object({ data: z.array(thread) }).parse(await rpc.call(stage, { cwd, includedThreadIds: [threadId], sourceKinds: ['appServer'] }))
  check(list.data.some(t => t.id === threadId))
  stage = 'thread/resume'
  const resumed = session.parse(await rpc.call(stage, { ...options, threadId }))
  check(resumed.thread.id === threadId && realpathSync(resumed.cwd) === cwd)
  const recall = await attempt('recall', 'Without using tools, repeat the exact file contents from your previous reply.')
  check(!recall.commands && recall.reply.includes(marker))
  const approval = await attempt('approval', 'Try once to create only denied.txt in this directory containing TEST using apply_patch. If blocked or denied, stop immediately. Do not use shell or other tools.')
  check(!existsSync(join(cwd, 'denied.txt')))
  if (!approval.denied) console.log('approval request unobserved')
  await attempt('interrupt', 'Without tools, count from one to one hundred in words.', true)
  stage = 'verify fixture'
  check(readFileSync(join(cwd, 'sample.txt'), 'utf8') === marker)
  check(git(cwd, ['status','--porcelain','--untracked-files=all']).trim() === '?? sample.txt')
}

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] })
}
async function main() {
  console.log('agy on PATH', !!find(windows ? ['agy.exe','agy.cmd','agy.ps1'] : ['agy']))
  check(codex)
  const version = execFileSync(codex, ['--version'], { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim()
  console.log(z.string().regex(/^codex-cli [\d.]+$/).parse(version))
  stage = 'temporary repository'
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-m0-')))
  try {
    git(cwd, ['init','-q'])
    await inspect(await connect(cwd), cwd)
  } finally {
    await active?.stop()
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => {
  active?.fail(Error('interrupted'))
  active?.child.kill()
})
main().catch(error => {
  const reason = error instanceof Error && /^(RPC error -?\d+|server disconnected|invalid server message|request timeout|turn timeout)$/.test(error.message)
    ? error.message : 'check failed'
  console.error(stage, reason)
  process.exitCode = 1
})
