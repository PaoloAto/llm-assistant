// Isolate M0's synchronous executable verification from the HTTP event loop.
import { parentPort } from 'node:worker_threads'
import { observation, type Observation } from '@jarvis/contracts'
import { authentication, models, usage } from '../../scripts/m0/diagnostics.ts'
import { openDiagnostics } from '../../scripts/m0/native.ts'
import { RpcError } from '../../scripts/m0/rpc.ts'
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
    result.compatibility = 'diagnostics'
    const a = await authentication(rpc)
    result.auth = observation.shape.auth.parse(a.method)
    result.plan = a.planType
    result.route = observation.shape.route.parse(a.providerEvidence.classification)
    result.diagnostic = 'partial'
    if (a.method === 'chatgpt' && a.requiresOpenaiAuth && a.provider === 'openai') {
      const [catalog, meter] = await Promise.allSettled([models(rpc), usage(rpc)])
      if (catalog.status === 'fulfilled') result.models = catalog.value.visible.length
      if (meter.status === 'fulfilled') result.ordinaryUsage = meter.value.ordinaryUsageAllowed
      if (
        catalog.status === 'fulfilled' &&
        meter.status === 'fulfilled' &&
        meter.value.usageAvailability === 'AVAILABLE'
      )
        result.diagnostic = 'available'
      if (
        [catalog, meter].some(
          (item) =>
            item.status === 'rejected' &&
            item.reason instanceof RpcError &&
            item.reason.code === 'PROTOCOL_VALIDATION_FAILED',
        )
      )
        result.failure = 'validation'
    }
    if (rpc.failure) throw rpc.failure
  } catch (error) {
    result.diagnostic = 'unavailable'
    if (error instanceof RpcError && error.code === 'ROUTE_BLOCKED') result.failure = 'route'
    if (error instanceof RpcError && error.code === 'PROTOCOL_VALIDATION_FAILED')
      result.failure = 'validation'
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
    if (error?.code === 'UNSUPPORTED_INSTALLATION' || error?.code === 'ROUTE_BLOCKED') {
      result.installed = 'detected'
      result.failure = error.code === 'ROUTE_BLOCKED' ? 'route' : 'unsupported'
    }
    parentPort?.postMessage(result)
  })
  .finally(() => parentPort?.close())
