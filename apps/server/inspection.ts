import { panel, Problem, type Panel, type PanelRequest, type Inspection } from '@jarvis/contracts'
import type { Store } from '@jarvis/database'
import { inspect, withRepository, Stop } from './repository.ts'
import { Structure } from './structure.ts'
import { branches, history } from './history.ts'
import { changePanel } from './changes.ts'

export class Inspections {
  private tree = new Structure()
  private jobs = new Map<AbortController, Promise<unknown>>()
  private store: Store
  constructor(store: Store) {
    this.store = store
  }
  invalidate() {
    this.tree.clear()
    for (const job of this.jobs.keys()) job.abort()
  }
  async close() {
    this.invalidate()
    await Promise.allSettled(this.jobs.values())
  }
  async read(
    key: string,
    req: PanelRequest | undefined,
    connection: AbortSignal,
  ): Promise<Panel | Inspection> {
    const { projects, revision } = this.store.catalog()
    const record = projects.find((p) => p.id === key && !p.archived)
    if (!record) throw new Problem('NOT_FOUND')
    if (req && req.revision !== revision) return { view: 'notice', reason: 'stale' }
    const refreshedAt = new Date().toISOString()
    if (this.jobs.size >= 2)
      return req ? { view: 'notice', reason: 'busy' } : { state: 'busy', refreshedAt }
    const job = new AbortController()
    const signal = AbortSignal.any([connection, job.signal, AbortSignal.timeout(6800)])
    const guard = { signal, current: () => !signal.aborted, excluded: projects.map((p) => p.path) }
    const allowed = projects
      .filter((p) => !p.archived)
      .map((p) => ({ path: p.path, identity: this.store.project(p.id).identity }))
    const { identity } = this.store.project(key)
    const root = { path: record.path, identity }
    const scope = JSON.stringify([key, revision, identity])
    const operation = async () => {
      if (!req) return inspect(root, allowed, guard)
      if (req.view === 'structure') return this.tree.expand(root, scope, signal, req.folder)
      return withRepository(root, allowed, guard, async (s) => {
        if (req.view === 'history') return history(s)
        if (req.view === 'branches') return branches(s)
        return changePanel(s, scope, req)
      })
    }
    const pending = operation()
    this.jobs.set(job, pending)
    try {
      const result = await pending
      if (signal.aborted || this.store.catalog().revision !== revision)
        return req ? { view: 'notice', reason: 'stale' } : { state: 'unavailable', refreshedAt }
      return req ? panel.parse(result) : result
    } catch (e) {
      const reason = e instanceof Stop ? e.message : e instanceof Problem ? 'unavailable' : 'failed'
      return req
        ? { view: 'notice', reason: job.signal.aborted ? 'stale' : reason }
        : { state: reason, refreshedAt }
    } finally {
      this.jobs.delete(job)
    }
  }
}
