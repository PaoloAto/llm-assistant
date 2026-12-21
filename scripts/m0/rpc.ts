import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { z } from 'zod'

const key = z.string().min(1)
const id = z.union([key, z.number().int()])
const record = z.record(z.string(), z.unknown())
// Strip extension metadata. Inspect reserved fields before stripping anything.
const envelope = z.object({
  id: id.optional(), method: key.optional(), params: record.nullish(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number().int(), message: z.string() }).optional(),
  jsonrpc: z.literal('2.0').optional(),
  emittedAtMs: z.number().int().nonnegative().optional(),
})
const scope = z.object({ threadId: key, turnId: key, itemId: key })
export type Event = { method: string, params: Record<string, unknown> }

type Code = 'INVALID_JSON' | 'INVALID_ENVELOPE' | 'INVALID_RESPONSE' | 'INVALID_NOTIFICATION'
  | 'INVALID_SERVER_REQUEST' | 'UNSUPPORTED_REQUEST' | 'UNKNOWN_RESPONSE_ID'
  | 'REQUEST_TIMEOUT' | 'SERVER_DISCONNECTED' | 'PROCESS_START_FAILED' | 'PROCESS_EXITED'
  | 'PROTOCOL_VALIDATION_FAILED' | 'PROVIDER_ERROR' | 'HANDLER_FAILED' | 'WRITE_FAILED'
  | 'SHUTDOWN_TIMEOUT'

export class RpcError extends Error {
  readonly code: Code
  readonly providerCode?: number
  constructor(code: Code, providerCode?: number) {
    super(code)
    this.code = code
    this.providerCode = providerCode
  }
}

export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new RpcError('PROTOCOL_VALIDATION_FAILED')
  return parsed.data
}

export function filteredVariable(key: string) {
  return /^(OPENAI_|CODEX_API_KEY|CODEX_ACCESS_TOKEN|AZURE_OPENAI_)/i.test(key)
}

const diagnosticMethods = new Set([
  'initialize', 'initialized', 'config/read', 'configRequirements/read',
  'account/read', 'account/rateLimits/read', 'model/list',
])

export class Rpc {
  readonly #diagnostic: boolean
  readonly #restrict?: (message: unknown) => void
  readonly child: ChildProcessWithoutNullStreams
  readonly pending = new Map<number, PromiseWithResolvers<unknown>>()
  private next = 0
  private stopping?: Promise<void>
  failure?: Error
  onEvent: (event: Event) => void = () => {}
  onFailure: (err: Error) => void = () => {}
  onDiagnostic: (code: Code) => void = () => {}
  readonly closed: Promise<void>

  constructor(file: string, args: string[], cwd: string, restrict?: (message: unknown) => void) {
    this.#restrict = restrict
    this.#diagnostic = args.includes('app-server')
    // The restricted Node fixture needs a temp root, never ambient credentials,
    // loader hooks or a PATH. Native diagnostics retain their established filter.
    const { SystemRoot, TEMP, TMP, TMPDIR } = process.env
    const env: NodeJS.ProcessEnv = restrict && !this.#diagnostic
      ? { SystemRoot, TEMP, TMP, TMPDIR } : { ...process.env }
    for (const key of Object.keys(env)) {
      if (filteredVariable(key)) delete env[key]
    }
    try {
      this.child = spawn(file, args, { cwd, env, windowsHide: true })
    } catch { throw new RpcError('PROCESS_START_FAILED') }
    const child = this.child
    this.closed = new Promise(resolve => child.once('close', () => resolve()))
    const disconnect = () => this.fail(new RpcError('SERVER_DISCONNECTED'))
    child.once('error', () => this.fail(new RpcError(child.pid ? 'SERVER_DISCONNECTED' : 'PROCESS_START_FAILED')))
    child.once('exit', () => this.fail(new RpcError('PROCESS_EXITED')))
    child.stdin.on('error', () => this.fail(new RpcError('WRITE_FAILED')))
    child.stderr.on('error', disconnect).resume()
    child.stdout.on('error', disconnect)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('error', disconnect).on('close', () => {
      // stdout can close before the process exit event.
      setImmediate(() => child.exitCode === null ? disconnect() : this.fail(new RpcError('PROCESS_EXITED')))
    }).on('line', line => {
      if (this.failure) return
      let value: unknown
      try { value = JSON.parse(line) }
      catch { this.fail(new RpcError('INVALID_JSON')); return }
      try { this.receive(value) }
      catch (cause) {
        this.fail(cause instanceof RpcError ? cause : new RpcError('HANDLER_FAILED'))
      }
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
    const line = JSON.stringify(value)
    if (this.#diagnostic) {
      // Check the exact wire representation, including any custom serializer.
      const request = line && JSON.parse(line)
      if (!request || Array.isArray(request) || !diagnosticMethods.has(request.method)) {
        throw new RpcError('UNSUPPORTED_REQUEST')
      }
    }
    // Additional restrictions can only veto. They cannot relax the diagnostic allowlist.
    this.#restrict?.(JSON.parse(line))
    this.#write(line)
  }

  #write(line: string) {
    try {
      this.child.stdin.write(line + '\n', err => {
        if (err) this.fail(new RpcError('WRITE_FAILED'))
      })
    } catch {
      this.fail(new RpcError('WRITE_FAILED'))
      throw this.failure
    }
  }

  async call(method: string, params: object = {}, timeout = 30000) {
    if (this.failure) throw this.failure
    const id = ++this.next
    const waiter = Promise.withResolvers<unknown>()
    this.pending.set(id, waiter)
    const timer = setTimeout(() => {
      if (this.pending.delete(id)) waiter.reject(new RpcError('REQUEST_TIMEOUT'))
    }, timeout)
    try {
      try { this.send({ id, method, params }) }
      catch (error) { this.fail(error instanceof RpcError ? error : new RpcError('WRITE_FAILED')) }
      return await waiter.promise
    } finally {
      clearTimeout(timer)
      this.pending.delete(id)
    }
  }

  private receive(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RpcError('INVALID_ENVELOPE')
    const hasId = 'id' in value
    const hasMethod = 'method' in value
    const invalid = hasMethod ? (hasId ? 'INVALID_SERVER_REQUEST' : 'INVALID_NOTIFICATION')
      : hasId ? 'INVALID_RESPONSE' : 'INVALID_ENVELOPE'
    const parsed = envelope.safeParse(value)
    if (!parsed.success) throw new RpcError(invalid)
    const m = parsed.data
    if (m.method) {
      if ('result' in m || m.error) throw new RpcError(invalid)
      const params = m.params ?? {}
      if (m.id !== undefined) {
        const permissions = m.method === 'item/permissions/requestApproval'
        if (!permissions && !['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(m.method)) {
          this.#write(JSON.stringify({ id: m.id, error: { code: -32601, message: 'Unsupported request' } }))
          this.onDiagnostic('UNSUPPORTED_REQUEST')
          return
        }
        if (!scope.safeParse(params).success) throw new RpcError(invalid)
        const result = permissions ? { permissions: {}, scope: 'turn' } : { decision: 'decline' }
        this.#write(JSON.stringify({ id: m.id, result }))
      } else if (m.method.endsWith('/requestApproval')) throw new RpcError(invalid)
      this.onEvent({ method: m.method, params })
      return
    }
    if (!hasId || 'params' in m || ('result' in m) === !!m.error) throw new RpcError(invalid)
    const waiter = typeof m.id === 'number' && this.pending.get(m.id)
    if (!waiter || typeof m.id !== 'number') {
      this.onDiagnostic('UNKNOWN_RESPONSE_ID')
      return
    }
    this.pending.delete(m.id)
    if (m.error) waiter.reject(new RpcError('PROVIDER_ERROR', m.error.code))
    else waiter.resolve(m.result)
  }

  stop() {
    return this.stopping ??= this.shutdown()
  }

  private async shutdown() {
    this.fail(new RpcError('SERVER_DISCONNECTED'))
    this.child.stdin.end()
    const kill = setTimeout(() => this.child.kill('SIGKILL'), 2500)
    let deadline: NodeJS.Timeout | undefined
    try {
      await Promise.race([this.closed, new Promise<never>((_, reject) => {
        deadline = setTimeout(() => {
          this.child.stdout.destroy()
          this.child.stderr.destroy()
          this.child.stdin.destroy()
          this.child.unref()
          reject(new RpcError('SHUTDOWN_TIMEOUT'))
        }, 5000)
      })])
    } finally {
      clearTimeout(kill)
      clearTimeout(deadline)
    }
  }
}
