import { activationReadiness } from './readiness.ts'
import { isDeepStrictEqual } from 'node:util'
import { RpcError, validate, type Rpc } from './rpc.ts'
import { liveReadiness } from './experiment-policy.ts'
import { nativeEnvironment } from './native.ts'
import { isolationEvidence } from './experiment-preflight.ts'
import { readAccount, usage } from './diagnostics.ts'
import { configuration, describe, requirementsSchema, selected } from './provider.ts'

export { endpoint } from './provider.ts'

export async function routing(rpc: Pick<Rpc, 'call'>, clean: string, repository: string, keys: string[]) {
  const read = (cwd: string) => rpc.call('config/read', { includeLayers: true, cwd })
  const raw = await read(clean)
  const baseline = validate(configuration, raw)
  const project = validate(configuration, await read(repository))
  const { requirements } = validate(requirementsSchema, await rpc.call('configRequirements/read'))
  const account = await readAccount(rpc)
  const temporary = describe(baseline, requirements, keys)
  const workspace = describe(project, requirements, keys)
  const same = isDeepStrictEqual(selected(baseline).comparison, selected(project).comparison)
  const blockers = ['LIVE_NOT_AUTHORIZED', 'BILLING_UNKNOWN', 'ENTITLEMENT_UNKNOWN', 'NORMAL_ROUTE_UNVERIFIED']
  if (!same) blockers.push('DIRECTORY_DIFFERENCE')
  if (account.method !== 'chatgpt') blockers.push('CHATGPT_REQUIRED')
  if (workspace.policy.restricted) blockers.push('POLICY_CONFLICT')
  if (workspace.provider.label !== 'openai') blockers.push('VERIFY_PROVIDER')
  const limits = account.method === 'chatgpt' ? await usage(rpc).catch(error => {
    if (error instanceof RpcError && error.code === 'PROVIDER_ERROR') return null
    throw error
  }) : null
  return {
    activation: activationReadiness(),
    account, temporary, repository: workspace,
    temporaryIsolation: isolationEvidence(raw),
    experiment: {
      ...liveReadiness(), environmentOverridesDetected: !nativeEnvironment(keys),
      workspaceIdentity: 'UNVERIFIED', applicableUsage: 'UNKNOWN_APPLICABILITY',
    },
    directoryComparison: {
      sameSelectedSettings: same, sameOriginCategories: isDeepStrictEqual(temporary.origins, workspace.origins),
    },
    billing: {
      accountUsesApiKey: account.method === 'apiKey', providerKeyUse: 'UNKNOWN',
      ordinaryUsageAllowed: limits?.ordinaryUsageAllowed ?? null,
      usageAvailability: limits?.usageAvailability ?? 'UNAVAILABLE',
      spendControlReached: limits?.single?.spendControlReached ?? null,
      creditsReported: limits?.single?.credits?.hasCredits ?? null,
      subscriptionEligibility: 'UNKNOWN', source: 'UNKNOWN', additionalExposure: 'UNKNOWN',
    },
    decision: { liveAuthorized: false, readiness: 'BLOCKED', blockers, userVerificationRequired: true },
  }
}
