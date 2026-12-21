import { z } from 'zod'
import { RpcError, validate, type Rpc } from './rpc.ts'

type Client = Pick<Rpc, 'call'>
const key = z.string().min(1)
const accountSchema = z.object({
  account: z.object({ type: key, planType: key.nullish(), workspaceName: z.string().nullish() }).nullable(),
  requiresOpenaiAuth: z.boolean(),
})
// Labels are for display only. No plan confers permission to start a turn.
const plans = z.enum(['free','go','plus','pro','prolite','promax','team','business','enterprise','edu',
  'self_serve_business_prolite','self_serve_business_usage_based','ent26','hc_consumption','law','finserv',
  'enterprise_cbp_automation','enterprise_cbp_usage_based','edu_plus','edu_pro','sci','sci_plus'])
export const configSchema = z.object({ config: z.object({
  model_provider: key.nullable(), profile: key.nullish(), openai_base_url: key.nullish(),
  chatgpt_base_url: key.nullish(), forced_login_method: key.nullish(),
  forced_chatgpt_workspace_id: z.unknown().optional(), model_providers: z.record(key,z.unknown()).nullish(),
}) })
export const requirementsSchema = z.object({ requirements: z.object({
  modelProvider: key.nullish(), allowedModelProviders: z.array(key).nullish(),
  allowedLoginMethods: z.array(key).nullish(), chatgptBaseUrl: key.nullish(),
  modelProviders: z.record(key,z.unknown()).nullish(),
}).nullable() })

export async function readAccount(rpc: Client) {
  const { account, requiresOpenaiAuth } = validate(accountSchema,
    await rpc.call('account/read', { refreshToken: false }))
  const method = account ? z.enum(['chatgpt','apiKey','amazonBedrock','gcp'])
    .safeParse(account.type).data ?? 'unknown' : 'none'
  return {
    status: account ? 'ACCOUNT_PRESENT' : 'NO_ACCOUNT', method, requiresOpenaiAuth,
    planType: plans.safeParse(account?.planType).data ?? 'unknown',
    workspaceReported: !!account?.workspaceName,
  }
}

export async function authentication(rpc: Client) {
  const { workspaceReported, ...identity } = await readAccount(rpc)
  const { method } = identity
  const { config: c } = validate(configSchema, await rpc.call('config/read', { includeLayers: false }))
  const { requirements: r } = validate(requirementsSchema, await rpc.call('configRequirements/read'))
  const overridden = !!(c.openai_base_url || c.chatgpt_base_url || c.profile || r?.chatgptBaseUrl
    || c.model_providers?.openai || r?.modelProviders?.openai)
  const provider = c.model_provider && c.model_provider !== 'openai' ? 'nonstandard'
    : overridden ? 'unverified' : c.model_provider ?? 'unknown'
  const restricted = !!((r?.modelProvider && r.modelProvider !== 'openai')
    || (r?.allowedModelProviders && !r.allowedModelProviders.includes('openai'))
    || (r?.allowedLoginMethods && !r.allowedLoginMethods.includes('chatgpt'))
    || (c.forced_login_method && c.forced_login_method !== 'chatgpt'))
  const blockers = ['LIVE_NOT_AUTHORIZED', 'BILLING_UNVERIFIED', 'ENTITLEMENT_UNVERIFIED']
  if (method !== 'chatgpt') blockers.push(method === 'apiKey' ? 'API_KEY' : 'CHATGPT_REQUIRED')
  if (provider !== 'openai') blockers.push('PROVIDER_UNVERIFIED')
  if (restricted) blockers.push('POLICY_RESTRICTION')
  return {
    ...identity, provider,
    routing: {
      openaiSelected: c.model_provider === 'openai', profilePresent: !!c.profile,
      openaiUrlPresent: !!c.openai_base_url, chatgptUrlPresent: !!c.chatgpt_base_url,
      providerDefinitionPresent: !!c.model_providers?.openai,
    },
    workspacePolicy: {
      workspaceReported, workspacePinned: c.forced_chatgpt_workspace_id != null,
      requirementsReported: !!r, restrictionDetected: restricted,
    },
    subscriptionEligibility: 'UNKNOWN', usageAvailability: 'NOT_TESTED',
    billingSafety: method === 'apiKey' || provider === 'nonstandard' ? 'BLOCKED' : 'UNVERIFIED',
    liveExecutionReadiness: 'BLOCKED', blockers,
  }
}

const model = z.object({
  id: key, displayName: key, isDefault: z.boolean(), hidden: z.boolean().optional(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: key })),
  defaultReasoningEffort: key, inputModalities: z.array(key),
  multiAgentVersion: key.nullish(), additionalSpeedTiers: z.array(key).optional(),
  supportsPersonality: z.boolean().optional(),
})
const page = z.object({ data: z.array(model), nextCursor: key.nullish() })

export async function models(rpc: Client) {
  const visible = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const result = validate(page, await rpc.call('model/list', { cursor, limit: 5, includeHidden: false }))
    for (const m of result.data) {
      if (!m.hidden) visible.push({
        ...m, supportedReasoningEfforts: m.supportedReasoningEfforts.map(o => o.reasoningEffort),
      })
    }
    cursor = result.nextCursor ?? undefined
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 99) throw new RpcError('PROTOCOL_VALIDATION_FAILED')
      seen.add(cursor)
    }
  } while (cursor)
  return { pages: seen.size + 1, visible, inference: 'NOT_TESTED' }
}

const percentage = z.number().min(0).max(100)
const windowSchema = z.object({
  usedPercent: percentage, windowDurationMins: z.number().int().nullish(), resetsAt: z.number().int().nullish(),
})
const snapshot = z.looseObject({
  primary: windowSchema.nullish(), secondary: windowSchema.nullish(),
  spendControlReached: z.boolean().nullish(), rateLimitReachedType: key.nullish(),
  individualLimit: z.object({ remainingPercent: percentage, resetsAt: z.number().int() }).nullish(),
  credits: z.object({ hasCredits: z.boolean(), unlimited: z.boolean() }).nullish(),
})
const usageSchema = z.object({
  ordinaryUsageAllowed: z.boolean().nullish(), rateLimits: snapshot.nullish(),
  rateLimitsByLimitId: z.record(key, snapshot.nullable()).nullish(),
})

function summarize(bucket: z.infer<typeof snapshot>) {
  const windows = []
  for (const [name, value] of Object.entries(bucket)) {
    const parsed = windowSchema.safeParse(value)
    if (parsed.success) windows.push({
      slot: ['primary','secondary'].includes(name) ? name : 'additional', ...parsed.data,
    })
  }
  return {
    windows, spendControlReached: bucket.spendControlReached ?? null,
    limitReached: bucket.rateLimitReachedType ? true : bucket.rateLimitReachedType === null ? false : null,
    individualLimit: bucket.individualLimit ?? null, credits: bucket.credits ?? null,
  }
}

export async function usage(rpc: Client) {
  const data = validate(usageSchema, await rpc.call('account/rateLimits/read'))
  const single = data.rateLimits ? summarize(data.rateLimits) : null
  const buckets = Object.values(data.rateLimitsByLimitId ?? {}).filter(b => b != null).map(summarize)
  const reported = [single, ...buckets].some(b => b && (b.windows.length || b.spendControlReached != null
    || b.limitReached != null || b.individualLimit || b.credits))
  return {
    usageAvailability: reported || data.ordinaryUsageAllowed != null ? 'AVAILABLE' : 'UNAVAILABLE',
    ordinaryUsageAllowed: data.ordinaryUsageAllowed ?? null, single, buckets,
    billingSafety: 'UNVERIFIED',
  }
}
