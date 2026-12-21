import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { Rpc, RpcError, validate } from './rpc.ts'
import { authentication, models, usage } from './diagnostics.ts'
import { routing } from './routing.ts'

const windows = process.platform === 'win32'
const dirs = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
function find(names: string[]) {
  return dirs.flatMap(dir => names.map(name => join(dir, name))).find(existsSync)
}
const codex = find(windows ? ['codex.exe',
  'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'
] : ['codex'])

let stage = 'detect'
let active: Rpc | undefined

async function main() {
  const command = process.argv[2] ?? 'doctor'
  if (process.argv.length > 3 || !['doctor','account','models','usage','routing'].includes(command)) {
    stage = 'unsupported diagnostic'
    throw Error()
  }
  if (!codex) throw new RpcError('PROCESS_START_FAILED')
  const version = execFileSync(codex, ['--version'], {
    encoding: 'utf8', stdio: ['ignore','pipe','ignore'], timeout: 10000, windowsHide: true,
  }).trim()
  console.log(validate(z.string().regex(/^codex-cli [\d.]+$/), version))
  stage = 'temporary directory'
  const cwd = mkdtempSync(join(tmpdir(), 'jarvis-m0-'))
  try {
    stage = 'initialize'
    const rpc = active = new Rpc(codex, ['app-server', '--stdio'], cwd)
    rpc.onDiagnostic = code => console.warn(code)
    const hello = await rpc.call(stage, {
      clientInfo: { name: 'jarvis_m0', title: 'JARVIS', version: '0.0.1' }, capabilities: null,
    })
    validate(z.object({ userAgent: z.string().min(1) }), hello)
    rpc.send({ method: 'initialized' })
    console.log('initialized')
    const client = {
      call(method: string, params?: object) {
        stage = method
        return rpc.call(method, params)
      },
    }
    if (command === 'doctor') {
      console.log('agy on PATH', !!find(windows ? ['agy.exe','agy.cmd','agy.ps1'] : ['agy']))
      // Confirm the server can respond after initialization.
      validate(z.object({ config: z.object({ model_provider: z.string().nullable() }) }),
        await client.call('config/read', { includeLayers: false }))
      console.log('configuration readable')
    } else if (command === 'routing') {
      console.log(JSON.stringify(await routing(client, cwd, process.cwd(), Object.keys(process.env)), null, 2))
    } else {
      const run = { account: authentication, models, usage }[command]
      if (!run) throw Error()
      console.log(JSON.stringify(await run(client), null, 2))
    }
    if (rpc.failure) throw rpc.failure
  } finally {
    try { await active?.stop() }
    finally { rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }) }
  }
}
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => {
  active?.fail(new RpcError('SERVER_DISCONNECTED'))
  active?.child.kill()
})
main().catch(error => {
  console.error(stage, error instanceof RpcError ? error.code : 'DIAGNOSTIC_FAILED',
    error instanceof RpcError ? error.providerCode ?? '' : '')
  process.exitCode = 1
})
