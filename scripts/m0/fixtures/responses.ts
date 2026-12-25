import { model } from '../experiment-policy.ts'

export const fixture = { userId: 'fixture-user', workspace: 'fixture-workspace',
  meters: { model, required: ['fixture-meter'], unrelated: [] },
  plan: 'fixture-plan', endpoint: 'https://chatgpt.com/fixture' }

export function responses() {
  return {
    'config/read': {
      config: { model_provider: 'openai', model, model_reasoning_effort: 'low', service_tier: null,
        chatgpt_base_url: fixture.endpoint, sandbox_mode: 'read-only',
        approval_policy: 'on-request', approvals_reviewer: 'user', web_search: 'disabled',
        features: { shell_tool: false, unified_exec: false, apps: false, hooks: false, plugins: false,
          image_generation: false, memories: false, multi_agent_v2: false, computer_use: false, in_app_browser: false, view_image: false,
          external_agent_memory_import: false, skill_mcp_dependency_install: false, sleep_tool: false },
        project_doc_max_bytes: 0, instructions: null, developer_instructions: null, mcp_servers: {},
      }, origins: { model_provider: { name: { type: 'user' } } },
    },
    'configRequirements/read': { requirements: null },
    'account/read': { requiresOpenaiAuth: true, userId: fixture.userId,
      account: { type: 'chatgpt', email: null, workspaceName: fixture.workspace, planType: fixture.plan } },
    'model/list': { data: [{ id: model, model, hidden: false, isDefault: true,
      displayName: 'Fixture', inputModalities: ['text'], defaultServiceTier: null, serviceTiers: [],
      defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }], nextCursor: null },
    'account/rateLimits/read': { ordinaryUsageAllowed: true,
      rateLimits: { limitId: 'fixture-meter', primary: { usedPercent: 1 }, rateLimitReachedType: null, spendControlReached: false,
        credits: { hasCredits: false, unlimited: false } } },
  }
}
