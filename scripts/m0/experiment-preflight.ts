import { z } from 'zod'
import { models, usage } from './diagnostics.ts'
import { configuration, describe, requirementsSchema } from './provider.ts'
import { validate, type Rpc } from './rpc.ts'
import { model } from './experiment-policy.ts'

export function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw Error('Experiment evidence missing or inconsistent')
}

const account = z.object({
  requiresOpenaiAuth: z.literal(true), userId: z.string().min(1),
  account: z.object({ type: z.literal('chatgpt'), planType: z.string().min(1), workspaceName: z.string().min(1) }),
})
// The catalog may have no special tier while the active config explicitly
// specifies standard speed. The turn itself must always request default.
const ordinary = z.literal('default').nullable()
const settings = z.object({ config: z.object({
  service_tier: ordinary, model_reasoning_effort: z.literal('low'), model: z.literal(model),
  sandbox_mode: z.literal('read-only'), approval_policy: z.literal('on-request'),
  approvals_reviewer: z.literal('user'), web_search: z.literal('disabled'),
  features: z.object({
    shell_tool: z.literal(false), unified_exec: z.literal(false), apps: z.literal(false),
    hooks: z.literal(false), plugins: z.literal(false), image_generation: z.literal(false),
    memories: z.literal(false), multi_agent_v2: z.literal(false),
  }),
  mcp_servers: z.strictObject({}), instructions: z.null(), developer_instructions: z.null(),
}) })

// These are necessary conditions only. This protocol does not attest absence
// of all built-in tools, personal context, internal retries or credit fallback.
export async function preflight(client: Pick<Rpc, 'call'>, cwd: string, keys: string[], expected: {
  userId: string, workspace: string, plan: string, endpoint: string,
}) {
  const raw = await client.call('config/read', { cwd, includeLayers: true })
  validate(settings, raw)
  const config = validate(configuration, raw)
  const { requirements } = validate(requirementsSchema, await client.call('configRequirements/read'))
  const route = describe(config, requirements, keys)
  requireEvidence(!requirements && !route.policy.restricted && !route.policy.workspacePinned
    && route.environment.filterEffect === 'NO_MATCHES' && !route.environment.codexHomePresent
    && route.provider.label === 'openai' && route.provider.classification === 'STANDARD_OPENAI'
    && route.endpoints.chatgpt === 'OFFICIAL_CHATGPT' && config.config.chatgpt_base_url === expected.endpoint
    && route.origins.modelProvider === 'USER_CONFIGURATION')
  const identity = validate(account, await client.call('account/read', { refreshToken: false }))
  requireEvidence(identity.userId === expected.userId && identity.account.workspaceName === expected.workspace
    && identity.account.planType === expected.plan)
  const choices = (await models(client)).visible.filter(m => m.id === model)
  const selected = choices[0]
  requireEvidence(choices.length === 1 && selected?.model === model && selected.hidden === false
    && selected.supportedReasoningEfforts.includes('low') && selected.inputModalities.includes('text')
    && ordinary.safeParse(selected.defaultServiceTier).success && selected.serviceTiers !== undefined)
  const limits = await usage(client)
  requireEvidence(limits.ordinaryUsageAllowed === true && limits.single && limits.single.windows.length > 0)
  for (const bucket of [limits.single, ...limits.buckets]) {
    requireEvidence(bucket.spendControlReached === false && bucket.limitReached === false
      && bucket.windows.every(w => w.usedPercent < 100) && bucket.individualLimit?.remainingPercent !== 0
      && bucket.credits?.hasCredits === false && bucket.credits.unlimited === false)
  }
}

const effective = z.object({
  model: z.literal(model), modelProvider: z.literal('openai'), serviceTier: ordinary,
  reasoningEffort: z.literal('low'), approvalPolicy: z.literal('on-request'), approvalsReviewer: z.literal('user'),
  sandbox: z.strictObject({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
  cwd: z.string(), instructionSources: z.array(z.string()).length(0),
  thread: z.object({
    id: z.string().min(1), modelProvider: z.literal('openai'), model: z.literal(model),
    reasoningEffort: z.literal('low'), cwd: z.string(), gitInfo: z.null(),
    forkedFromId: z.null(), parentThreadId: z.null(), historyMode: z.enum(['legacy', 'paginated']),
  }),
})
export function checkThread(value: unknown, cwd: string, original?: string) {
  const result = validate(effective, value)
  requireEvidence(result.cwd === cwd && result.thread.cwd === cwd)
  if (original) {
    validate(z.object({ thread: z.object({ turns: z.array(z.unknown()).length(0) }) }), value)
    requireEvidence(result.thread.id === original)
  }
  return result.thread.id
}

// Read the latest page from the beginning. Resume cursors are anchors for
// navigating backwards, not evidence that the returned history is complete.
export function withHistory(value: unknown, response: unknown) {
  const resume = validate(z.object({ thread: z.looseObject({}), itemsRevision: z.string().nullish() }), value)
  const page = validate(z.object({
    data: z.array(z.object({
      itemsView: z.literal('full'), status: z.literal('completed'),
      items: z.array(z.looseObject({ type: z.enum(['userMessage','reasoning','agentMessage']) })),
    }).passthrough()).length(1),
    nextCursor: z.null(), backwardsCursor: z.string().nullable(), itemsRevision: z.string().nullish(),
  }), response)
  requireEvidence(resume.itemsRevision == null || resume.itemsRevision === page.itemsRevision)
  const messages = page.data[0]!.items.filter(i => i.type !== 'reasoning')
  requireEvidence(messages.length === 2 && messages[0]?.type === 'userMessage' && messages[1]?.type === 'agentMessage')
  return { thread: { ...resume.thread, turns: page.data } }
}

// Project only evidence from the already-authorized config/read. Missing
// settings do not count as enforced defaults. No feature names or values
// from untrusted configuration are copied to the diagnostic report.
export function isolationEvidence(raw: unknown) {
  const c = z.object({ config: z.record(z.string(), z.unknown()) }).safeParse(raw).data?.config
  return {
    sandboxReadOnlyReported: c?.sandbox_mode === 'read-only',
    manualApprovalsReported: c?.approval_policy === 'on-request' && c.approvals_reviewer === 'user',
    webDisabledReported: c?.web_search === 'disabled',
    requiredFeatureDisablesReported: settings.shape.config.shape.features.safeParse(c?.features).success,
    emptyMcpTableReported: settings.shape.config.shape.mcp_servers.safeParse(c?.mcp_servers).success,
    configuredTier: c?.service_tier === null ? 'UNSET'
      : z.enum(['priority','fast','default']).safeParse(c?.service_tier).data ?? 'UNKNOWN',
    toolIsolation: 'UNVERIFIED',
  }
}
