import { z } from 'zod'

// Keep the browser's no-eval policy, including during schema initialization.
if (typeof window !== 'undefined') z.config({ jitless: true })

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
export const create = z.strictObject({ provider: local, requestId: id })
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
export const fault = z.strictObject({
  error: z.enum([
    'INVALID_INPUT',
    'ACCESS_DENIED',
    'NOT_FOUND',
    'DUPLICATE',
    'BUSY',
    'UNAVAILABLE',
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
