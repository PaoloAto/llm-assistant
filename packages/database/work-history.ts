import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import {
  finished,
  id,
  locked,
  logEntry,
  moves,
  Problem,
  type WorkItem,
  type WorkStatus,
} from '@jarvis/contracts'

type Row = Record<string, SQLOutputValue>
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Problem('INVALID_WORK')
}
const payload = (stored: SQLOutputValue | undefined) =>
  stored === null ? undefined : JSON.parse(String(stored))
function entry(row: Row) {
  id.parse(row.request)
  const event = logEntry.parse({
    id: row.item,
    seq: row.seq,
    at: row.at,
    label: row.label,
    proof: payload(row.proof),
    decision: payload(row.decision),
  })
  requireValid(event.seq > 0 && event.label === row.label)
  return event
}

const criterion = /^Criterion ([1-9]|1[012]) (checked|cleared)$/
const edit =
  /^Edited · (Low|Normal|High|Urgent) → (Low|Normal|High|Urgent) · dependencies \+(?:[0-9]|1[0-9]|20) \/ −(?:[0-9]|1[0-9]|20)$/

// Schema 6 records transitions and criterion positions, not prior field snapshots.
// Reconstruct only the state that the original writer actually recorded.
class History {
  readonly item: WorkItem
  status: WorkStatus
  archived = false
  independent = false
  sequence = 0
  at = ''
  evidence = 0
  checks = new Map<number, number>()
  lastChange = 0
  possibleDeparture = 0
  constructor(item: WorkItem) {
    this.item = item
    this.status = item.fields.kind === 'task' ? 'Backlog' : 'Planning'
  }
  private reset() {
    this.checks.clear()
    this.evidence = 0
    this.independent = false
  }
  apply(event: ReturnType<typeof entry>) {
    const { label, seq, at, proof, decision } = event
    requireValid(seq > this.sequence && seq <= this.item.revision)
    const first = this.sequence === 0
    this.sequence = seq
    this.at = at
    if (label !== 'Archived' && label !== 'Restored') this.lastChange = seq
    if (first) {
      requireValid(label === 'Created' && at === this.item.created && !proof && !decision)
      return
    }
    requireValid(!this.archived || label === 'Restored')
    if (decision) {
      requireValid(
        !proof && this.status === 'Awaiting review' && label === 'Review · ' + decision.outcome,
      )
      const task = this.item.fields.kind === 'task'
      if (decision.outcome === 'Accept') {
        this.status = task ? 'Completed' : 'Accepted'
        this.independent = decision.independent
      } else {
        this.status =
          decision.outcome === 'Reject' ? (task ? 'Backlog' : 'Planning') : 'Changes requested'
        this.reset()
      }
      return
    }
    if (label === 'Archived' || label === 'Restored') {
      requireValid(
        !proof &&
          (finished(this.status) || this.status === 'Cancelled') &&
          this.archived === (label === 'Restored'),
      )
      this.archived = !this.archived
      return
    }
    const next = moves({ ...this.item, status: this.status }).find(
      (s) => label === this.status + ' → ' + s,
    )
    if (next) {
      requireValid(!proof)
      if (next === 'Awaiting review' || next === 'Delivered')
        requireValid(this.evidence && this.checks.size)
      else if (locked(this.status)) this.reset()
      this.status = next
      return
    }
    requireValid(!locked(this.status))
    if (proof) {
      requireValid(label === 'Evidence · ' + proof.category)
      this.evidence = seq
      return
    }
    const match = criterion.exec(label)
    if (match) {
      const index = Number(match[1]) - 1
      if (match[2] === 'checked') this.checks.set(index, seq)
      else this.checks.delete(index)
    } else if (this.item.fields.kind === 'task' ? edit.test(label) : label === 'Edited') this.reset()
    else requireValid(label === 'Knowledge linked' || label === 'Knowledge unlinked')
  }
  verify(children: WorkItem[], memberChange: number) {
    const item = this.item
    requireValid(
      this.sequence === item.revision &&
        this.at === item.updated &&
        this.status === item.status &&
        this.independent === item.independent &&
        this.archived === item.archived,
    )
    const milestone = item.fields.kind === 'milestone'
    // A child mutation clears a pending milestone without adding a parent event.
    // Departure edits did not record the old milestone. They can explain a missing
    // pending check or claim, never a positive check or a live evidence pointer.
    const cleared = (seq: number) =>
      !seq || seq <= memberChange || (milestone && seq < this.possibleDeparture)
    if (item.evidence === null) requireValid(cleared(this.evidence))
    else requireValid(this.evidence === item.evidence && this.evidence > memberChange)
    for (const index of this.checks.keys()) requireValid(index < item.checks.length)
    item.checks.forEach((checked, i) => {
      const seq = this.checks.get(i) ?? 0
      requireValid(checked ? seq > memberChange : cleared(seq))
    })
    if (finished(item.status) || item.status === 'Delivered' || item.status === 'Awaiting review') {
      requireValid(item.evidence !== null && item.checks.every(Boolean))
    }
    if (milestone && item.evidence !== null) {
      const relevant = children.filter((c) => c.status !== 'Cancelled')
      requireValid(relevant.length && relevant.every((c) => c.status === 'Completed'))
    }
  }
}

// One ordered cursor per scope. Keep only the current projection for each
// bounded work item. The UI history page size plays no role here.
export function validateHistory(db: DatabaseSync, scope: string, items: WorkItem[]) {
  const histories = new Map(items.map((item) => [item.id, new History(item)]))
  const byRevision = new Map<number, History[]>()
  for (const h of histories.values()) {
    if (h.item.fields.kind === 'milestone') {
      const group = byRevision.get(h.item.revision) ?? []
      group.push(h)
      byRevision.set(h.item.revision, group)
    }
  }
  const members = new Map<string, WorkItem[]>()
  for (const item of items) {
    if (item.fields.kind !== 'task' || !item.fields.milestone) continue
    const group = members.get(item.fields.milestone) ?? []
    group.push(item)
    members.set(item.fields.milestone, group)
  }
  // A task may have left after resetting its old milestone. An edit is the
  // only way membership could have changed since the reset.
  const edits = new Map<string, number>()
  if (byRevision.size) {
    for (const row of db
      .prepare(
        "SELECT item,max(seq) AS changed FROM activity WHERE scope=? AND label LIKE 'Edited %' GROUP BY item",
      )
      .iterate(scope)) {
      edits.set(String(row.item), Number(row.changed))
    }
  }
  let possibleDeparture = 0
  for (const row of db.prepare('SELECT * FROM activity WHERE scope=? ORDER BY seq').iterate(scope)) {
    const event = entry(row)
    const h = histories.get(event.id)
    requireValid(h)
    h.apply(event)
    const fields = h.item.fields
    const former = fields.kind === 'task' && event.seq <= (edits.get(event.id) ?? 0)
    if (former && h.lastChange === event.seq) possibleDeparture = event.seq
    h.possibleDeparture = possibleDeparture
    const parents = byRevision.get(event.seq) ?? []
    requireValid(parents.length <= (edit.test(event.label) ? 2 : 1))
    for (const parent of parents) {
      if (parent === h) continue
      requireValid(
        parent.sequence &&
          !locked(parent.status) &&
          fields.kind === 'task' &&
          (fields.milestone === parent.item.id || former) &&
          h.lastChange === event.seq,
      )
      requireValid(
        (parent.evidence || parent.checks.size) &&
          parent.item.evidence === null &&
          !parent.item.checks.some(Boolean),
      )
      parent.at = event.at
      parent.sequence = event.seq
      parent.possibleDeparture = event.seq
    }
  }
  for (const h of histories.values()) {
    const children = members.get(h.item.id) ?? []
    const change = children.reduce((max, c) => Math.max(max, histories.get(c.id)!.lastChange), 0)
    h.verify(children, change)
  }
}

// Recheck inside the write transaction. Scope and item are part of the
// indexed lookup. Only a proof in the current lifecycle can authorize review.
export function verifyReadiness(db: DatabaseSync, scope: string, item: WorkItem, children: WorkItem[]) {
  try {
    const history = new History(item)
    for (const row of db
      .prepare('SELECT * FROM activity WHERE scope=? AND item=? ORDER BY seq')
      .iterate(scope, item.id)) {
      history.apply(entry(row))
    }
    let change = 0
    if (item.fields.kind === 'milestone') {
      const latest = db.prepare(
        "SELECT seq FROM activity WHERE scope=? AND item=? AND label NOT IN ('Archived','Restored') ORDER BY seq DESC LIMIT 1",
      )
      for (const child of children) {
        const row = latest.get(scope, child.id)
        requireValid(row)
        change = Math.max(change, Number(row.seq))
      }
    }
    history.verify(children, change)
  } catch {
    throw new Problem('INVALID_WORK')
  }
}
