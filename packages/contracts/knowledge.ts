import { z } from './schema.ts'

const key = z.uuid()
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const location = z.strictObject({
  path: z.string().min(1).max(1024),
  identity: z.string().regex(/^\d+:\d+:\d+$/),
})
export const registration = z.strictObject({
  root: location,
  managed: location.nullable(),
  token: key,
  connected: z.boolean(),
})
export type Registration = z.infer<typeof registration>
export const outlines = {
  Note: [],
  Profile: ['About', 'Preferences'],
  Goals: ['Outcome', 'Next step'],
  Routines: ['Schedule', 'Actions'],
  Overview: ['Objective', 'Constraints', 'Status'],
  Architecture: ['Components', 'Interfaces', 'Tradeoffs'],
  Requirements: ['Scope', 'Acceptance criteria'],
  Decision: ['Context', 'Decision', 'Consequences'],
  Milestone: ['Changes', 'Validation', 'Open work'],
  Audit: ['Evidence', 'Findings', 'Limitations'],
  Issue: ['Reproduction', 'Expected', 'Observed'],
  Handoff: ['Objective', 'Verified state', 'Next steps', 'Restrictions'],
  Daily: ['Today', 'Blockers'],
  Weekly: ['Progress', 'Next week'],
  Source: ['Reference', 'Excerpt'],
  Research: ['Question', 'Evidence'],
}
const category = z.enum(Object.keys(outlines) as [keyof typeof outlines, ...(keyof typeof outlines)[]])
const scope = { token: key, project: key.nullable() }
const ref = z.strictObject({ id: digest, revision: digest })
const content = z
  .string()
  .max(16384)
  .refine((s) => s.isWellFormed() && !s.includes('\0'))
const selection = {
  ...scope,
  notes: z.array(ref).min(1).max(20),
  purpose: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .regex(/^[^\r\n]+$/),
}
export const knowledgeRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({
    action: z.literal('connect'),
    path: location.shape.path,
    mode: z.enum(['initialize', 'external']),
  }),
  z.strictObject({ action: z.literal('disconnect'), token: key }),
  z.strictObject({
    action: z.literal('search'),
    ...scope,
    query: z.string().max(128),
    category: category.optional(),
    archive: z.boolean(),
    offset: z.int().min(0).max(1500),
  }),
  z.strictObject({ action: z.literal('open'), ...scope, id: digest }),
  z.strictObject({
    action: z.literal('create'),
    ...scope,
    title: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]+$/),
    category,
    tags: z
      .string()
      .max(200)
      .regex(/^[\p{L}\p{N}_ ,/-]*$/u),
    content,
  }),
  z.strictObject({ action: z.literal('save'), ...scope, ...ref.shape, content }),
  z.strictObject({ action: z.literal('archive'), ...scope, ...ref.shape, confirm: z.literal(true) }),
  z.strictObject({ action: z.literal('preview'), ...selection }),
  z.strictObject({ action: z.literal('export'), ...selection, at: z.iso.datetime(), seal: digest }),
])
export type KnowledgeRequest = z.infer<typeof knowledgeRequest>
const link = z.strictObject({ title: z.string(), id: digest })
const provenance = z.enum([
  'project',
  'personal',
  'undeclared',
  'foreign-project',
  'foreign-personal',
  'unsupported',
])
export type Provenance = z.infer<typeof provenance>
const hit = ref.extend({
  provenance,
  title: z.string(),
  category: z.string(),
  tags: z.string(),
  excerpt: z.string(),
  updated: z.number(),
  archived: z.boolean(),
  editable: z.boolean(),
  origin: z.string(),
  commit: z.string(),
  warning: z.string(),
})
export const knowledgeResult = z.strictObject({
  branch:z.string().nullable().optional(),
  vault: z.strictObject({ token: key, writable: z.boolean() }).nullable(),
  count: z.number().optional(),
  total: z.number().optional(),
  skipped: z.number().optional(),
  hits: z.array(hit).optional(),
  note: hit
    .extend({
      content: z.string(),
      links: z.array(link),
      backlinks: z.array(link),
      unresolved: z.array(z.string()),
    })
    .optional(),
  packet: z
    .strictObject({ markdown: z.string(), bytes: z.number(), at: z.string(), seal: digest })
    .optional(),
})
export type KnowledgeResult = z.infer<typeof knowledgeResult>
export type KnowledgeHit = z.infer<typeof hit>
export function eligible(hit: Pick<KnowledgeHit, 'archived' | 'provenance'>) {
  return (
    !hit.archived &&
    (hit.provenance === 'project' || hit.provenance === 'personal' || hit.provenance === 'undeclared')
  )
}
