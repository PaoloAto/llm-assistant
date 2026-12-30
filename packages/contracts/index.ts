import { z } from './schema.ts'
export * from './repository.ts'
export * from './work.ts'
export * from './readiness.ts'

export const id = z.uuid()
const time = z.iso.datetime()
export const empty = z.strictObject({})
export const params = z.strictObject({ id })
const local = z.literal('mock')
const prompt = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((s) => !s.includes('\0') && s.isWellFormed())
export const create = z.strictObject({
  provider: local,
  requestId: id,
  projectId: id.nullable().optional(),
})
export const send = z.strictObject({ requestId: id, content: prompt })
export const cancel = z.strictObject({ turnId: id })
const appearance = z.strictObject({
  theme: z.enum(['dark', 'light', 'system']),
  reducedMotion: z.boolean(),
  sidebarCollapsed: z.boolean(),
})
// Older clients update only the original pair. Omitted appearance fields are preserved.
export const preferences = appearance.partial().extend({ provider: local, enterToSend: z.boolean() })
export const settings = preferences.required().extend({ createdAt: time, updatedAt: time })
export const status = z.strictObject({
  app: z.literal('running'),
  storage: z.literal('connected'),
  schema: z.int().positive(),
})
const state = z.enum(['running', 'completed', 'cancelled', 'failed', 'interrupted'])
export const conversation = z.strictObject({
  id,
  projectId: id.nullable().optional(),
  title: z.string().min(1).max(100),
  provider: local,
  status: z.enum(['empty', ...state.options]),
  createdAt: time,
  updatedAt: time,
})
export const list = z.array(conversation)
export const turn = z.strictObject({
  id,
  conversationId: id,
  provider: local,
  status: state,
  startedAt: time,
  endedAt: time.nullable(),
  reason: z.enum(['user', 'simulation', 'shutdown', 'restart', 'internal']).nullable(),
})
export const message = z.strictObject({
  id,
  conversationId: id,
  turnId: id,
  role: z.enum(['assistant', 'user']),
  content: z.string().max(8192),
  sequence: z.int().positive(),
  state,
  createdAt: time,
})
export const history = z.strictObject({ conversation, messages: z.array(message), turns: z.array(turn) })
export type History = z.infer<typeof history>
export type Turn = z.infer<typeof turn>
export type Settings = z.infer<typeof settings>
export type Summary = z.infer<typeof conversation>

export const observation = z.strictObject({
  installed: z.enum(['detected', 'not detected', 'unknown']),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .nullable(),
  auth: z.enum(['chatgpt', 'amazonBedrock', 'gcp', 'apiKey', 'none', 'unknown']),
  plan: z.string().regex(/^[a-z0-9_]{1,48}$/),
  route: z.enum(['STANDARD_OPENAI', 'MANAGED_SELECTION', 'CUSTOM_PROVIDER', 'UNKNOWN']),
  models: z.int().nonnegative().nullable(),
  ordinaryUsage: z.boolean().nullable(),
  compatibility: z.literal('diagnostics').optional(),
  failure: z.enum(['validation', 'unsupported', 'route']).optional(),
  diagnostic: z.enum(['checking', 'available', 'partial', 'unavailable']),
})
export type Observation = z.infer<typeof observation>
export const providers = z.tuple([
  z.strictObject({
    id: local,
    name: z.literal('Mock'),
    execution: z.literal('enabled'),
    stream: z.literal(true),
    cancel: z.literal(true),
  }),
  z.strictObject({
    id: z.literal('codex'),
    name: z.literal('OpenAI Codex'),
    execution: z.literal('blocked'),
    billing: z.literal('unverified'),
    observation,
  }),
  z.strictObject({
    id: z.literal('google'),
    name: z.literal('Antigravity / Gemini'),
    execution: z.literal('planned'),
  }),
  z.strictObject({
    id: z.literal('claude'),
    name: z.literal('Claude'),
    execution: z.literal('planned'),
  }),
])
export type Providers = z.infer<typeof providers>
export const subscribe = z.strictObject({ type: z.literal('subscribe'), conversationId: id.nullable() })
const associated = { conversationId: id, turnId: id, messageId: id }
export const event = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tasks.changed') }),
  z.strictObject({ type: z.literal('projects.changed'), revision: z.int().nonnegative() }),
  z.strictObject({ type: z.literal('providers.changed') }),
  z.strictObject({ type: z.literal('subscribed'), conversationId: id.nullable() }),
  z.strictObject({ type: z.enum(['conversation.created', 'conversation.updated']), conversationId: id }),
  z.strictObject({
    type: z.enum([
      'turn.started',
      'turn.completed',
      'turn.failed',
      'turn.cancelled',
      'message.completed',
    ]),
    ...associated,
  }),
  z.strictObject({
    type: z.literal('message.delta'),
    ...associated,
    text: z.string().min(1).max(512),
    offset: z.int().nonnegative(),
  }),
])
export type Change = z.infer<typeof event>
export * from './knowledge.ts'
export * from './skills.ts'
export const fault = z.strictObject({
  error: z.enum([
    'INVALID_INPUT',
    'ACCESS_DENIED',
    'NOT_FOUND',
    'DUPLICATE',
    'BUSY',
    'UNAVAILABLE',
    'STALE_CONTEXT',
    'INVALID_RUN',
    'INVALID_WORK',
    'STALE_WORK',
    'DEPENDENCY_CYCLE',
    'NEEDS_PROOF',
    'WORK_LIMIT',
    'PREPARATION_LIMIT',
    'INELIGIBLE_SOURCE',
    'VAULT_CONFLICT',
    'NOTE_CONFLICT',
    'VAULT_LIMIT',
    'INVALID_PATH',
    'PATH_UNAVAILABLE',
    'STALE_PROJECT',
    'INTERNAL',
  ]),
})
export class Problem extends Error {
  declare message: z.infer<typeof fault>['error']
  constructor(code: z.infer<typeof fault>['error']) {
    super(code)
  }
}
export type Schema<T> = z.ZodType<T>

// Never interpret preferences as provider selection or permission.
export function privateText(s: string) {
  return /[\p{Cc}\p{Cf}]|:\/\/[^\s/]*@|\b(?:bearer\s|sk-[\w-]{12}|gh[pousr]_|github_pat_|glpat-|AIza[\w-]{20}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.|-----BEGIN .*PRIVATE KEY)|(?:authorization|password|token|secret|api[_-]?key)\s*[:=]/iu.test(
    s,
  )
}
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => s.isWellFormed() && !privateText(s))
// Public repository coordinates only. No credentials, query, fragments or local/file transports.
export const remote = text(400)
  .regex(/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[\w.-]+){2,}$/i)
  .refine((s) => URL.canParse(s) && !/\/\.{1,2}(?:\/|$)/.test(s))
export const projectInput = z.strictObject({
  name: text(80),
  path: text(1024),
  description: text(360).or(z.literal('')).default(''),
  kind: text(50).default('Software'),
  tags: z.array(text(32)).max(12).default([]),
  remote: remote.nullable().default(null),
  preferredProvider: z.enum(['mock', 'codex', 'google', 'claude']).nullable().default(null),
  preferredModel: text(90)
    .regex(/^[\w./-]+$/)
    .nullable()
    .default(null),
})
export const project = projectInput.extend({
  id,
  favorite: z.boolean(),
  archived: z.boolean(),
  createdAt: time,
  updatedAt: time,
  lastOpenedAt: time.nullable(),
})
const revision = z.int().nonnegative()
export const catalog = z.strictObject({
  revision,
  activeProjectId: id.nullable(),
  projects: z.array(project),
})
export const selectProject = z.strictObject({ projectId: id.nullable(), revision })
export const register = z.strictObject({ fields: projectInput, revision })
export const updateProject = z.union([
  register,
  z.strictObject({ favorite: z.boolean(), revision }),
  z.strictObject({ archived: z.boolean(), revision }),
])
export const removal = z.strictObject({ confirm: z.literal(true), revision })
export const inspection = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.enum(['clean', 'dirty']),
    refreshedAt: time,
    root: text(1024),
    branch: text(256).nullable(),
    commit: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .nullable(),
    summary: text(240).nullable(),
    remote: remote.nullable(),
    staged: z.int().nonnegative(),
    modified: z.int().nonnegative(),
    untracked: z.int().nonnegative(),
  }),
  z.strictObject({
    state: z.enum([
      'folder',
      'unavailable',
      'no-git',
      'timeout',
      'too-large',
      'failed',
      'restricted',
      'busy',
    ]),
    refreshedAt: time,
  }),
])
export type Project = z.infer<typeof project>
export type Catalog = z.infer<typeof catalog>
export type Inspection = z.infer<typeof inspection>
export type ProjectInput = z.infer<typeof projectInput>
export type Update = z.infer<typeof updateProject>
