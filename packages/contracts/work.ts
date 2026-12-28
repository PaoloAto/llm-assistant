import { z } from './schema.ts'
import { recipeRef } from './skills.ts'

const id = z.uuid()
const date = z.iso.datetime()
const number = z.int().nonnegative()
const str = (limit: number, min = 0) =>
  z
    .string()
    .trim()
    .min(min)
    .max(limit)
    .refine((x) => x.isWellFormed() && !x.includes('\0'))
const unique = (a: unknown[]) => new Set(a).size === a.length
export const taskStates = z.enum([
  'Backlog',
  'Ready',
  'In progress',
  'Blocked',
  'Awaiting review',
  'Changes requested',
  'Completed',
  'Cancelled',
])
export const milestoneStates = z.enum([
  'Planning',
  'Delivered',
  'Awaiting review',
  'Changes requested',
  'Accepted',
  'Cancelled',
])
export const priority = z.enum(['Low', 'Normal', 'High', 'Urgent'])
export const assignee = z.enum(['Unassigned', 'Owner', 'Human', 'Codex', 'Antigravity', 'Claude'])
export const filters = z.strictObject({
  search: str(120),
  priority: priority.nullable(),
  assignment: assignee.nullable(),
  milestone: id.nullable(),
  archived: z.boolean(),
})
export const evidenceKinds = z.enum([
  'Implementation report',
  'Test result claim',
  'Commit reference',
  'Audit finding',
  'Owner note',
])
export const proof = z
  .strictObject({ category: evidenceKinds, summary: str(2000, 7) })
  .refine((x) =>
    x.category !== 'Commit reference'
      ? x.summary.length >= 10 && /\p{L}/u.test(x.summary)
      : /^[a-f0-9]{7,64}$/i.test(x.summary),
  )
export const decision = z
  .strictObject({
    outcome: z.enum(['Accept', 'Request changes', 'Reject']),
    reviewer: str(80, 2),
    independent: z.boolean(),
    candidate: str(100),
    baseline: str(100),
    findings: str(180),
    severity: z.enum(['None', 'Low', 'Medium', 'High', 'Critical']),
    summary: str(1500, 10).regex(/\p{L}/u),
    corrections: str(1000),
  })
  .refine((x) =>
    x.outcome === 'Accept' ? !x.corrections && x.severity === 'None' : x.corrections.length >= 5,
  )
const common = {
  title: str(120, 1),
  description: str(3000),
  due: z.iso.date().nullable(),
  criteria: z.array(str(180, 3)).min(1).max(12).refine(unique),
}
const taskFields = z.strictObject({
  ...common,
  kind: z.literal('task'),
  priority,
  assignment: assignee,
  owner: str(60),
  tests: str(800),
  milestone: id.nullable(),
  dependencies: z.array(id).max(20).refine(unique),
  recipe: recipeRef.nullable(),
  runId: id.nullable(),
})
const milestoneFields = z.strictObject({
  ...common,
  kind: z.literal('milestone'),
  code: str(24, 1).regex(/^[\w.-]+$/),
})
export const workFields = z.discriminatedUnion('kind', [taskFields, milestoneFields])
export type WorkFields = z.infer<typeof workFields>
const source = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
})
const status = z.union([taskStates, milestoneStates])
export type WorkStatus = z.infer<typeof status>
const scope = id.nullable()
export const workItem = z
  .strictObject({
    id,
    project: scope,
    created: date,
    updated: date,
    revision: number,
    fields: workFields,
    status,
    archived: z.boolean(),
    checks: z.array(z.boolean()).max(12),
    evidence: number.nullable(),
    independent: z.boolean(),
    note: source.nullable(),
  })
  .refine(
    (r) =>
      r.fields.criteria.length === r.checks.length &&
      (r.fields.kind === 'task' ? taskStates : milestoneStates).safeParse(r.status).success,
  )
export type WorkItem = z.infer<typeof workItem>
export const operation = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), fields: workFields }),
  z.strictObject({ type: z.literal('edit'), id, fields: workFields }),
  z.strictObject({ type: z.literal('move'), id, status }),
  z.strictObject({ type: z.literal('check'), id, index: z.int().min(0).max(11), done: z.boolean() }),
  z.strictObject({ type: z.literal('archive'), id, value: z.boolean() }),
  z.strictObject({ type: z.literal('evidence'), id, value: proof }),
  z.strictObject({ type: z.literal('review'), id, value: decision }),
  z.strictObject({ type: z.literal('link'), id, note: source.nullable() }),
])
export type Operation = z.infer<typeof operation>
export const workRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read'), project: scope, id: scope, before: number.optional() }),
  z.strictObject({
    action: z.literal('change'),
    project: scope,
    revision: number,
    requestId: id,
    op: operation,
  }),
  z.strictObject({ action: z.literal('verify'), project: scope, id, revision: number }),
])
export type WorkRequest = z.infer<typeof workRequest>
export const logEntry = z.strictObject({
  seq: number,
  id,
  at: date,
  label: str(300, 1),
  proof: proof.optional(),
  decision: decision.optional(),
})
export const progressSchema = z.strictObject({
  total: number,
  completed: number,
  ready: number,
  active: number,
  blocked: number,
  review: number,
  cancelled: number,
  percent: z.int().min(0).max(100).nullable(),
})
export type Progress = z.infer<typeof progressSchema>
export const card = z.strictObject({
  id,
  title: str(147, 1),
  kind: z.enum(['task', 'milestone']),
  status,
  archived: z.boolean(),
  due: z.iso.date().nullable(),
  done: number,
  total: number,
  blockers: z.array(id).max(20),
  milestone: scope,
  priority: priority.nullable(),
  assignment: assignee.nullable(),
  owner: str(60),
  progress: progressSchema.optional(),
  independent: z.boolean(),
})
export type Card = z.infer<typeof card>
export const board = z.strictObject({
  project: scope,
  revision: number,
  cards: z.array(card).max(600),
  progress: progressSchema,
  detail: workItem.optional(),
  activity: z.array(logEntry).max(20),
})
export type Board = z.infer<typeof board>
export const ack = z.strictObject({ id })
export const finished = (s: WorkStatus) => s === 'Completed' || s === 'Accepted'
export const locked = (s: WorkStatus) =>
  finished(s) || s === 'Cancelled' || s === 'Awaiting review' || s === 'Delivered'
export function moves(item: WorkItem): WorkStatus[] {
  const s = item.status
  if (item.fields.kind === 'milestone') {
    if (s === 'Planning' || s === 'Changes requested') return ['Delivered', 'Cancelled']
    if (s === 'Delivered') return ['Awaiting review', 'Planning']
    return ['Planning']
  }
  if (locked(s)) return ['Backlog']
  const targets: WorkStatus[] = ['Backlog', 'Ready', 'In progress', 'Blocked', 'Cancelled']
  if (s === 'In progress') targets.push('Awaiting review')
  return targets.filter((x) => x !== s)
}
export function progress(rows: Card[]): Progress {
  const count = (s: WorkStatus) => rows.filter((x) => x.status === s).length
  const cancelled = count('Cancelled'),
    completed = count('Completed'),
    denominator = rows.length - cancelled
  return {
    total: rows.length,
    completed,
    cancelled,
    ready: count('Ready'),
    active: count('In progress'),
    blocked: count('Blocked'),
    review: count('Awaiting review'),
    percent: denominator ? Math.floor((100 * completed) / denominator) : null,
  }
}
