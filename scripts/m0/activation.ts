import { z } from 'zod'
import { privateComparison, usageAccount } from './compatibility.ts'
import { executionUsage } from './diagnostics.ts'
import { model } from './experiment-policy.ts'
import { isolationEvidence, observeProvider } from './experiment-preflight.ts'
import { requestedDisables } from './native.ts'
import { routePolicy } from './provider.ts'
import { validate, type Rpc } from './rpc.ts'

// Report only known categories. No raw identity, config, usage data or paths.
export function profileReport(raw: unknown) {
  const { config } = validate(z.object({ config: z.record(z.string(), z.unknown()) }), raw)
  const fields = z.record(z.string(), z.unknown()).safeParse(config.features).data
  const table = (value: unknown) => {
    const parsed = z.record(z.string(), z.unknown()).safeParse(value)
    return !parsed.success ? 'UNKNOWN' : Object.keys(parsed.data).length ? 'PRESENT' : 'EMPTY'
  }
  return {
    ...isolationEvidence(raw),
    // Feature readback can reflect a user opt-out that enforcement ignores.
    unifiedExecPrevention: 'UNVERIFIED',
    features: Object.fromEntries(requestedDisables.map(f => [f,
      fields?.[f] === false ? 'OFF' : fields?.[f] === true ? 'ON' : 'UNKNOWN'])),
    mcp: table(config.mcp_servers),
    allMcpExplicitlyDisabled: z.record(z.string(), z.object({ enabled: z.literal(false) }))
      .safeParse(config.mcp_servers).success,
    projectDocLimitZero: config.project_doc_max_bytes === 0,
    hooks: table(config.hooks), plugins: table(config.plugins),
    skills: table(config.skills), noExplicitInstructions: config.instructions === null
      && config.developer_instructions === null && config.model_instructions_file == null,
  }
}

// Compare across two independent processes. No private digest leaves
// this closure. A display-name match still cannot bind a workspace.
export function profileMonitor() {
  const tag = privateComparison()
  let first: { profile: string, identity: string } | undefined
  let drift = false
  async function inspect(client: Pick<Rpc, 'call'>, cwd: string, keys: string[]) {
    const { raw, config, standard, chatgpt, identity: account, requirements, selected: choice, rawUsage, settingsMatch, route } =
      await observeProvider(client, cwd, keys)
    const routing = account.workspaceRouting
    const owner = rawUsage === undefined ? undefined : usageAccount(rawUsage)
    const identity = tag(account)
    const controls = profileReport(raw)
    const policy = routePolicy(config, requirements)
    const profile = tag([identity, owner, policy, route, choice, controls, settingsMatch, standard, chatgpt])
    const sameIdentity = first && account.userId ? first.identity === identity : null
    const ownerConflict = !!(owner && routing && owner !== routing.chatgptAccountId)
    const pins = policy.config.config.forced_chatgpt_workspace_id
    const excluded = routing && pins && !pins.includes(routing.chatgptAccountId)
    drift ||= !!excluded || ownerConflict || (!!first && first.profile !== profile)
    const sameObservedProfile = !first || !account.userId ? null : !drift
    first ??= { profile, identity }
    return {
      sameObservedProfile, profile: controls, settingsMatch, standard, chatgpt, userReported: !!account.userId,
      workspaceLabelReported: account.account?.type === 'chatgpt' && !!account.account.workspaceName,
      workspaceBinding: 'UNVERIFIED',
      // Presence and consistency are observations only. The actual release,
      // executable and wire policy are checked by the enclosing native facade.
      readiness: {
        accountContinuity: sameIdentity,
        workspaceRouting: routing ? 'OBSERVED' : routing === null ? 'NULL' : 'ABSENT',
        usageAccount: ownerConflict ? 'CONFLICT' : !owner ? 'UNAVAILABLE' : !routing ? 'UNBOUND' : 'MATCH',
        routeContinuity: drift ? 'CONFLICT' : sameObservedProfile && routing && standard && chatgpt
          ? 'OBSERVED' : 'UNKNOWN',
        normalClientEquivalent: 'UNVERIFIED', subscription: 'UNKNOWN', modelEntitlement: 'UNKNOWN',
        ordinaryUsage: z.object({ ordinaryUsageAllowed: z.boolean() }).safeParse(rawUsage)
          .data?.ordinaryUsageAllowed ?? null,
        tierEntitlement: 'UNKNOWN', additionalSpendExcluded: 'UNVERIFIED', effectiveIsolation: 'UNVERIFIED',
        nativeRuntime: 'NOT_TESTED', nativeIssuer: 'UNAVAILABLE', grantIssued: false, ownerApproval: false,
        decision: drift || !standard || !chatgpt ? 'ENGINEERING_BLOCKED'
          : 'EXTERNAL_CAPABILITY_BLOCKED',
        execution: 'LIVE_NOT_AUTHORIZED',
      },
      requirementsReported: !!requirements, modelVisible: choice?.model === model,
      low: choice?.supportedReasoningEfforts.includes('low') ?? false,
      ordinaryCatalogTier: choice?.defaultServiceTier === null || choice?.defaultServiceTier === 'default',
      meterEvidence: executionUsage(rawUsage, model), authorized: false,
    }
  }
  return async (...args: Parameters<typeof inspect>) => {
    try { return await inspect(...args) }
    catch (error) {
      // A later successful read cannot bridge a gap in the evidence.
      drift = true
      throw error
    }
  }
}
