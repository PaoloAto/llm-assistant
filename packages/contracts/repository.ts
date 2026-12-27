import { z } from './schema.ts'

const revision = z.int().nonnegative()
const handle = z.string().regex(/^[a-f0-9]{64}$/)
const oid = z.string().regex(/^[a-f0-9]{40}$/)
const label = z
  .string()
  .min(1)
  .max(512)
  .refine((s) => s.isWellFormed() && !/[\p{Cc}\p{Cf}]/u.test(s))
const side = z.enum(['staged', 'working'])
export const panelRequest = z.discriminatedUnion('view', [
  z.strictObject({ view: z.enum(['changes', 'history', 'branches']), revision }),
  z.strictObject({ view: z.literal('diff'), revision, selection: handle, side }),
  z.strictObject({ view: z.literal('structure'), revision, folder: handle.optional() }),
])
export type PanelRequest = z.infer<typeof panelRequest>
const changeKind = z
  .enum(['added', 'modified', 'deleted', 'untracked', 'conflict', 'unsupported'])
  .nullable()
const change = z.strictObject({
  name: label,
  index: changeKind,
  worktree: changeKind,
  selection: handle.nullable(),
})
const commit = z.strictObject({
  oid,
  subject: label.nullable(),
  time: z.iso.datetime(),
  parents: z.array(oid).max(16),
})
const branch = z.strictObject({
  name: label,
  oid,
  current: z.boolean(),
  time: z.iso.datetime(),
})
const entry = z.strictObject({
  name: label,
  type: z.enum(['file', 'directory']),
  hint: label.nullable(),
  folder: handle.nullable(),
})
const truncated = z.boolean()
export const panel = z.discriminatedUnion('view', [
  z.strictObject({ view: z.literal('changes'), rows: z.array(change).max(100), truncated }),
  z.strictObject({ view: z.literal('history'), rows: z.array(commit).max(20), truncated }),
  z.strictObject({
    view: z.literal('branches'),
    rows: z.array(branch).max(60),
    truncated,
    head: label.nullable(),
    tip: oid.nullable(),
  }),
  z.strictObject({
    view: z.literal('diff'),
    name: label,
    side,
    lines: z.array(z.string().max(4096)).max(240),
    truncated,
    binary: z.boolean(),
  }),
  z.strictObject({
    view: z.literal('structure'),
    rows: z.array(entry).max(80),
    truncated,
    omitted: z.boolean(),
  }),
  z.strictObject({
    view: z.literal('notice'),
    reason: z.enum([
      'unavailable',
      'timeout',
      'busy',
      'restricted',
      'failed',
      'too-large',
      'stale',
      'folder',
      'no-git',
    ]),
  }),
])
export type Panel = z.infer<typeof panel>
export type Result<V extends Panel['view']> = Extract<Panel, { view: V }>
