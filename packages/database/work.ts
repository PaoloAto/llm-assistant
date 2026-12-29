import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  Problem,
  workItem,
  progress,
  moves,
  finished,
  locked,
  board,
  logEntry,
  recordSchema,
  plan,
  sameRef,
  type WorkItem,
  type WorkRequest,
  type Card,
  type Operation,
} from '@jarvis/contracts'
import type { Recipes } from './recipes.ts'
import { validateHistory, verifyReadiness } from './work-history.ts'

type Change = Extract<WorkRequest, { action: 'change' }>
const deny = (): never => {
  throw new Problem('INVALID_WORK')
}
const key = (project: string | null) => project ?? 'personal'
const dependencies = (item: WorkItem) => (item.fields.kind === 'task' ? item.fields.dependencies : [])
const membership = (item: WorkItem) => (item.fields.kind === 'task' ? item.fields.milestone : null)
const taskDone = (item?: WorkItem) => item?.status === 'Completed'
function graph(rows: WorkItem[]) {
  const index = new Map(rows.map((item) => [item.id, item]))
  const seen = new Set<string>(),
    active = new Set<string>()
  function visit(item: WorkItem) {
    if (seen.has(item.id)) return
    if (active.has(item.id)) throw new Problem('DEPENDENCY_CYCLE')
    active.add(item.id)
    const parent = membership(item)
    if (parent && index.get(parent)?.fields.kind !== 'milestone') deny()
    for (const id of dependencies(item)) {
      const other = index.get(id)
      if (!other || other.fields.kind !== 'task') return deny()
      if ((taskDone(item) || item.status === 'Awaiting review') && !taskDone(other)) deny()
      visit(other)
    }
    active.delete(item.id)
    seen.add(item.id)
  }
  for (const item of rows) visit(item)
  return index
}
function summarize(rows: WorkItem[]) {
  const index = graph(rows)
  const cards: Card[] = rows.map((item) => {
    const f = item.fields,
      blockers = dependencies(item).filter((x) => !taskDone(index.get(x)))
    return {
      id: item.id,
      title: f.kind === 'task' ? f.title : f.code + ' · ' + f.title,
      kind: f.kind,
      archived: item.archived,
      due: f.due,
      done: item.checks.filter(Boolean).length,
      total: item.checks.length,
      status: blockers.length && item.status !== 'Cancelled' ? 'Blocked' : item.status,
      blockers,
      independent: item.independent,
      milestone: membership(item),
      priority: f.kind === 'task' ? f.priority : null,
      assignment: f.kind === 'task' ? f.assignment : null,
      owner: f.kind === 'task' ? f.owner : '',
    }
  })
  const tasks = cards.filter((x) => x.kind === 'task')
  for (const card of cards)
    if (card.kind === 'milestone') card.progress = progress(tasks.filter((x) => x.milestone === card.id))
  return { cards, progress: progress(tasks) }
}
function transition(item: WorkItem, op: Operation, rows: WorkItem[], db: DatabaseSync) {
  const milestone = item.fields.kind === 'milestone'
  const members = rows.filter((x) => membership(x) === item.id)
  const children = members.filter((x) => x.status !== 'Cancelled')
  const ready = () => {
    if (
      !item.checks.every(Boolean) ||
      item.evidence === null ||
      (milestone && (!children.length || !children.every(taskDone)))
    )
      return false
    verifyReadiness(db, key(item.project), item, members)
    return true
  }
  if (op.type === 'archive') {
    if (
      item.archived === op.value ||
      (op.value && !finished(item.status) && item.status !== 'Cancelled')
    )
      deny()
    item.archived = op.value
    return op.value ? 'Archived' : 'Restored'
  }
  if (item.archived) deny()
  if (op.type === 'review') {
    if (item.status !== 'Awaiting review' || !ready()) deny()
    const choice = op.value.outcome
    item.independent = choice === 'Accept' && op.value.independent
    item.status =
      choice === 'Accept'
        ? milestone
          ? 'Accepted'
          : 'Completed'
        : choice === 'Reject'
          ? milestone
            ? 'Planning'
            : 'Backlog'
          : 'Changes requested'
    if (choice !== 'Accept') {
      item.evidence = null
      item.checks.fill(false)
    }
    return 'Review · ' + choice
  }
  if (op.type === 'move') {
    if (!moves(item).includes(op.status)) deny()
    if ((op.status === 'Awaiting review' || op.status === 'Delivered') && !ready())
      throw new Problem('NEEDS_PROOF')
    if (
      ['Ready', 'In progress', 'Awaiting review'].includes(op.status) &&
      dependencies(item).some((d) => !taskDone(rows.find((r) => r.id === d)))
    )
      deny()
    if (locked(item.status) && op.status !== 'Awaiting review') {
      item.evidence = null
      item.checks.fill(false)
    }
    const label = item.status + ' → ' + op.status
    item.independent = false
    item.status = op.status
    return label
  }
  if (locked(item.status)) deny()
  switch (op.type) {
    case 'create':
      return 'Created'
    case 'edit': {
      const before = item.fields
      if (op.fields.kind !== before.kind) deny()
      item.fields = op.fields
      item.evidence = null
      item.checks = op.fields.criteria.map(() => false)
      if (before.kind === 'task' && op.fields.kind === 'task') {
        const added = op.fields.dependencies.filter((x) => !before.dependencies.includes(x)).length
        const next = op.fields.dependencies
        const removed = before.dependencies.filter((x) => !next.includes(x)).length
        return (
          'Edited · ' +
          before.priority +
          ' → ' +
          op.fields.priority +
          ' · dependencies +' +
          added +
          ' / −' +
          removed
        )
      }
      return 'Edited'
    }
    case 'check':
      if (op.index >= item.checks.length) deny()
      item.checks[op.index] = op.done
      return 'Criterion ' + (op.index + 1) + (op.done ? ' checked' : ' cleared')
    case 'evidence':
      if (milestone && (!children.length || !children.every(taskDone))) throw new Problem('NEEDS_PROOF')
      return 'Evidence · ' + op.value.category
    case 'link':
      item.note = op.note
      return op.note ? 'Knowledge linked' : 'Knowledge unlinked'
    default:
      return deny()
  }
}

export class Work {
  private db: DatabaseSync
  private atomic: <T>(fn: () => T) => T
  private recipes: Recipes
  constructor(db: DatabaseSync, recipes: Recipes, atomic: <T>(fn: () => T) => T) {
    this.db = db
    this.recipes = recipes
    this.atomic = atomic
  }
  private rows(scope: string) {
    return this.db
      .prepare('SELECT id, milestone,doc FROM work WHERE scope=? ORDER BY rowid DESC LIMIT 601')
      .all(scope)
      .map((r) => {
        const item = workItem.parse(JSON.parse(String(r.doc)))
        if (key(item.project) !== scope || item.id !== r.id || membership(item) !== r.milestone) deny()
        return item
      })
  }
  validate() {
    for (const r of this.db.prepare('SELECT DISTINCT scope FROM work').iterate()) {
      const scope = String(r.scope),
        rows = this.rows(scope)
      if (rows.length > 600) deny()
      graph(rows)
      const links = this.db.prepare('SELECT item,blocker FROM edges WHERE scope=?').all(scope)
      const pairs = new Set(links.map((l) => l.item + '-' + l.blocker))
      for (const item of rows)
        for (const d of dependencies(item)) if (!pairs.delete(item.id + '-' + d)) deny()
      if (pairs.size) deny()
      validateHistory(this.db, scope, rows)
    }
  }
  revision(scope: string) {
    return Number(this.db.prepare('SELECT max(seq) n FROM activity WHERE scope=?').get(scope)?.n ?? 0)
  }
  read(req: Extract<WorkRequest, { action: 'read' }>) {
    const scope = key(req.project),
      rows = this.rows(scope)
    const detail = req.id ? (rows.find((r) => r.id === req.id) ?? deny()) : undefined
    const columns = req.id ? ',proof,decision' : ''
    const events = this.db
      .prepare(
        'SELECT seq,item,at,label' +
          columns +
          ' FROM activity WHERE scope=? AND seq<? ' +
          (req.id ? 'AND item=? ' : '') +
          'ORDER BY seq DESC LIMIT 20',
      )
      .all(scope, req.before ?? Number.MAX_SAFE_INTEGER, ...(req.id ? [req.id] : []))
    const activity = events.map((e) =>
      logEntry.parse({
        id: e.item,
        seq: e.seq,
        at: e.at,
        label: e.label,
        proof: e.proof ? JSON.parse(String(e.proof)) : undefined,
        decision: e.decision ? JSON.parse(String(e.decision)) : undefined,
      }),
    )
    return board.parse({
      project: req.project,
      revision: this.revision(scope),
      ...summarize(rows),
      detail,
      activity,
    })
  }
  private validateRefs(item: WorkItem, old?: WorkItem) {
    const f = item.fields
    if (f.kind !== 'task') return
    const previous = old?.fields.kind === 'task' ? old.fields : null
    if (f.recipe && (!previous?.recipe || !sameRef(f.recipe, previous.recipe))) {
      const ref = f.recipe,
        library = this.recipes.library()
      const target = library.find((x) => sameRef(x, ref)) ?? deny()
      const steps = plan(target, library)
      if (
        (target.spec.kind === 'workflow' && steps.length !== target.spec.steps.length) ||
        [target, ...steps].some(
          (x) =>
            x.archived ||
            (x.spec.scope !== 'either' && x.spec.scope !== (item.project ? 'project' : 'personal')),
        )
      )
        deny()
    }
    if (f.runId) {
      const row = this.db.prepare('SELECT summary FROM rehearsals WHERE runId=?').get(f.runId)
      const run = recordSchema.parse(JSON.parse(String(row?.summary ?? deny())))
      if (
        run.runId !== f.runId ||
        run.project !== item.project ||
        !f.recipe ||
        !sameRef(f.recipe, run.recipe)
      )
        deny()
    }
  }

  change(req: Change) {
    return this.atomic(() => {
      const { project, op } = req,
        scope = key(project)
      if (project && !this.db.prepare('SELECT 1 FROM projects WHERE id=? AND archived=0').get(project))
        deny()
      if (this.db.prepare('SELECT 1 FROM activity WHERE request=?').get(req.requestId))
        throw new Problem('DUPLICATE')
      if (this.revision(scope) !== req.revision) throw new Problem('STALE_WORK')
      const rows = this.rows(scope),
        now = new Date().toISOString()
      if (op.type === 'create' && rows.length >= 600) throw new Problem('WORK_LIMIT')
      const item: WorkItem =
        op.type === 'create'
          ? {
              id: randomUUID(),
              project,
              created: now,
              updated: now,
              fields: op.fields,
              revision: 0,
              status: op.fields.kind === 'task' ? 'Backlog' : 'Planning',
              archived: false,
              checks: op.fields.criteria.map(() => false),
              evidence: null,
              independent: false,
              note: null,
            }
          : (rows.find((x) => x.id === op.id) ?? deny())
      const old = structuredClone(item)
      if (op.type === 'create') rows.push(item)
      const label = transition(item, op, rows, this.db)
      const index = graph(rows)
      const f = item.fields
      if (
        f.kind === 'milestone' &&
        rows.some(
          (r) =>
            r.id !== item.id &&
            r.fields.kind === 'milestone' &&
            r.fields.code.toLowerCase() === f.code.toLowerCase(),
        )
      )
        deny()
      if (op.type === 'create' || op.type === 'edit') {
        this.validateRefs(item, op.type === 'create' ? undefined : old)
        if (
          dependencies(item).some(
            (id) =>
              (index.get(id)?.archived && !dependencies(old).includes(id)) ||
              (index.get(id)?.archived && op.type === 'create'),
          )
        )
          deny()
      }
      const reset: WorkItem[] = []
      if (op.type !== 'archive')
        for (const id of new Set([membership(old), membership(item)])) {
          if (!id) continue
          const parent = index.get(id) ?? deny()
          if (locked(parent.status) || parent.archived) deny()
          if (parent.evidence !== null || parent.checks.some(Boolean)) {
            parent.evidence = null
            parent.checks.fill(false)
            reset.push(parent)
          }
        }
      this.db
        .prepare(
          'INSERT INTO work(id,scope,milestone,doc) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET milestone=excluded.milestone',
        )
        .run(item.id, scope, membership(item), '{}')
      this.db.prepare('DELETE FROM edges WHERE scope=? AND item=?').run(scope, item.id)
      for (const dep of dependencies(item))
        this.db.prepare('INSERT INTO edges VALUES(?,?,?)').run(scope, item.id, dep)
      const seq = Number(
        this.db
          .prepare(
            'INSERT INTO activity(scope,item,request,at,label,proof,decision) VALUES(?,?,?,?,?,?,?)',
          )
          .run(
            scope,
            item.id,
            req.requestId,
            now,
            label,
            op.type === 'evidence' ? JSON.stringify(op.value) : null,
            op.type === 'review' ? JSON.stringify(op.value) : null,
          ).lastInsertRowid,
      )
      if (op.type === 'evidence') item.evidence = seq
      for (const changed of [item, ...reset]) {
        changed.updated = now
        changed.revision = seq
        this.db
          .prepare('UPDATE work SET doc=? WHERE id=?')
          .run(JSON.stringify(workItem.parse(changed)), changed.id)
      }
      return { id: item.id }
    })
  }
}
