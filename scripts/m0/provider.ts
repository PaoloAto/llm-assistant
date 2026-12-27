import { z } from 'zod'
import { filteredVariable, validate } from './rpc.ts'

const key = z.string().min(1)
export const configSchema = z.object({ config: z.object({
  model_provider: key.nullable(), profile: key.nullish(), openai_base_url: key.nullish(),
  model: key.nullish(), model_reasoning_effort: key.nullish(), service_tier: key.nullish(),
  chatgpt_base_url: key.nullish(), forced_login_method: key.nullish(),
  forced_chatgpt_workspace_id: z.union([key,z.array(key).min(1)]).nullish(),
  model_providers: z.record(key,z.unknown()).nullish(),
}) })
export const requirementsSchema = z.object({ requirements: z.object({
  allowLocal: z.boolean().optional(),
  modelProvider: key.nullish(), allowedModelProviders: z.array(key).nullish(),
  allowedLoginMethods: z.array(key).nullish(), chatgptBaseUrl: key.nullish(),
  enforceResidency: z.literal('us').nullish(),
  cliAuthCredentialsStore: z.enum(['auto','file','keyring','ephemeral']).nullish(),
  models: z.object({ newThread: z.object({
    model: key.nullish(), modelReasoningEffort: key.nullish(), serviceTier: key.nullish(),
  }).nullish() }).nullish(),
  modelProviders: z.record(key,z.unknown()).nullish(),
}).nullable() })

const name = z.object({ type: z.string() })
const layer = z.object({ name, disabledReason: z.string().nullish() })
// Keep source identity available for private comparison. Public reports use
// only source(name.type), never a path, profile, managed ID or revision.
export const origins = z.record(z.string(), z.object({
  version: z.string().optional(),
  name: name.extend({
    file: key.optional(), profile: key.nullish(), dotCodexFolder: key.optional(),
    domain: key.optional(), key: key.optional(), id: key.optional(),
  }),
}))
export const configuration = configSchema.extend({
  origins: origins.nullish(),
  layers: z.array(layer).nullish(),
})
type Settings = z.infer<typeof configuration>
type Requirements = z.infer<typeof requirementsSchema>['requirements']

// Both callers have already parsed the schemas above. Preserve the distinction
// between omitted, null and empty restrictions. Only membership lists are sets.
function membership(values: string[]) {
  return [...new Set(values)].sort()
}

export function routePolicy({ config, origins }: Settings, requirements: Requirements) {
  // A selected provider override is vetoed by checkRoute. Never retain provider
  // definitions (which may contain credentials) or full configuration layers.
  const { model_providers, ...settings } = config
  const { modelProviders, ...rules } = requirements ?? {}
  const pins = settings.forced_chatgpt_workspace_id
  if (pins != null) settings.forced_chatgpt_workspace_id = membership(Array.isArray(pins) ? pins : [pins])
  if (rules.allowedLoginMethods) rules.allowedLoginMethods = membership(rules.allowedLoginMethods)
  if (rules.allowedModelProviders) rules.allowedModelProviders = membership(rules.allowedModelProviders)

  // Schema parsing fixes object field order. Origins are a dynamic map, so
  // order the relevant keys explicitly before the inspection-local HMAC.
  const selected = 'model_providers.' + config.model_provider
  const sources = origins && Object.fromEntries(Object.keys(origins)
    .filter(k => Object.hasOwn(configSchema.shape.config.shape, k) || k === selected || k.startsWith(selected + '.'))
    .sort().map(k => [k, origins[k]]))
  return {
    config: { config: settings, origins: sources },
    policy: { requirements: requirements && rules },
  }
}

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

export function selected(settings: Settings) {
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

export function describe(settings: Settings, policy: Requirements, keys: string[]) {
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
  // A service hostname is separate evidence from selection or an explicit override.
  const chatOrigin = origin('chatgpt_base_url')
  const override = !!(c.openai_base_url || c.profile || policy?.chatgptBaseUrl || requiredDefinition
    || (c.chatgpt_base_url && (endpoint(c.chatgpt_base_url) !== 'OFFICIAL_CHATGPT'
      || !['UNKNOWN', 'PACKAGED_DEFAULTS'].includes(chatOrigin))))
  const label = id && id !== 'openai' ? 'nonstandard'
    : !id ? 'unknown' : override || classification !== 'STANDARD_OPENAI' ? 'unverified' : 'openai'
  const restricted = policy?.allowLocal === false || conflicts || (!!pinned && pinned !== 'openai')
    || (!!allowed && !allowed.includes('openai')) || (!!login && !login.includes('chatgpt'))
    || (!!c.forced_login_method && c.forced_login_method !== 'chatgpt')
  const refs = [...Object.values(p?.env_http_headers ?? {})]
  if (p?.env_key) refs.push(p.env_key)
  return {
    provider: {
      classification, label, overrideDetected: override, upstreamVerified: false,
      selection: !id ? 'UNKNOWN' : id === 'openai' ? 'OPENAI' : 'OTHER',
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
      restricted, requirementsReported: !!policy, profileSelected: !!c.profile,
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
