import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { configSchema, readAccount, requirementsSchema, usage } from './diagnostics.ts'
import { filteredVariable, RpcError, validate, type Rpc } from './rpc.ts'

const name = z.object({ type: z.string() })
const layer = z.object({ name, disabledReason: z.string().nullish() })
const configuration = configSchema.extend({
  origins: z.record(z.string(), z.object({ name })).nullish(),
  layers: z.array(layer).nullish(),
})
type Settings = z.infer<typeof configuration>
type Requirements = z.infer<typeof requirementsSchema>['requirements']

// Never retain arbitrary provider properties in the public report.
const providerSchema = z.object({
  base_url: z.string().nullish(),
  requires_openai_auth: z.boolean().nullish(),
  env_key: z.string().nullish(),
  env_http_headers: z.record(z.string(), z.string()).nullish(),
  http_headers: z.unknown().optional(),
  experimental_bearer_token: z.unknown().optional(),
  auth: z.unknown().optional(),
  gateway_oauth: z.unknown().optional(),
})

function source(type?: string) {
  switch (type) {
    case 'packagedDefaults': return 'PACKAGED_DEFAULTS'
    case 'user': return 'USER_CONFIGURATION'
    case 'project': return 'PROJECT_CONFIGURATION'
    case 'system': return 'SYSTEM_CONFIGURATION'
    case 'sessionFlags': return 'RUNTIME_OVERRIDE'
    case 'mdm':
    case 'enterpriseManaged':
    case 'legacyManagedConfigTomlFromFile':
    case 'legacyManagedConfigTomlFromMdm': return 'MANAGED_CONFIGURATION'
    default: return 'UNKNOWN'
  }
}

// Host classification only. An official host doesn't establish a path, payor or trust.
export function endpoint(value?: string | null) {
  if (!value) return 'NOT_REPORTED'
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return 'UNKNOWN'
  try {
    const url = new URL(value)
    if (url.username || url.password) return 'UNKNOWN'
    const host = url.hostname.toLowerCase()
    if (host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)) return 'LOCALHOST'
    if (url.protocol === 'https:' && !url.port) {
      if (['api.openai.com', 'us.api.openai.com', 'eu.api.openai.com'].includes(host)) return 'OFFICIAL_OPENAI'
      if (host === 'chatgpt.com') return 'OFFICIAL_CHATGPT'
    }
    return 'OTHER_HOST_OR_TRANSPORT'
  } catch { return 'UNKNOWN' }
}

function environment(keys: string[], references: string[]) {
  const removed = keys.filter(filteredVariable)
  const matches = (a: string, b: string) => process.platform === 'win32'
    ? a.toUpperCase() === b.toUpperCase() : a === b
  const referenced = keys.filter(k => references.some(ref => matches(k, ref)))
  return {
    removed: {
      openai: removed.some(k => /^OPENAI_/i.test(k)),
      azure: removed.some(k => /^AZURE_OPENAI_/i.test(k)),
      codexCredential: removed.some(k => /^CODEX_/i.test(k)),
      knownKeyOrToken: removed.some(k => /^(OPENAI_API_KEY|CODEX_API_KEY|CODEX_ACCESS_TOKEN|AZURE_OPENAI_API_KEY)$/i.test(k)),
      openaiBaseUrl: removed.some(k => /^OPENAI_BASE_URL$/i.test(k)),
    },
    providerReferenceRemoved: referenced.some(filteredVariable),
    providerReferenceRetained: referenced.some(k => !filteredVariable(k)),
    codexHomePresent: keys.some(k => matches(k, 'CODEX_HOME')),
    filterEffect: removed.length ? 'VARIABLES_REMOVED' : 'NO_MATCHES',
    normalClientEquivalent: 'UNVERIFIED',
  }
}

function selected(settings: Settings) {
  const c = settings.config
  const id = c.model_provider
  const raw = id && c.model_providers ? c.model_providers[id] : undefined
  const provider = raw == null ? undefined : validate(providerSchema, raw)
  // Compare locally, including values that collapse into the same display category.
  const comparison = {
    model_provider: id, definition: raw, openai_base_url: c.openai_base_url,
    chatgpt_base_url: c.chatgpt_base_url, profile: c.profile,
    forced_login_method: c.forced_login_method, workspace: c.forced_chatgpt_workspace_id,
  }
  return { provider, comparison }
}

function describe(settings: Settings, policy: Requirements, keys: string[]) {
  const { config: c, origins, layers } = settings
  const id = c.model_provider
  const { provider: p } = selected(settings)
  const origin = (key: string) => source(origins?.[key]?.name.type)
  const definitionKey = 'model_providers.' + id
  const definitionSources = new Set(Object.entries(origins ?? {})
    .filter(([key]) => id && (key === definitionKey || key.startsWith(definitionKey + '.')))
    .map(([, metadata]) => source(metadata.name.type)))
  const pinned = policy?.modelProvider
  const allowed = policy?.allowedModelProviders
  const login = policy?.allowedLoginMethods
  const conflicts = !!(id && ((pinned && pinned !== id) || (allowed && !allowed.includes(id))))
  const managed = !!id && (pinned === id || origin('model_provider') === 'MANAGED_CONFIGURATION')
  const requiredDefinition = id ? policy?.modelProviders?.[id] : undefined
  const classification = !id || conflicts ? 'UNKNOWN' : managed ? 'MANAGED_SELECTION'
    : id === 'openai' && !p ? 'STANDARD_OPENAI'
    : p ? 'CUSTOM_PROVIDER' : 'UNKNOWN'
  const refs = [...Object.values(p?.env_http_headers ?? {})]
  if (p?.env_key) refs.push(p.env_key)
  return {
    provider: {
      classification, selection: !id ? 'UNKNOWN' : id === 'openai' ? 'OPENAI' : 'OTHER',
      definitionPresent: !!p, definitionOrigins: [...definitionSources],
      requiresOpenaiAuth: p?.requires_openai_auth ?? null,
      credentialReference: !!p?.env_key, bearerConfigured: p?.experimental_bearer_token != null,
      alternateAuthConfigured: p?.auth != null || p?.gateway_oauth != null,
      headerConfiguration: p?.http_headers != null || !!p?.env_http_headers,
    },
    origins: {
      modelProvider: origin('model_provider'), providerTable: origin('model_providers'),
      selectedBaseUrl: id ? origin(definitionKey + '.base_url') : 'UNKNOWN',
      openaiBaseUrl: origin('openai_base_url'), chatgptBaseUrl: origin('chatgpt_base_url'),
      profile: origin('profile'), forcedLogin: origin('forced_login_method'),
      workspacePin: origin('forced_chatgpt_workspace_id'),
    },
    layers: layers?.map(l => ({ source: source(l.name.type), disabled: l.disabledReason != null })) ?? null,
    endpoints: {
      selectedProvider: endpoint(p?.base_url), openai: endpoint(c.openai_base_url),
      chatgpt: endpoint(c.chatgpt_base_url), requiredChatgpt: endpoint(policy?.chatgptBaseUrl),
    },
    policy: {
      requirementsReported: !!policy, profileSelected: !!c.profile,
      workspacePinned: c.forced_chatgpt_workspace_id != null, providerPinned: !!pinned,
      selectedDefinitionRequired: requiredDefinition != null, providerConflict: conflicts,
      selectedAllowed: id && allowed ? allowed.includes(id) : null,
      openaiAllowed: allowed?.includes('openai') ?? null,
      chatgptAllowed: login?.includes('chatgpt') ?? null, apiAllowed: login?.includes('api') ?? null,
      forcedLogin: z.enum(['api','chatgpt']).safeParse(c.forced_login_method).data
        ?? (c.forced_login_method ? 'UNKNOWN' : 'NOT_REPORTED'),
    },
    environment: environment(keys, refs),
  }
}

export async function routing(rpc: Pick<Rpc, 'call'>, clean: string, repository: string, keys: string[]) {
  const read = async (cwd: string) => validate(configuration,
    await rpc.call('config/read', { includeLayers: true, cwd }))
  const baseline = await read(clean)
  const project = await read(repository)
  const { requirements } = validate(requirementsSchema, await rpc.call('configRequirements/read'))
  const account = await readAccount(rpc)
  const temporary = describe(baseline, requirements, keys)
  const workspace = describe(project, requirements, keys)
  const same = isDeepStrictEqual(selected(baseline).comparison, selected(project).comparison)
  const blockers = ['LIVE_NOT_AUTHORIZED', 'BILLING_UNKNOWN', 'ENTITLEMENT_UNKNOWN', 'NORMAL_ROUTE_UNVERIFIED']
  if (!same) blockers.push('DIRECTORY_DIFFERENCE')
  if (account.method !== 'chatgpt') blockers.push('CHATGPT_REQUIRED')
  if (workspace.policy.providerConflict || workspace.policy.chatgptAllowed === false
      || workspace.policy.forcedLogin === 'api') blockers.push('POLICY_CONFLICT')
  if (workspace.provider.classification !== 'STANDARD_OPENAI') blockers.push('VERIFY_PROVIDER')
  const limits = account.method === 'chatgpt' ? await usage(rpc).catch(error => {
    if (error instanceof RpcError && error.code === 'PROVIDER_ERROR') return null
    throw error
  }) : null
  return {
    account, temporary, repository: workspace,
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
