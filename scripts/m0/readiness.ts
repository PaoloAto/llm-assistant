import { z } from 'zod'
import { binding, checkRedemption, fingerprint } from './authorization.ts'
import { diagnosticArgs, restrictedArgs, supportedVersion } from './native.ts'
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

// v1 remains the historical diagnostic-only comparison. Stage B needs
// a separately expiring billing decision and the exact restricted argv.
const stageB = z.strictObject({
  version: z.literal(2), purpose: z.literal('native-owner-review'), id: z.uuid(),
  storeId: digest, scope: binding, isolation,
  billing: billing.extend({
    modelEligible: z.literal(true), ordinaryTierEligible: z.literal(true),
    subscriptionConfirmed: z.literal(true), workspaceConfirmed: z.literal(true),
    apiFallback: z.literal(false), paidUsage: z.literal(false), recharge: z.literal(false),
    overages: z.literal(false), expires: z.int().positive(),
  }),
  ownerDecision: digest, acceptedLimitations: digest, experiment: digest,
}).refine(({ scope, billing }) => scope.purpose === 'native'
  && scope.versionInfo === fingerprint(supportedVersion)
  && scope.arguments === fingerprint(restrictedArgs)
  && billing.expires > scope.issued && billing.expires <= scope.expires)

function checked(value: unknown, schema: typeof evidence | typeof stageB) {
  try {
    const result = schema.safeParse(value)
    if (result.success) return result.data
  } catch { /* Do not expose a private evidence error. */ }
  throw Error('INVALID_NATIVE_EVIDENCE')
}

const stages = ['connect-1','submit-1','connect-2','submit-2'] as const

// Compare fresh observations at all four boundaries. A failed comparison
// permanently ends this review. The clock cannot extend the review window.
export function reviewBinding(proposed: unknown) {
  return compareEvidence(proposed, evidence)
}

// Validation is deliberately separate from proof of provenance. A successful
// comparison, including one made from a perfect forgery, has no issue method.
export function reviewStageB(proposed: unknown) {
  return compareEvidence(proposed, stageB)
}

// A reviewed statement is only a proposal. Even a byte-for-byte match
// must be linked to the actual winner of a native redemption. The registry
// cannot prepare or approve native records during Stage A.
export function checkNativeClaim(proposed: unknown, claim: object, index: 0 | 1) {
  const initial = checked(proposed, stageB)
  if (initial.version !== 2) throw Error('INVALID_NATIVE_EVIDENCE')
  const review = reviewStageB(initial)
  checkRedemption(claim, {
    identity: initial.storeId, id: initial.id, scope: fingerprint(initial.scope),
  }, 'native', index, fingerprint(initial))
  return review
}

function compareEvidence(proposed: unknown, schema: typeof evidence | typeof stageB) {
  const initial = checked(proposed, schema)
  const expires = initial.version === 2 ? initial.billing.expires : initial.scope.expires
  const expected = fingerprint(initial)
  const start = performance.now()
  let last = Date.now()
  if (last < initial.scope.issued || last >= expires) throw Error('INVALID_NATIVE_EVIDENCE')
  const limit = Math.min(duration, expires - last)
  let next = 0
  return Object.freeze({
    authorized: false as const,
    compare(stage: typeof stages[number], observed: unknown) {
      const index = next
      next = stages.length
      if (index >= stages.length || stages[index] !== stage) throw Error('INVALID_NATIVE_EVIDENCE')
      const actual = fingerprint(checked(observed, schema))
      const now = Date.now()
      if (now < last || now >= expires || performance.now() - start >= limit || actual !== expected)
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
