import { z } from './schema.ts'
import { id } from './index.ts'

// Internal fixture profile only. Version refers to documentation, never a detected build.
export const googleProfile = z.strictObject({
  route: z.literal('antigravity-headless'),
  version: z.literal('1.5.30'),
  capabilities: z.strictObject({
    conversationOnly: z.literal(true),
    stream: z.literal(true),
    resume: z.boolean(),
    cancellation: z.literal('terminal-report'),
  }),
  model: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  conversationId: id,
  turnId: id,
  messageId: id,
})
export type GoogleProfile = z.infer<typeof googleProfile>

const count = z.int().nonnegative()
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const duration = z.number().min(0).max(Number.MAX_SAFE_INTEGER)
const content = z
  .string()
  .max(8192)
  .refine((value) => value.isWellFormed() && !value.includes('\0'))
const usage = z.strictObject({
  input_tokens: count.optional(),
  output_tokens: count.optional(),
  thinking_tokens: count.optional(),
  cache_read_tokens: count.optional(),
  total_tokens: count.optional(),
})
export type Tokens = z.infer<typeof usage>
export type UsageObservation =
  | { scope: 'step'; index: number; counters: Tokens }
  | { scope: 'turn' | 'session' | 'unknown'; counters: Tokens }

export const googleRecord = z.discriminatedUnion('event', [
  z.strictObject({
    event: z.literal('init'),
    conversation_id: identifier,
    init: z.strictObject({
      cwd: z.string().min(1).max(1024),
      tools: z.array(identifier).max(128),
      permission_mode: z.string().max(64),
      model: googleProfile.shape.model.optional(),
    }),
  }),
  z.strictObject({
    event: z.literal('step_update'),
    step_update: z.strictObject({
      conversation_id: identifier,
      step_index: count,
      step_type: z.enum(['user_input', 'agent_response', 'checkpoint']),
      state: z.enum(['ACTIVE', 'DONE']),
      text_delta: content.optional(),
      duration_seconds: duration.optional(),
      usage: usage.optional(),
    }),
  }),
  z.strictObject({
    event: z.literal('result'),
    result: z.strictObject({
      conversation_id: identifier,
      status: z.enum(['SUCCESS', 'ERROR', 'CANCELED', 'INTERRUPTED', 'INVALID', 'WAITING', 'RUNNING']),
      response: content.optional(),
      error: z.string().max(4096).optional(),
      duration_seconds: duration.optional(),
      num_turns: count,
      usage: usage.optional(),
    }),
  }),
])
export type GoogleRecord = z.infer<typeof googleRecord>
