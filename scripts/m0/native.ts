import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readSync, realpathSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, normalize } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { Rpc, RpcError, filteredVariable, validate } from './rpc.ts'
import { checkAccount, checkResponse, checkRoute, identify, privateComparison, profiles,
  usageAccount, verifyVersion } from './compatibility.ts'

const windows = process.platform === 'win32'
function find(names: string[]) {
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
    .flatMap(dir => names.map(name => join(dir, name))).find(existsSync)
}
export function agyPresent() {
  return !!find(windows ? ['agy.exe','agy.cmd','agy.ps1'] : ['agy'])
}
export const diagnosticArgs = Object.freeze(['app-server','--stdio'])
// A second, fixed launch for inspecting the proposed experiment profile.
// No peer, config file, endpoint or additional arguments can be supplied.
export const requestedDisables = Object.freeze([
  'shell_tool','unified_exec','apps','hooks','plugins','image_generation','memories','multi_agent_v2',
  'computer_use','in_app_browser','view_image','external_agent_memory_import','skill_mcp_dependency_install',
  'sleep_tool',
])
export const restrictedArgs = Object.freeze([
  ...diagnosticArgs, '--strict-config',
  ...requestedDisables.flatMap(feature => ['--disable', feature]),
  ...['sandbox_mode="read-only"', 'approval_policy="on-request"', 'approvals_reviewer="user"',
    'web_search="disabled"', 'model_reasoning_effort="low"', 'service_tier="default"',
    'project_doc_max_bytes=0', 'mcp_servers={}', 'plugins={}']
    .flatMap(setting => ['-c', setting]),
])
// Historical evidence pin in readiness.ts. Diagnostic recognition never extends it.
export const supportedVersion = 'codex-cli 0.179.0'
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new RpcError('PROTOCOL_VALIDATION_FAILED')
}

// Diagnostic discovery trusts the installed CLI on the user's PATH as
// before. Recheck content, resolved path and file identity across version
// detection and spawn. This cannot make pathname-based spawn atomic.
function discover() {
  const path = find(windows ? ['codex.exe',
    'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'
  ] : ['codex'])
  if (!path) throw new RpcError('PROCESS_START_FAILED')
  const resolved = realpathSync(path)
  const file = openSync(resolved, 'r')
  try {
    const before = fstatSync(file, { bigint: true })
    requireMatch(before.isFile() && before.size > 0n && before.size < 1024n ** 3n)
    const digest = createHash('sha256')
    const buffer = Buffer.alloc(1024 * 1024)
    let count = 0
    while (count < Number(before.size)) {
      const length = readSync(file, buffer, 0, buffer.length, null)
      requireMatch(length > 0)
      digest.update(buffer.subarray(0, length))
      count += length
    }
    const after = lstatSync(resolved, { bigint: true })
    requireMatch(count === Number(before.size) && before.dev === after.dev && before.ino === after.ino
      && before.mtimeNs === after.mtimeNs && before.size === after.size && after.isFile())
    return { path: normalize(path), resolved, fileId: [after.dev,after.ino,after.birthtimeNs].join('/'),
      digest: digest.digest('hex') }
  } finally { closeSync(file) }
}

const executable = z.strictObject({
  path: z.string().min(1), resolved: z.string().min(1), digest: z.string().regex(/^[a-f0-9]{64}$/),
  fileId: z.string().min(1),
})
// A comparison only. Passing this check never issues an execution capability.
export function checkLaunch(expected: unknown, observed: unknown, cli: string, argv: readonly string[]) {
  compare(expected, observed, cli, argv, diagnosticArgs)
}

export function checkRestrictedLaunch(expected: unknown, observed: unknown, cli: string, argv: readonly string[]) {
  compare(expected, observed, cli, argv, restrictedArgs)
}

function compare(expected: unknown, observed: unknown, cli: string, argv: readonly string[], args: readonly string[]) {
  const pin = validate(executable, expected)
  requireMatch(isDeepStrictEqual(pin, validate(executable, observed))
    && profiles.some(p => cli === p.cli && pin.digest === p.binary) && isDeepStrictEqual(argv, args))
}

const hello = { clientInfo: { name: 'jarvis_m0', title: 'JARVIS', version: '0.0.1' }, capabilities: null }
const page = z.strictObject({ limit: z.literal(5), cursor: z.string().min(1).optional(), includeHidden: z.literal(false) })
const request = z.strictObject({ id: z.int().positive(), method: z.string(), params: z.record(z.string(), z.unknown()) })
function protectedRead(method: string) {
  return method === 'model/list' || method === 'account/rateLimits/read'
}
export function diagnosticWire(value: unknown, cwd: string, repository: string, managed = false) {
  if (isDeepStrictEqual(value, { method: 'initialized' })) return
  const parsed = validate(request, value)
  requireMatch(isDeepStrictEqual(parsed, value))
  const { method, params } = parsed
  const exact = (p: object) => isDeepStrictEqual(params, p)
  if (protectedRead(method) && !managed)
    throw new RpcError('CHATGPT_REQUIRED')
  switch (method) {
    case 'initialize': return requireMatch(exact(hello))
    case 'account/read': return requireMatch(exact({ refreshToken: false }))
    case 'account/rateLimits/read':
    case 'configRequirements/read': return requireMatch(exact({}))
    case 'model/list': return requireMatch(page.safeParse(params).success)
    case 'config/read': return requireMatch(exact({ includeLayers: false }) || exact({ includeLayers: true })
      || [cwd,repository].some(dir => exact({ includeLayers: true, cwd: dir })))
    default: throw new RpcError('UNSUPPORTED_REQUEST')
  }
}

export function nativeEnvironment(keys: string[]) {
  return !keys.some(k => filteredVariable(k) ||
    /^(CODEX_HOME|CODEX_CONFIG|CHATGPT_BASE_URL|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NODE_OPTIONS|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/i.test(k))
}

// Only this module can mint the exact argument object for a non-Node child.
// Taking it is synchronous, single-use and does not enable any new method.
const launches = new WeakSet<string[]>()
export function takeDiagnosticLaunch(argv: string[]) {
  return launches.delete(argv)
}

// No injected executable, session, transport or grant. Expose only the
// read-only facade. It is neither a controlled nor a synthetic conversation.
export function openDiagnostics() {
  requireMatch(arguments.length === 0)
  return inspectLaunch(diagnosticArgs)
}

export function openRestrictedInspection() {
  requireMatch(arguments.length === 0 && nativeEnvironment(Object.keys(process.env)))
  return inspectLaunch(restrictedArgs)
}

// Both inspection profiles remain subject to the diagnostic wire allowlist.
// A restricted process is not an execution capability.
function inspectLaunch(profile: typeof diagnosticArgs) {
  const pin = discover()
  const release = identify(pin.digest, process.platform, process.arch)
  if (!nativeEnvironment(Object.keys(process.env))) throw new RpcError('ROUTE_BLOCKED')
  const cli = verifyVersion(release, execFileSync(pin.resolved, ['--version'], {
    encoding: 'utf8', stdio: ['ignore','pipe','ignore'], timeout: 10000, windowsHide: true,
  }))
  function verifyLaunch() {
    if (profile === diagnosticArgs) checkLaunch(pin, discover(), cli, profile)
    else checkRestrictedLaunch(pin, discover(), cli, profile)
  }
  verifyLaunch()
  const repository = process.cwd()
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'jarvis-m0-'))
  let rpc: Rpc
  let closing: Promise<void> | undefined
  let started = false
  let route: ReturnType<typeof checkRoute> | undefined
  const tag = privateComparison()
  let identity: { digest: string, reported: boolean, managed: boolean, workspace?: string } | undefined
  let meterOwner: string | undefined
  let refreshing: string | undefined
  let epoch = 0

  function authorized() {
    return !!route && !!identity?.managed && !refreshing && !closing && !rpc.failure
  }
  function connected() {
    if (rpc.failure) throw rpc.failure
    if (closing) throw new RpcError('SERVER_DISCONNECTED')
  }
  function invalidate(error: unknown): never {
    const failure = error instanceof RpcError ? error : new RpcError('PROTOCOL_VALIDATION_FAILED')
    if (!closing) rpc.fail(failure)
    throw failure
  }
  try {
    const argv = [...profile]
    launches.add(argv)
    rpc = new Rpc(pin.resolved, argv, cwd, value => {
      // Recheck after serialization, including reentrant toJSON calls.
      connected()
      diagnosticWire(value, cwd, repository, authorized())
    })
  } catch (e) {
    rmdirSync(cwd)
    throw e
  }
  // Both pinned servers can finish same-owner routing during the very first
  // account read. This signal requires fresh evidence and grants nothing.
  let startupPlan: string | undefined
  rpc.onEvent = ({ method, params }) => {
    if (method === 'account/updated' && !identity && !startupPlan &&
      params.reason === 'workspaceRoutingReady' && params.authMode === 'chatgpt' &&
      typeof params.planType === 'string' && params.planType.length > 0) {
      startupPlan = params.planType
      return
    }
    if (['account/updated','account/login/completed','account/gatewayOAuth/changed'].includes(method))
      rpc.fail(new RpcError('CHATGPT_REQUIRED'))
  }

  function revalidate(method: string, result: unknown) {
    requireMatch(route)
    const next = method === 'config/read' ? checkRoute(result, route.policy) : checkRoute(route.config, result)
    if (!isDeepStrictEqual(next, route)) throw new RpcError('ROUTE_BLOCKED')
    route = next
  }

  // Only one evidence transition can be in progress. A conflicting second
  // refresh poisons the connection before it can put another request on stdin.
  async function refresh(method: string, params?: object) {
    if (refreshing) invalidate(new RpcError('PROTOCOL_VALIDATION_FAILED'))
    refreshing = method
    epoch++
    try {
      let result = await rpc.call(method, params)
      connected()
      if (method === 'account/read') {
        const value = checkAccount(result)
        if (startupPlan && !identity) {
          if (!value.requiresOpenaiAuth || value.account?.type !== 'chatgpt' ||
            value.account.planType !== startupPlan) throw new RpcError('CHATGPT_REQUIRED')
          // Keep the original barrier closed throughout the single startup
          // reconciliation. Never repeat it or retry a failure.
          revalidate('config/read', await rpc.call('config/read', { includeLayers: true }))
          revalidate('configRequirements/read', await rpc.call('configRequirements/read'))
          result = await rpc.call('account/read', { refreshToken: false })
          connected()
          if (!isDeepStrictEqual(checkAccount(result), value)) throw new RpcError('CHATGPT_REQUIRED')
          startupPlan = undefined
        }
        const digest = tag(value)
        if (identity && digest !== identity.digest) throw new RpcError('CHATGPT_REQUIRED')
        const selected = value.workspaceRouting?.chatgptAccountId
        const pin = route?.config.config.forced_chatgpt_workspace_id
        if (selected && pin && !(Array.isArray(pin) ? pin : [pin]).includes(selected))
          throw new RpcError('ROUTE_BLOCKED')
        const reported = !!value.userId?.trim()
        identity = { digest, reported, workspace: selected && tag(selected),
          managed: reported && value.requiresOpenaiAuth && value.account?.type === 'chatgpt' }
      } else {
        revalidate(method, result)
      }
      return result
    } catch (error) {
      invalidate(error)
    } finally {
      refreshing = undefined
    }
  }

  return Object.freeze({
    cwd, cli,
    verifyLaunch,
    async initialize() {
      requireMatch(!started && !closing)
      started = true
      try {
        verifyLaunch()
        checkResponse('initialize', await rpc.call('initialize', hello))
        rpc.send({ method: 'initialized' })
        const config = await rpc.call('config/read', { includeLayers: true })
        const policy = await rpc.call('configRequirements/read')
        connected()
        route = checkRoute(config, policy)
      } catch (error) {
        invalidate(error)
      }
    },
    async call(method: string, params?: object) {
      connected()
      requireMatch(route && typeof method === 'string'
        && method !== 'initialize' && method !== 'initialized')
      if (method === 'config/read' || method === 'configRequirements/read' || method === 'account/read')
        return refresh(method, params)
      const sent = epoch
      if (protectedRead(method) && !authorized()) throw new RpcError('CHATGPT_REQUIRED')
      const result = await rpc.call(method, params)
      connected()
      if (sent !== epoch || !authorized()) throw new RpcError('CHATGPT_REQUIRED')
      try {
        if (method === 'account/rateLimits/read') {
          const owner = usageAccount(result)
          const current = owner ? tag(owner) : undefined
          if ((meterOwner && meterOwner !== current) ||
            (current && identity?.workspace && current !== identity.workspace))
            throw new RpcError('CHATGPT_REQUIRED')
          meterOwner = current
        } else checkResponse(method, result)
      } catch (error) { invalidate(error) }
      return result
    },
    get failure() { return rpc.failure },
    get identityAvailable() { return !!identity?.reported && !rpc.failure && !closing },
    get authorizationEpoch() { return authorized() ? epoch : undefined },
    abort() { rpc.fail(new RpcError('SERVER_DISCONNECTED')); rpc.child.kill() },
    stop() {
      return closing ??= rpc.stop().finally(() => { identity = undefined; route = undefined; rmdirSync(cwd) })
    },
  })
}
