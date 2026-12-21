import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authentication } from './diagnostics.ts'
import { routing } from './routing.ts'

const official = { chatgpt_base_url: 'https://chatgpt.com/synthetic' }
const cases = [
  ['default official ChatGPT service', official, 'openai', 'STANDARD_OPENAI'],
  ['custom service', { chatgpt_base_url: 'https://example.invalid' }, 'unverified', 'STANDARD_OPENAI'],
  ['custom API endpoint', { openai_base_url: 'http://localhost' }, 'unverified', 'STANDARD_OPENAI'],
  ['user proxy', { model_provider: 'PRIVATE', model_providers: { PRIVATE: {
    base_url: 'http://localhost:1234', requires_openai_auth: true, env_http_headers: { PRIVATE: 'PRIVATE' },
  } } }, 'nonstandard', 'CUSTOM_PROVIDER'],
  ['redefined built-in', { model_providers: { openai: { env_key: 'PRIVATE' } } }, 'unverified','CUSTOM_PROVIDER'],
  ['incomplete selection', { model_provider: null }, 'unknown', 'UNKNOWN'],
] as const

async function compare(config: object, origins = {}, requirements: object | null = null) {
  const fake = { async call(method: string, params?: object) {
    switch (method) {
      case 'config/read':
        assert.equal((params as { includeLayers: boolean }).includeLayers,true)
        return { config: { model_provider: 'openai', ...config }, origins }
      case 'account/read': return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
      case 'configRequirements/read': return { requirements }
      case 'account/rateLimits/read': return {}
      default: throw Error()
    }
  } }
  const account = await authentication(fake)
  const report = await routing(fake,'clean','project',[])
  assert.deepEqual(account.providerEvidence, report.repository.provider)
  assert.deepEqual(account.endpoints, report.repository.endpoints)
  assert.equal(account.provider, report.repository.provider.label)
  assert.equal(account.providerEvidence.upstreamVerified, false)
  assert.equal(account.liveExecutionReadiness, 'BLOCKED')
  assert.equal(account.subscriptionEligibility, 'UNKNOWN')
  assert.equal(report.decision.liveAuthorized, false)
  assert.doesNotMatch(JSON.stringify([account, report]), /PRIVATE/)
  return account
}
for (const [name, config, label, classification] of cases) {
  test('provider consistency: ' + name, async () => {
    const result = await compare(config)
    assert.equal(result.provider, label)
    assert.equal(result.providerEvidence.classification, classification)
  })
}
test('explicit service override and unknown default provenance remain distinct', async () => {
  const implicit = await compare(official)
  assert.equal(implicit.origins.chatgptBaseUrl, 'UNKNOWN')
  const explicit = await compare(official, { chatgpt_base_url: { name: { type: 'user' } } })
  assert.equal(explicit.provider, 'unverified')
  assert.equal(explicit.endpoints.chatgpt, 'OFFICIAL_CHATGPT')
})
test('conflicting provider policy cannot inherit standard classification', async () => {
  const result = await compare(official, {}, { allowedModelProviders: ['PRIVATE'] })
  assert.equal(result.providerEvidence.classification, 'UNKNOWN')
  assert.equal(result.workspacePolicy.restrictionDetected,true)
})
