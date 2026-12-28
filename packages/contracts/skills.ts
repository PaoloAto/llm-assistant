import { z } from './schema.ts'

const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => s.isWellFormed() && !s.includes('\0'))
const unique = (items: unknown[]) => new Set(items).size === items.length
const key = text(32)
  .regex(/^[a-z][a-zA-Z0-9_]*$/)
  .refine((k) => !(k in Object.prototype) && k !== 'prototype')
const identifier = z.union([z.uuid(), z.string().regex(/^(SKILL|WORKFLOW)-\d{2}$/)])
const ref = z.strictObject({ id: identifier, version: z.int().min(1).max(1000) })
export const recipeRef = ref
export type RecipeRef = z.infer<typeof ref>
export const capability = z.enum([
  'Inference',
  'Repository reads',
  'Repository writes',
  'Shell',
  'Network',
  'Knowledge writes',
  'Git writes',
])
export const fieldKind = z.enum(['short', 'long', 'boolean', 'integer', 'choice', 'list'])
const field = z
  .strictObject({
    key,
    label: text(80),
    kind: fieldKind,
    required: z.boolean(),
    options: z.array(text(60)).max(12).refine(unique),
  })
  .refine((f) => (f.kind === 'choice' ? f.options.length >= 2 : f.options.length === 0))
export type Field = z.infer<typeof field>
const common = {
  name: text(80),
  description: text(400),
  category: text(40),
  scope: z.enum(['project', 'either', 'personal']),
}
export const skillSpec = z
  .strictObject({
    ...common,
    kind: z.literal('skill'),
    inputs: z.array(field).max(12),
    template: text(4096),
    future: z.array(capability).max(7).refine(unique),
    requiresNotes: z.boolean(),
  })
  .refine((s) => {
    const names = s.inputs.map((f) => f.key)
    const variables = [...s.template.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)]
    return (
      unique(names) &&
      variables.length <= 32 &&
      variables.every((m) => names.includes(String(m[1]))) &&
      !/[{}]/.test(s.template.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, ''))
    )
  })
export type Skill = z.infer<typeof skillSpec>
const step = z.strictObject({ key, skill: ref, review: z.literal(true), binding: z.literal('prompt') })
export const workflowSpec = z
  .strictObject({ ...common, kind: z.literal('workflow'), steps: z.array(step).min(1).max(12) })
  .refine((w) => unique(w.steps.map((s) => s.key)))
export const recipeSpec = z.discriminatedUnion('kind', [skillSpec, workflowSpec])
export type RecipeSpec = z.infer<typeof recipeSpec>
export const recipe = ref.extend({
  builtin: z.boolean(),
  spec: recipeSpec,
  archived: z.boolean(),
  favorite: z.boolean(),
})
export type Recipe = z.infer<typeof recipe>
export const sameRef = (a: RecipeRef, b: RecipeRef) => a.id === b.id && a.version === b.version
export function plan(item: Recipe, library: Recipe[]) {
  const spec = item.spec
  if (spec.kind === 'skill') return [item]
  return spec.steps.map((s) => library.find((x) => sameRef(x, s.skill))).filter((x): x is Recipe => !!x)
}
export const runStates = z.enum([
  'awaiting input',
  'preparing',
  'awaiting review',
  'completed',
  'cancelled',
  'interrupted',
  'failed',
])
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const source = z.strictObject({ id: digest, revision: digest })
const runId = z.uuid()
export const recordSchema = z.strictObject({
  runId,
  recipe: ref,
  project: z.uuid().nullable(),
  sources: z.array(source).max(20),
  state: runStates,
  started: z.iso.datetime(),
  updated: z.iso.datetime(),
  bytes: z.int().nonnegative(),
  steps: z
    .array(
      ref.extend({
        state: z.enum([
          'pending',
          'awaiting input',
          'preparing',
          'awaiting review',
          'completed',
          'cancelled',
          'failed',
          'interrupted',
        ]),
      }),
    )
    .min(1)
    .max(12),
  failure: z.enum(['validation', 'freshness', 'unavailable']).nullable(),
})
export type Rehearsal = z.infer<typeof recordSchema>
export const answer = z.strictObject({
  key,
  value: z.union([
    text(3000),
    z.boolean(),
    z.int().min(-1000000).max(1000000),
    z.array(text(240)).min(1).max(20),
  ]),
})
export type Answer = z.infer<typeof answer>
const transition = { runId, index: z.int().min(0).max(11) }
const token = z.uuid()
export const skillRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('library') }),
  z.strictObject({ action: z.literal('save'), base: ref.optional(), spec: recipeSpec }),
  z.strictObject({ action: z.literal('favorite'), id: identifier, value: z.boolean() }),
  z.strictObject({ action: z.literal('archive'), id: identifier, value: z.boolean() }),
  z.strictObject({
    action: z.literal('start'),
    requestId: token,
    recipe: ref,
    project: z.uuid().nullable(),
    purpose: text(300).regex(/^[^\r\n]+$/),
    selection: z
      .strictObject({
        token,
        notes: z
          .array(source)
          .min(1)
          .max(20)
          .refine((a) => unique(a.map((n) => n.id))),
      })
      .nullable(),
  }),
  z.strictObject({
    action: z.literal('prepare'),
    ...transition,
    answers: z
      .array(answer)
      .max(12)
      .refine((a) => unique(a.map((x) => x.key))),
  }),
  z.strictObject({ action: z.literal('review'), ...transition, seal: digest }),
  z.strictObject({ action: z.literal('cancel'), runId }),
  z.strictObject({ action: z.literal('export'), runId, seal: digest }),
])
export type SkillRequest = z.infer<typeof skillRequest>
export const prepared = z.strictObject({
  markdown: z.string().max(98304),
  seal: digest,
  bytes: z.int().min(1).max(98304),
})
export type Prepared = z.infer<typeof prepared>
export const skillResponse = z.strictObject({
  library: z.array(recipe).optional(),
  saved: ref.optional(),
  history: z.array(recordSchema).max(100).optional(),
  active: recordSchema.optional(),
  run: recordSchema.optional(),
  output: prepared.optional(),
})
export type SkillResponse = z.infer<typeof skillResponse>

export function validAnswers(skill: Skill, answers: Answer[]) {
  if (
    !unique(answers.map((a) => a.key)) ||
    answers.some((a) => !skill.inputs.some((f) => a.key === f.key))
  )
    return false
  return skill.inputs.every((f) => {
    const value = answers.find((a) => a.key === f.key)?.value
    if (value === undefined) return !f.required
    switch (f.kind) {
      case 'boolean':
        return typeof value === 'boolean'
      case 'integer':
        return typeof value === 'number'
      case 'choice':
        return typeof value === 'string' && f.options.includes(value)
      case 'list':
        return Array.isArray(value)
      case 'short':
        return typeof value === 'string' && value.length <= 240 && !/[\r\n]/.test(value)
      case 'long':
        return typeof value === 'string'
      default:
        return false
    }
  })
}
