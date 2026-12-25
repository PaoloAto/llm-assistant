// A non-executing simulation. No process, transport, native record, owner
// authentication or persistent provisioning. Inputs describe synthetic facts.
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { approveOffline, binding, checkRedemption, fingerprint, inspectRoot, prepareOffline,
  redeem, revoke } from './authorization.ts'
import { profiles, usageAccount } from './compatibility.ts'
import { executionUsage } from './diagnostics.ts'
import { duration, model } from './experiment-policy.ts'
import { restrictedArgs } from './native.ts'

const digest = z.string().regex(/^[0-9a-f]{64}$/)
const yes = z.literal(true)
const no = z.literal(false)
const time = z.int().positive()
const storeSchema = z.strictObject({ root: z.string().min(1), identity: digest })
const proposal = z.strictObject({
  source: z.literal('synthetic-review'), id: z.uuid(), storeId: digest,
  owner: digest, experiment: z.literal('stage-b-restart-recall'), scope: binding,
  // Candidate bytes for comparison only. No change to the native evidence pin.
  binary: z.literal(profiles[1].binary), route: digest, constraints: digest,
  limitations: z.strictObject({ noHardSpendCap: yes, noHardTokenCap: yes, remoteStopUncertain: yes }),
})
const assessment = z.strictObject({
  proposal,
  billing: z.strictObject({
    source: z.literal('simulated-billing-review'), appliesTo: digest,
    checkedAt: time, expires: time, workspace: digest,
    model: z.literal(model), effort: z.literal('low'), tier: z.literal('default'),
    included: yes, modelEligible: yes, tierEligible: yes, payerConfirmed: yes, routeEquivalent: yes,
    sharedCredits: no, purchasedCredits: no, additionalUsage: no, recharge: no, overage: no,
    downstreamCharges: no, apiFallback: no, additionalSpendExcluded: yes,
    meter: z.string().min(1), applicability: z.literal('confirmed'),
  }),
  isolation: z.strictObject({
    source: z.literal('simulated-isolation-review'), appliesTo: digest, enforcement: digest,
    checkedAt: time, expires: time, toolsPrevented: yes, externalContextExcluded: yes,
    guestSeparate: yes, hostMounts: no, clipboard: no, unrestrictedEgress: no,
    credentialsSeparated: yes, teardownVerified: yes,
  }),
})
const stages = ['connect-1','submit-1','connect-2','submit-2'] as const
const sample = z.strictObject({
  source: z.literal('synthetic-snapshot'), stage: z.enum(stages), observedAt: time,
  assessment, usageWorkspace: digest, usage: z.record(z.string(), z.unknown()),
})
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('READINESS_DENIED')
}
function safe<T>(fn: () => T): T {
  try { return fn() } catch { throw Error('READINESS_DENIED') }
}

function validate(value: unknown, now: number) {
  const data = assessment.parse(value)
  requireValid(isDeepStrictEqual(data, value))
  const { proposal: p, billing: b, isolation: i } = data
  const { scope } = p
  requireValid(scope.purpose === 'offline-rehearsal' && scope.versionInfo === fingerprint(profiles[1].cli)
    && scope.arguments === fingerprint(restrictedArgs) && now >= scope.issued && now < scope.expires)
  for (const review of [b, i]) {
    requireValid(review.appliesTo === fingerprint(p) && review.checkedAt >= scope.issued
      && review.checkedAt <= now && now < review.expires && review.expires <= scope.expires)
  }
  requireValid(b.workspace === scope.workspace && i.enforcement === scope.permissions)
  return data
}

// This ceremony simulates a local choice. A real trusted UI, independent
// attestation sources and a protected issuer are deliberately absent.
export function prepareReadinessDrill(storage: unknown, initial: unknown) {
  const start = performance.now()
  let last = Date.now()
  const created = last
  const { ticket, scope, pinned, deadline } = safe(() => {
    const store = storeSchema.parse(storage)
    inspectRoot(store.root)
    const data = validate(initial, last)
    const { proposal: p, billing, isolation } = data
    requireValid(p.storeId === store.identity)
    // Commit the entire reviewed scope, including the two independent review
    // expiries and the route, to the existing offline-only durable record.
    const pinned = fingerprint(data)
    const deadline = Math.min(billing.expires, isolation.expires)
    const scope = { ...p.scope, configuration: pinned, expires: deadline }
    return { ticket: prepareOffline(store, p.id, scope), scope, pinned, deadline }
  })
  let choice: object | undefined
  let confirmed = 0
  let observed = 0
  let claim: ReturnType<typeof redeem> | undefined
  let next = 0
  let ended = false
  let busy = false
  function guard<T>(fn: (now: number) => T) {
    requireValid(!ended && !busy)
    busy = true
    try {
      const now = Date.now()
      requireValid(now >= last && now < deadline && performance.now() - start < Math.min(duration, deadline - created))
      last = now
      return fn(now)
    } catch {
      ended = true
      try { revoke(ticket) } catch { /* Never rebuild missing or corrupt records. */ }
      throw Error('READINESS_DENIED')
    } finally { busy = false }
  }
  return Object.freeze({
    authorized: false as const,
    // Opaque reference bound to this drill, deliberately useless after copying.
    simulateChoice(action: 'acknowledge-synthetic-risks' | 'deny') {
      return guard(now => {
        requireValid(!choice && !claim && action === 'acknowledge-synthetic-risks')
        confirmed = now
        choice = Object.freeze({})
        return choice
      })
    },
    compare(stage: typeof stages[number], value: unknown, confirmation?: unknown) {
      return guard(now => {
        requireValid(next < stages.length && stage === stages[next])
        const frame = sample.parse(value)
        requireValid(isDeepStrictEqual(frame, value) && frame.stage === stage &&
          frame.observedAt >= Math.max(confirmed, observed) && frame.observedAt <= now && now - frame.observedAt <= 5000)
        observed = frame.observedAt
        const data = validate(frame.assessment, now)
        // In this offline contract the workspace reference is the digest
        // of a synthetic identifier. A conflicting backend vetoes the claim.
        const accountId = usageAccount(frame.usage)
        requireValid(!accountId || fingerprint(accountId) === scope.workspace)
        requireValid(fingerprint(data) === pinned && frame.usageWorkspace === scope.workspace &&
          executionUsage(frame.usage, model, { model, required: [data.billing.meter], unrelated: [] }) === 'AVAILABLE')
        if (next === 0) {
          requireValid(choice && confirmation === choice && now - confirmed < 30_000)
          choice = undefined
          approveOffline(ticket, scope, {
            purpose: 'offline-rehearsal', normalRoute: true, workspace: true, entitlement: true,
            includedUsage: true, noExtraBilling: true, noCreditUseOrPurchase: true, isolation: true,
            noTokenCapUnderstood: true, exactExperiment: true,
          })
          claim = redeem(ticket, scope)
          claim.activate()
        } else requireValid(confirmation === undefined)
        requireValid(claim)
        const index = next < 2 ? 0 : 1
        checkRedemption(claim, ticket, 'offline-rehearsal', index)
        if (stage === 'submit-1' || stage === 'submit-2') claim.debit(index)
        if (++next === stages.length) {
          claim.retire()
          ended = true
        }
      })
    },
  })
}
