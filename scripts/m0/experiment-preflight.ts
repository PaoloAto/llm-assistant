import { z } from 'zod'
import { executionUsage, models, type MeterScope } from './diagnostics.ts'
import { configuration, describe, requirementsSchema } from './provider.ts'
import { validate, type Rpc } from './rpc.ts'
import { nativeEnvironment, requestedDisables } from './native.ts'
import { fingerprint } from './authorization.ts'
import { model } from './experiment-policy.ts'
import { checkAccount, usageAccount } from './compatibility.ts'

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
  features: z.strictObject(Object.fromEntries(requestedDisables.map(f => [f, z.literal(false)]))),
  project_doc_max_bytes: z.literal(0), mcp_servers: z.strictObject({}), hooks: z.strictObject({}).optional(), plugins: z.strictObject({}).optional(),
  skills: z.strictObject({}).optional(), model_instructions_file: z.null().optional(),
  instructions: z.null(), developer_instructions: z.null(),
}) })

// Shared by the real, read-only candidate and the execution boundary.
// Raw values stay local. Only the reporting projection may be printed.
export async function observeProvider(client: Pick<Rpc, 'call'>, cwd: string, keys: string[]) {
  const raw = await client.call('config/read', { includeLayers: true, cwd })
  const config = validate(configuration, raw)
  const { requirements } = validate(requirementsSchema, await client.call('configRequirements/read'))
  const route = describe(config, requirements, keys)
  const identity = checkAccount(await client.call('account/read', { refreshToken: false }))
  const chatgpt = identity.requiresOpenaiAuth && identity.account?.type === 'chatgpt'
  const standard = route.provider.label === 'openai' && !route.policy.restricted
    && route.provider.classification === 'STANDARD_OPENAI' && nativeEnvironment(keys)
  const eligible = standard && chatgpt && !!identity.userId
  const choices = eligible ? (await models(client)).visible.filter(m => m.id === model) : []
  const selected = choices.length === 1 ? choices[0] : undefined
  const rawUsage = eligible ? await client.call('account/rateLimits/read') : undefined
  return { raw, config, requirements, route, identity, chatgpt, standard, selected, rawUsage,
    settingsMatch: settings.safeParse(raw).success }
}

// These are necessary conditions only. This protocol does not attest absence
// of all built-in tools, personal context, internal retries or credit fallback.
export async function preflight(client: Pick<Rpc, 'call'>, cwd: string, keys: string[], expected: {
  userId: string, workspace: string, plan: string, endpoint: string, meters?: MeterScope,
}) {
  const { raw, config, requirements, route, identity: observed, standard, selected, rawUsage } =
    await observeProvider(client, cwd, keys)
  const checked = validate(settings, raw)
  requireEvidence(standard && !requirements && !route.policy.restricted && !route.policy.workspacePinned
    && route.environment.filterEffect === 'NO_MATCHES' && !route.environment.codexHomePresent
    && route.provider.label === 'openai' && route.provider.classification === 'STANDARD_OPENAI'
    && route.endpoints.chatgpt === 'OFFICIAL_CHATGPT' && config.config.chatgpt_base_url === expected.endpoint
    && route.origins.modelProvider === 'USER_CONFIGURATION')
  const identity = validate(account, observed)
  requireEvidence(identity.userId === expected.userId && identity.account.workspaceName === expected.workspace
    && identity.account.planType === expected.plan)
  requireEvidence(selected?.model === model && selected.hidden === false
    && selected.supportedReasoningEfforts.includes('low') && selected.inputModalities.includes('text')
    && ordinary.safeParse(selected.defaultServiceTier).success && selected.serviceTiers !== undefined)
  const usage = executionUsage(rawUsage, model, expected.meters)
  requireEvidence(usage === 'AVAILABLE')
  const owner = usageAccount(rawUsage)
  const routing = observed.workspaceRouting
  requireEvidence(!owner || !routing || owner === routing.chatgptAccountId)
  // Keep identity and settings private. Re-evaluate changing usage separately
  // so legitimate consumption does not invalidate an otherwise stable scope.
  return {
    configuration: fingerprint([raw, requirements, selected]),
    permissions: fingerprint(checked.config),
    account: fingerprint([observed, owner]),
    workspaceLabel: fingerprint(identity.account.workspaceName),
    meters: fingerprint(expected.meters), usage,
  }
}

const effective = z.object({
  model: z.literal(model), modelProvider: z.literal('openai'), serviceTier: ordinary,
  reasoningEffort: z.literal('low'), approvalPolicy: z.literal('on-request'), approvalsReviewer: z.literal('user'),
  sandbox: z.strictObject({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
  cwd: z.string(), disabledPluginIds: z.array(z.string()), instructionSources: z.array(z.string()).length(0),
  thread: z.object({
    id: z.string().min(1), sessionId: z.string().min(1), ephemeral: z.literal(false), projectId: z.null(), modelProvider: z.literal('openai'), model: z.literal(model),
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
  return result.thread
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
    requiredFeatureDisablesReported: requestedDisables.every(key =>
      (c?.features as Record<string, unknown> | undefined)?.[key] === false),
    emptyMcpTableReported: settings.shape.config.shape.mcp_servers.safeParse(c?.mcp_servers).success,
    configuredTier: c?.service_tier === null ? 'UNSET'
      : z.enum(['priority','fast','default']).safeParse(c?.service_tier).data ?? 'UNKNOWN',
    toolIsolation: 'UNVERIFIED',
  }
}
