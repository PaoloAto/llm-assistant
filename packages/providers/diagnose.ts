// Isolate M0's synchronous executable verification from the HTTP event loop.
import { parentPort } from 'node:worker_threads'
import { observation, type Observation } from '@jarvis/contracts'
import { authentication, models, usage } from '../../scripts/m0/diagnostics.ts'
import { openDiagnostics } from '../../scripts/m0/native.ts'
import { RpcError } from '../../scripts/m0/rpc.ts'
import { unknown } from './index.ts'

type Diagnostics = Pick<
  ReturnType<typeof openDiagnostics>,
  'cli' | 'initialize' | 'call' | 'failure' | 'authorizationEpoch' | 'stop' | 'abort'
>

// This projection cannot create a transport. The worker owns a single private
// facade, and publishes once, only after its shutdown has been checked.
export async function inspect(rpc: Diagnostics) {
  const result: Observation = unknown()
  result.installed = 'detected'
  result.version = rpc.cli.split(' ')[1] ?? null
  const abort = () => rpc.abort()
  const timer = setTimeout(abort, 18000)
  parentPort?.once('message', abort)
  try {
    await rpc.initialize()
    result.compatibility = 'diagnostics'
    const a = await authentication(rpc)
    if (rpc.failure) throw rpc.failure
    if (
      a.workspacePolicy.restrictionDetected !== false ||
      a.provider !== 'openai' ||
      a.providerEvidence.classification !== 'STANDARD_OPENAI'
    )
      throw new RpcError('ROUTE_BLOCKED')
    result.auth = observation.shape.auth.parse(a.method)
    result.plan = a.planType
    result.route = observation.shape.route.parse(a.providerEvidence.classification)
    result.diagnostic = 'partial'
    const epoch = rpc.authorizationEpoch
    if (
      a.status === 'ACCOUNT_PRESENT' &&
      a.method === 'chatgpt' &&
      a.requiresOpenaiAuth &&
      epoch !== undefined
    ) {
      const [catalog, meter] = await Promise.allSettled([models(rpc), usage(rpc)])
      if (rpc.failure) throw rpc.failure
      if (rpc.authorizationEpoch !== epoch) throw new RpcError('CHATGPT_REQUIRED')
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
  } catch (error) {
    Object.assign(result, unknown(), { installed: result.installed, version: result.version })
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
if (parentPort)
  Promise.resolve()
    .then(() => inspect(openDiagnostics()))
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
