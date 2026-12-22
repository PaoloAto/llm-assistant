import { z } from 'zod'
import { fingerprint } from './authorization.ts'
import { executionUsage } from './diagnostics.ts'
import { model } from './experiment-policy.ts'
import { isolationEvidence, observeProvider } from './experiment-preflight.ts'
import { requestedDisables } from './native.ts'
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
  let first: string | undefined
  return async (client: Pick<Rpc, 'call'>, cwd: string, keys: string[]) => {
    const { raw, standard, chatgpt, identity: account, requirements, selected: choice, rawUsage, settingsMatch } =
      await observeProvider(client, cwd, keys)
    const observed = fingerprint([account, requirements, choice, profileReport(raw), standard, chatgpt])
    const sameObservedProfile = first === undefined || !account.userId ? null : observed === first
    first ??= observed
    return {
      sameObservedProfile, profile: profileReport(raw), settingsMatch, standard, chatgpt, userReported: !!account.userId,
      workspaceLabelReported: !!account.account?.workspaceName, workspaceBinding: 'UNVERIFIED',
      requirementsReported: !!requirements, modelVisible: choice?.model === model,
      low: choice?.supportedReasoningEfforts.includes('low') ?? false,
      ordinaryCatalogTier: choice?.defaultServiceTier === null || choice?.defaultServiceTier === 'default',
      meterEvidence: executionUsage(rawUsage, model), authorized: false,
    }
  }
}
