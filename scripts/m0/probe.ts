import { z } from 'zod'
import { RpcError, validate } from './rpc.ts'
import { agyPresent, openDiagnostics } from './native.ts'
import { authentication, models, readAccount, usage } from './diagnostics.ts'
import { inspectCandidate } from './native-conversation.ts'
import { routing } from './routing.ts'

let stage = 'detect'
let active: ReturnType<typeof openDiagnostics> | undefined

async function main() {
  const command = process.argv[2] ?? 'doctor'
  if (process.argv.length > 3 || !['doctor','account','models','usage','routing','activation'].includes(command)) {
    stage = 'unsupported diagnostic'
    throw Error()
  }
  if (command === 'activation') {
    stage = 'read-only restricted inspection'
    console.log(JSON.stringify(await inspectCandidate(), null, 2))
    return
  }
  const rpc = active = openDiagnostics()
  const { cwd } = rpc
  try {
    console.log(rpc.cli)
    stage = 'initialize'
    await rpc.initialize()
    console.log('initialized')
    const client = {
      call(method: string, params?: object) {
        stage = method
        return rpc.call(method, params)
      },
    }
    if (command === 'doctor') {
      console.log('agy on PATH', agyPresent())
      // Confirm the server can respond after initialization.
      validate(z.object({ config: z.object({ model_provider: z.string().nullable() }) }),
        await client.call('config/read', { includeLayers: false }))
      console.log('configuration readable')
    } else if (command === 'routing') {
      const report = await routing(client, cwd, process.cwd(), Object.keys(process.env))
      console.log(JSON.stringify({ ...report, accountIdentityAvailable: rpc.identityAvailable }, null, 2))
    } else {
      const run = { account: authentication, models, usage }[command]
      if (!run) throw Error()
      if (command !== 'account') await readAccount(client)
      console.log(JSON.stringify(await run(client), null, 2))
    }
    if (rpc.failure) throw rpc.failure
  } finally {
    await rpc.stop()
  }
}
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => {
  active?.abort()
})
main().catch(error => {
  console.error(stage, error instanceof RpcError ? error.code : 'DIAGNOSTIC_FAILED',
    error instanceof RpcError ? error.providerCode ?? '' : '')
  process.exitCode = 1
})
