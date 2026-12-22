import { z } from 'zod'
import { binding, fingerprint } from './authorization.ts'
import { diagnosticArgs, supportedVersion } from './native.ts'
import { duration } from './experiment-policy.ts'

// These are requirements for a future reviewer. They do not mint grants,
// accept a transport or confer any authority, even on an exact match.
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const billing = z.strictObject({
  version: z.literal(1), owner: digest, workspaceAuthority: digest,
  entitlement: z.literal('included'), applicableMeters: digest,
  usage: z.literal('AVAILABLE'), additionalCharges: z.literal('excluded'),
  credits: z.literal('excluded'), ordinaryRoute: z.literal('verified'),
  residualLimitsAcknowledged: z.literal(true),
})
const isolation = z.strictObject({
  version: z.literal(1), enforcement: digest, tools: z.literal('prevented'),
  sandbox: z.literal('read-only'), network: z.literal(false),
  reviewer: z.literal('user'), approvals: z.literal('on-request'),
  externalContext: z.literal('excluded'),
})
const evidence = z.strictObject({
  version: z.literal(1), purpose: z.literal('native-owner-review'), id: z.uuid(),
  storeId: digest, scope: binding, billing, isolation,
}).refine(({ scope }) => scope.purpose === 'native'
  && scope.versionInfo === fingerprint(supportedVersion)
  && scope.arguments === fingerprint(diagnosticArgs))

function checked(value: unknown) {
  try {
    const result = evidence.safeParse(value)
    if (result.success) return result.data
  } catch { /* Do not expose a private evidence error. */ }
  throw Error('INVALID_NATIVE_EVIDENCE')
}

const stages = ['connect-1','submit-1','connect-2','submit-2'] as const

// Compare fresh observations at all four boundaries. A failed comparison
// permanently ends this review. The clock cannot extend the review window.
export function reviewBinding(proposed: unknown) {
  const initial = checked(proposed)
  const expected = fingerprint(initial)
  const start = performance.now()
  let last = Date.now()
  if (last < initial.scope.issued || last >= initial.scope.expires) throw Error('INVALID_NATIVE_EVIDENCE')
  const limit = Math.min(duration, initial.scope.expires - last)
  let next = 0
  return Object.freeze({
    authorized: false as const,
    compare(stage: typeof stages[number], observed: unknown) {
      const index = next
      next = stages.length
      if (index >= stages.length || stages[index] !== stage) throw Error('INVALID_NATIVE_EVIDENCE')
      const actual = fingerprint(checked(observed))
      const now = Date.now()
      if (now < last || now >= initial.scope.expires || performance.now() - start >= limit || actual !== expected)
        throw Error('INVALID_NATIVE_EVIDENCE')
      last = now
      next = index + 1
    },
  })
}

export function activationReadiness() {
  return {
    engineering: 'REQUIRES INDEPENDENT REVIEW',
    nativeAuthorization: 'BLOCKED',
    workspaceBinding: 'UNVERIFIED',
    isolation: 'BLOCKED',
    meterCoverage: 'UNVERIFIED',
    billing: 'REQUIRES OWNER CONFIRMATION',
    requestOwnerAuthorization: 'BLOCKED',
    experiment: 'BLOCKED',
    authorized: false,
  } as const
}
