// Isolate M0's synchronous executable verification from the HTTP event loop.
import { parentPort } from 'node:worker_threads'
import { observation, type Observation } from '@jarvis/contracts'
import { authentication, models, usage } from '../../scripts/m0/diagnostics.ts'
import { openDiagnostics } from '../../scripts/m0/native.ts'
import { unknown } from './index.ts'

async function inspect() {
  const result: Observation = unknown()
  const rpc = openDiagnostics()
  result.installed = 'detected'
  result.version = rpc.cli.split(' ')[1] ?? null
  const abort = () => rpc.abort()
  const timer = setTimeout(abort, 18000)
  parentPort?.once('message', abort)
  try {
    await rpc.initialize()
    const [account, catalog, meter] = await Promise.allSettled([
      authentication(rpc),
      models(rpc),
      usage(rpc),
    ])
    if (account.status === 'fulfilled') {
      const a = account.value
      result.auth = observation.shape.auth.parse(a.method)
      result.plan = a.planType
      result.route = observation.shape.route.parse(a.providerEvidence.classification)
    }
    if (catalog.status === 'fulfilled') result.models = catalog.value.visible.length
    if (meter.status === 'fulfilled') result.ordinaryUsage = meter.value.ordinaryUsageAllowed
    if (!rpc.failure)
      result.diagnostic = [account, catalog, meter].every((item) => item.status === 'fulfilled')
        ? 'available'
        : 'partial'
  } catch {
    result.diagnostic = 'unavailable'
  } finally {
    clearTimeout(timer)
    parentPort?.off('message', abort)
    await rpc.stop()
  }
  return observation.parse(result)
}
inspect()
  .then((result) => parentPort?.postMessage(result))
  .catch((error) => {
    const result = unknown()
    if (error?.code === 'PROCESS_START_FAILED') result.installed = 'not detected'
    if (error?.code === 'PROTOCOL_VALIDATION_FAILED') result.failure = 'validation'
    parentPort?.postMessage(result)
  })
  .finally(() => parentPort?.close())
