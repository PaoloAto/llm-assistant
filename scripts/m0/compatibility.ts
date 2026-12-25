import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { configuration, describe, origins, requirementsSchema } from './provider.ts'
import { RpcError, validate } from './rpc.ts'

// SHA-256 of bin/codex.exe from each integrity-checked official Windows x64
// npm artifact, and of the stable JSON bundle at the corresponding release tag.
// Both profiles share native.ts's fixed stdio argv, wire rules and validators.
// No profile is an execution permit. See docs/milestones/M0.COMPAT.1.md.
export const profiles = Object.freeze([
  Object.freeze({
    cli: 'codex-cli 0.179.0',
    binary: 'a6820f2e507da17ca63f7d27b0ab1dae8481895f99f8f3192924c6c0fddd2213',
    schema: 'bf079d645b8caa20fcecc7ba21bb3699b7522e1c4d814016744014193728f46d',
    execution: false,
  }),
  Object.freeze({
    cli: 'codex-cli 0.180.0',
    binary: '1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2',
    schema: '71641d03f8c648d0138a37f45dd4874ca2949c9c5afa607e83b0f916966b49fd',
    execution: false,
  }),
] as const)

// Reject unknown binaries before invoking even --version. No wrapper fallback.
export function identify(digest: string, platform: string, arch: string) {
  const profile = profiles.find(p => p.binary === digest)
  if (!profile || platform !== 'win32' || arch !== 'x64') throw new RpcError('UNSUPPORTED_INSTALLATION')
  return profile
}

export function verifyVersion(profile: typeof profiles[number], output: string) {
  if (!profiles.includes(profile) || output.replace(/\r?\n$/, '') !== profile.cli)
    throw new RpcError('UNSUPPORTED_INSTALLATION')
  return profile.cli
}

const text = z.string().min(1)
const hello = z.object({
  codexHome: text, platformFamily: z.literal('windows'), platformOs: z.literal('windows'),
  userAgent: text,
})
// Experimental response data can be present even with capabilities=null.
// Only use it as a veto. No routing value can select a backend or grant access.
const identifier = text.regex(/^\S+$/)
const workspaceRouting = z.strictObject({
  chatgptAccountId: identifier,
  backendOrigin: z.literal('https://chatgpt.com'),
  accountRoutingOverride: z.enum(['NO_CONSTRAINT','us','us_cr']),
})
const account = z.object({
  requiresOpenaiAuth: z.boolean(), userId: identifier.nullish(),
  workspaceRouting: workspaceRouting.nullish(),
  account: z.union([
    z.object({ type: z.literal('chatgpt'), planType: text, email: z.string().nullable(),
      workspaceName: z.string().nullish() }),
    z.object({ type: z.enum(['apiKey', 'amazonBedrock', 'gcp']) }),
  ]).nullable(),
})
// Check stable required fields at the native boundary. diagnostics.ts performs
// the detailed projections. Unknown additive fields confer no capabilities.
const catalog = z.object({
  data: z.array(z.object({
    id: text, model: text, displayName: text, description: z.string(), hidden: z.boolean(),
    isDefault: z.boolean(), defaultReasoningEffort: text,
    supportedReasoningEfforts: z.array(z.object({ reasoningEffort: text, description: z.string() })),
  })), nextCursor: text.nullish(),
})
const meter = z.object({ rateLimits: z.record(z.string(), z.unknown()), accountId: identifier.nullish() })
const effective = configuration.extend({ origins })

export function checkRoute(raw: unknown, policy: unknown) {
  const config = validate(effective, raw)
  const { requirements } = validate(requirementsSchema, policy)
  const route = describe(config, requirements, [])
  const url = config.config.chatgpt_base_url
  if (route.provider.label !== 'openai' || route.policy.restricted ||
    requirements?.allowedLoginMethods?.some(m => m !== 'api' && m !== 'chatgpt') ||
    Object.hasOwn(config.config.model_providers ?? {}, 'openai') ||
    Object.hasOwn(requirements?.modelProviders ?? {}, 'openai') ||
    (url != null && !/^https:\/\/chatgpt\.com\/backend-api\/?$/.test(url)))
    throw new RpcError('ROUTE_BLOCKED')

  // Retain only parsed data relevant to this route. Never cache full config
  // layers, credentials, other provider definitions or caller-owned objects.
  const { model_providers, ...settings } = config.config
  const { modelProviders, ...rules } = requirements ?? {}
  const selectedOrigins = Object.fromEntries(Object.entries(config.origins)
    .filter(([key]) => key === 'model_provider' || key === 'chatgpt_base_url'))
  return {
    config: { config: settings, origins: selectedOrigins },
    policy: { requirements: requirements && rules },
  }
}

export function checkAccount(raw: unknown) {
  const value = validate(account, raw)
  if (value.workspaceRouting && (!value.requiresOpenaiAuth || value.account?.type !== 'chatgpt'))
    throw new RpcError('CHATGPT_REQUIRED')
  return value
}

export function usageAccount(raw: unknown) {
  return validate(meter, raw).accountId
}

// Scope equality to one inspection, including its two child processes.
// Never persist a reusable identifier or publish the key or tag.
export function privateComparison() {
  const key = randomBytes(32)
  return (value: unknown) => createHmac('sha256', key).update(JSON.stringify(value)).digest('hex')
}

export function checkResponse(method: string, raw: unknown) {
  switch (method) {
    case 'initialize': validate(hello, raw); break
    case 'config/read': validate(effective, raw); break
    case 'configRequirements/read': validate(requirementsSchema, raw); break
    case 'account/read': {
      const value = checkAccount(raw)
      return value.requiresOpenaiAuth && value.account?.type === 'chatgpt'
    }
    case 'model/list': validate(catalog, raw); break
    case 'account/rateLimits/read': validate(meter, raw); break
    default: throw new RpcError('UNSUPPORTED_REQUEST')
  }
  return false
}
