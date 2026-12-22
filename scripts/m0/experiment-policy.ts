import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { RpcError, validate } from './rpc.ts'

export const model = 'gpt-6.3-astra'
export const duration = 120_000
export const turnTimeout = 45_000
export const ready = 'JARVIS-READY'
const restrictions = ' Do not use tools, files, commands, skills, the network or external services.'
export function question(index: number, marker: string) {
  return (index === 0
    ? 'Remember this synthetic identifier for this conversation: ' + marker + '. Reply only with JARVIS-READY.'
    : 'What exact synthetic identifier did I ask you to remember earlier? Reply only with that identifier.') + restrictions
}

// There is no issuer of live grants in this build. No CLI argument, environment
// setting or combination of simulated answers can satisfy the native gate.
export function liveReadiness() {
  return { authorized: false, blockers: [
    'NATIVE_ACTIVATION_DISABLED', 'WORKSPACE_ID_UNVERIFIED', 'METER_SCOPE_UNKNOWN',
    'NO_VERIFIED_TOOL_ISOLATION', 'NORMAL_ROUTE_UNVERIFIED', 'WORKSPACE_UNCONFIRMED',
    'ENTITLEMENT_UNCONFIRMED', 'BILLING_UNCONFIRMED', 'NO_LIVE_AUTHORIZATION',
  ] }
}

const confirmation = z.literal(true)
const rehearsal = z.strictObject({
  mode: z.literal('offline-rehearsal'), id: z.uuid().toLowerCase(), storeId: z.string().regex(/^[a-f0-9]{64}$/), issued: z.int(), expires: z.int(),
  scenario: z.literal('restart-recall'), provider: z.literal('openai'), authentication: z.literal('chatgpt'),
  model: z.literal(model), effort: z.literal('low'), tier: z.literal('default'),
  workspace: z.literal('fixture-workspace'), directory: z.literal('fresh-temporary'),
  attempts: z.literal(2), durationMs: z.literal(duration),
  confirmations: z.strictObject({
    normalRoute: confirmation, workspace: confirmation, includedUsage: confirmation,
    entitlement: confirmation, noExtraBilling: confirmation, noCreditUseOrPurchase: confirmation,
    isolation: confirmation, noTokenCapUnderstood: confirmation, exactExperiment: confirmation,
  }),
})

const consumed = new Set<string>()
const deny = (): never => { throw new RpcError('UNSUPPORTED_REQUEST') }

// A single parent holds this lease across both children. A crash cannot result
// in an automatic retry. This Set is only a fast local veto.
// The session cannot open until durable registration in authorization.ts.
export function reserveRehearsal(raw: unknown) {
  const p = validate(rehearsal, raw)
  const now = Date.now()
  if (p.issued > now || p.expires <= now || p.expires - p.issued > 300_000 || consumed.has(p.id)) deny()
  consumed.add(p.id)
  const start = performance.now()
  let attempts = 0
  let retired = false
  return Object.freeze({
    policy: p,
    get attempts() { return attempts },
    check() {
      if (retired || Date.now() < now || Date.now() >= p.expires || performance.now() - start >= duration) deny()
    },
    debit(index: number) {
      this.check()
      if (index !== attempts || attempts >= 2) deny()
      attempts++
    },
    retire() { retired = true },
    remaining: Math.min(duration, p.expires - now),
  })
}
export type Lease = ReturnType<typeof reserveRehearsal>

// Match the final JSON object immediately before stdin.write. No caller can
// add a tool, override, second input, path or premium tier via serialization.
const envelope = z.strictObject({ id: z.int().positive(), method: z.string(), params: z.record(z.string(), z.unknown()) })
const page = z.strictObject({ cursor: z.string().min(1).optional(), limit: z.literal(5), includeHidden: z.literal(false) })
export function checkWire(message: unknown, cwd: string, marker: string, lease: Lease,
  index: number, preflight: boolean, original?: string, opened?: string) {
  lease.check()
  if (isDeepStrictEqual(message, { method: 'initialized' })) return
  const parsed = validate(envelope, message)
  // Record parsing can omit special keys. Reject any difference from the
  // serialized request before checking the permitted method and arguments.
  if (!isDeepStrictEqual(parsed, message)) deny()
  const { method, params } = parsed
  const exact = (expected: object) => { if (!isDeepStrictEqual(params, expected)) deny() }
  const permissions = { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
  switch (method) {
    case 'initialize': return exact({
      clientInfo: { name: 'jarvis_m0', version: '0.0.1', title: 'JARVIS' }, capabilities: null,
    })
    case 'config/read': return exact({ includeLayers: true, cwd })
    case 'configRequirements/read':
    case 'account/rateLimits/read': return exact({})
    case 'account/read': return exact({ refreshToken: false })
    case 'model/list': validate(page, params); return
    case 'thread/start':
    case 'thread/resume':
      if (!preflight || opened || index !== lease.attempts || index >= 2
        || (index === 0 ? method !== 'thread/start' || original : method !== 'thread/resume' || !original)) deny()
      return exact({ ...permissions, modelProvider: 'openai', model, cwd, serviceTier: null, sandbox: 'read-only',
        ...(index ? { threadId: original, excludeTurns: true } : { ephemeral: false }) })
    case 'thread/turns/list':
      if (!preflight || index !== 1 || !original || opened !== original || lease.attempts !== 1) deny()
      return exact({ threadId: original, limit: 2, sortDirection: 'desc', itemsView: 'full' })
    case 'turn/start':
      if (!preflight || !opened || (index && (opened !== original || JSON.stringify(message).includes(marker)))) deny()
      exact({ ...permissions, model, effort: 'low', serviceTierForTurn: 'default', cwd,
        sandboxPolicy: { type: 'readOnly', networkAccess: false }, threadId: opened,
        input: [{ type: 'text', text: question(index, marker), text_elements: [] }] })
      lease.debit(index) // Even a subsequent write failure or lost reply counts.
      return
    default: deny()
  }
}
