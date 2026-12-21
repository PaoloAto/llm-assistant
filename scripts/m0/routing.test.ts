import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endpoint, routing } from './routing.ts'
import { RpcError } from './rpc.ts'

const custom = {
  model_provider: 'PRIVATE',
  model_providers: {
    PRIVATE: {
      base_url: 'http://localhost:8080/PRIVATE?data=PRIVATE',
      requires_openai_auth: true,
      env_http_headers: { PRIVATE: 'PRIVATE_ENV' },
    },
  },
}
const managed = { name: { type: 'enterpriseManaged', id: 'PRIVATE' } }
type Fixture = {
  config?: object, project?: object, origins?: object, requirements?: object,
  keys?: string[], method?: string, missingUsage?: boolean, rejectUsage?: boolean,
}

async function check(options: Fixture = {}) {
  const calls: string[] = []
  const result = await routing({
    async call(method, params) {
      calls.push(method)
      switch (method) {
        case 'config/read': {
          const { cwd, includeLayers } = params as { cwd: string, includeLayers: boolean }
          assert.equal(includeLayers, true)
          assert.equal(cwd, calls.length === 1 ? 'clean' : 'project')
          const base = options.config ?? { model_provider: 'openai' }
          return {
            config: cwd === 'project' ? options.project ?? base : base,
            origins: options.origins,
            layers: [{ ...managed, config: { secret: 'PRIVATE' }, disabledReason: 'PRIVATE' }],
          }
        }
        case 'account/read':
          assert.deepEqual(params, { refreshToken: false })
          return { requiresOpenaiAuth: true, account: { type: options.method ?? 'chatgpt', email: 'PRIVATE' } }
        case 'configRequirements/read': return { requirements: options.requirements ?? null }
        case 'account/rateLimits/read':
          if (options.rejectUsage) throw new RpcError('PROVIDER_ERROR', -1)
          return options.missingUsage ? {} : { ordinaryUsageAllowed: true }
        default: throw Error('Unexpected RPC method')
      }
    },
  }, 'clean', 'project', options.keys ?? [])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|localhost|https?:\/\//)
  return { ...result, calls }
}

test('standard selection does not prove a billing source', async () => {
  const r = await check()
  assert.equal(r.repository.provider.classification, 'STANDARD_OPENAI')
  assert.equal(r.billing.source, 'UNKNOWN')
  assert.equal(r.billing.subscriptionEligibility, 'UNKNOWN')
})
test('explicit official endpoint with user provenance', async () => {
  const r = await check({ config: { model_provider: 'openai', openai_base_url: 'https://api.openai.com' },
    origins: { openai_base_url: { name: { type: 'user', file: 'PRIVATE' } } } })
  assert.equal(r.repository.endpoints.openai, 'OFFICIAL_OPENAI')
  assert.equal(r.repository.origins.openaiBaseUrl, 'USER_CONFIGURATION')
})
test('custom definition and leaf origins', async () => {
  const r = await check({ config: custom, origins: {
    'model_providers.PRIVATE.base_url': { name: { type: 'user' } },
  } })
  assert.equal(r.repository.provider.classification, 'CUSTOM_PROVIDER')
  assert.deepEqual(r.repository.provider.definitionOrigins, ['USER_CONFIGURATION'])
  assert.equal(r.repository.endpoints.selectedProvider, 'LOCALHOST')
})
test('unresolved provider is unknown', async () => {
  const r = await check({ config: { model_provider: 'PRIVATE' } })
  assert.equal(r.repository.provider.classification, 'UNKNOWN')
})
test('managed pin and login policy', async () => {
  const r = await check({ config: custom, requirements: {
    modelProvider: 'PRIVATE', allowedLoginMethods: ['api'], allowedModelProviders: ['PRIVATE'],
  } })
  assert.equal(r.repository.provider.classification, 'MANAGED_SELECTION')
  assert.equal(r.repository.policy.chatgptAllowed, false)
  assert.ok(r.decision.blockers.includes('POLICY_CONFLICT'))
})
test('contradictory managed selection is unresolved', async () => {
  const r = await check({ config: custom, requirements: { modelProvider: 'openai' } })
  assert.equal(r.repository.policy.providerConflict, true)
  assert.equal(r.repository.provider.classification, 'UNKNOWN')
})
test('missing provenance is not a default', async () => {
  const r = await check()
  assert.equal(r.repository.origins.modelProvider, 'UNKNOWN')
})
test('missing or denied usage does not establish an allowance', async () => {
  for (const options of [{ missingUsage: true }, { rejectUsage: true }]) {
    const r = await check(options)
    assert.equal(r.billing.ordinaryUsageAllowed, null)
    assert.equal(r.billing.usageAvailability, 'UNAVAILABLE')
  }
})
test('API key blocks and skips workspace rate limits', async () => {
  const r = await check({ method: 'apiKey' })
  assert.equal(r.billing.accountUsesApiKey, true)
  assert.ok(r.decision.blockers.includes('CHATGPT_REQUIRED'))
  assert.ok(!r.calls.includes('account/rateLimits/read'))
})
test('ChatGPT and custom routing are independent', async () => {
  const r = await check({ config: custom })
  assert.equal(r.account.method, 'chatgpt')
  assert.equal(r.billing.providerKeyUse, 'UNKNOWN')
  assert.ok(r.decision.blockers.includes('VERIFY_PROVIDER'))
})
test('environment presence reports only the effect of the real filter', async () => {
  const r = await check({ config: custom, keys: ['OPENAI_BASE_URL','PRIVATE_ENV','CODEX_ACCESS_TOKEN'] })
  const env = r.repository.environment
  assert.equal(env.removed.openaiBaseUrl, true)
  assert.equal(env.removed.knownKeyOrToken, true)
  assert.equal(env.providerReferenceRetained, true)
  assert.equal(env.providerReferenceRemoved, false)
})
test('provider credential reference can be removed', async () => {
  const r = await check({ config: { model_provider: 'PRIVATE',
    model_providers: { PRIVATE: { env_key: 'OPENAI_API_KEY' } } }, keys: ['OPENAI_API_KEY'] })
  assert.equal(r.repository.environment.providerReferenceRemoved, true)
})
test('endpoint host classification', () => {
  assert.equal(endpoint('https://CHATGPT.com/path?q=PRIVATE'), 'OFFICIAL_CHATGPT')
  assert.equal(endpoint('https://api.openai.com:443/v1'), 'OFFICIAL_OPENAI')
  assert.equal(endpoint('http://[::1]:8080'), 'LOCALHOST')
  assert.equal(endpoint('http://127.0.0.1'), 'LOCALHOST')
  assert.equal(endpoint('malformed'), 'UNKNOWN')
})
test('misleading hosts, credentials and insecure transport never classify as official', () => {
  for (const url of ['https://api.openai.com.invalid','https://chatgpt.com@invalid.example',
    'https://invalid.example@chatgpt.com','http://api.openai.com','https://chatgpt.com:444',
    'https://notchatgpt.com','https://api.openai.com\\@invalid.example']) {
    assert.doesNotMatch(endpoint(url), /^OFFICIAL/)
  }
})
test('sensitive configuration and unknown fields stay private', async () => {
  const r = await check({ config: { ...custom, future: 'PRIVATE', forced_chatgpt_workspace_id: 'PRIVATE' },
    origins: { model_provider: { name: { type: 'PRIVATE' } } } })
  assert.equal(r.repository.origins.modelProvider, 'UNKNOWN')
  assert.equal(r.repository.policy.workspacePinned, true)
})
test('different local routes compare unequal even in the same host category', async () => {
  const r = await check({ config: custom, project: { model_provider: 'PRIVATE',
    model_providers: { PRIVATE: { ...custom.model_providers.PRIVATE, base_url: 'http://localhost:8888' } } } })
  assert.equal(r.directoryComparison.sameSelectedSettings, false)
  assert.ok(r.decision.blockers.includes('DIRECTORY_DIFFERENCE'))
})
test('ordinary allowance cannot enable inference', async () => {
  const r = await check()
  assert.equal(r.billing.ordinaryUsageAllowed, true)
  assert.equal(r.decision.liveAuthorized, false)
  assert.equal(r.decision.readiness, 'BLOCKED')
})
test('only read methods are invoked', async () => {
  const r = await check()
  assert.deepEqual(r.calls, ['config/read','config/read','configRequirements/read','account/read','account/rateLimits/read'])
})
