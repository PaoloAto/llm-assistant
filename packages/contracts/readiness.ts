import { z } from './schema.ts'

// Owner preference only. Never a request parameter, grant or price guarantee.
export const accountPolicy = Object.freeze({
  normalUsage: 'accepted',
  automaticApiFallback: false,
  purchaseCredits: false,
  changeBilling: false,
} as const)

const reference = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/)
const decision = z.enum(['allowed', 'denied', 'unknown'])

// Internal opaque references. No credentials, plan allowlist or raw account details.
export const accountEvidence = z
  .strictObject({
    provider: z.enum(['codex', 'google', 'claude']),
    compatibility: z.enum(['verified', 'unsupported', 'unknown']),
    authentication: z.enum(['connected', 'required', 'unknown']),
    account: reference.nullable(),
    kind: z.enum(['personal', 'managed', 'unknown']),
    workspace: reference.nullable(),
    route: z.enum(['account-native', 'api', 'mismatch', 'unknown']),
    plan: reference.nullable(),
    model: reference.nullable(),
    configuration: reference.nullable(),
    capabilities: reference.nullable(),
    entitlement: decision,
    workspacePermission: decision,
    transfer: decision,
    usage: z.enum(['available', 'unavailable', 'unknown']),
    billing: z.enum(['reported', 'unknown']),
    normalUsage: z.enum(['accepted', 'declined', 'unknown']),
    tools: z.enum(['denied', 'enabled', 'unknown']),
    filesystem: z.enum(['denied', 'enabled', 'unknown']),
    isolation: z.enum(['verified', 'unverified']),
  })
  .readonly()

export type AccountEvidence = z.infer<typeof accountEvidence>
