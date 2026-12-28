import { createHmac, randomBytes } from 'node:crypto'
import { Problem, type KnowledgeRequest, type KnowledgeResult } from '@jarvis/contracts'
import type { Store } from '@jarvis/database'
import type { Inspections } from './inspection.ts'
import { connect, validate, folder, scan, writeNote, conflict, limit, readNote } from './vault.ts'
import { verify } from './workspace.ts'
import { describe, draft, assemble, search, detail } from './notes.ts'

export class Knowledge {
  private db: Store
  private inspections: Inspections
  private secret = randomBytes(32)
  private job?: Promise<KnowledgeResult>
  private stopped = false
  constructor(db: Store, inspections: Inspections) {
    this.db = db
    this.inspections = inspections
  }
  async close() {
    this.stopped = true
    await this.job?.catch(() => {})
  }
  async run(req: KnowledgeRequest, signal: AbortSignal) {
    if (this.job || this.stopped) throw new Problem('BUSY')
    this.job = this.perform(req, signal)
    try {
      return await this.job
    } catch (e) {
      if (e instanceof Problem) throw e
      throw new Problem('PATH_UNAVAILABLE')
    } finally {
      this.job = undefined
    }
  }
  private async perform(req: KnowledgeRequest, signal: AbortSignal): Promise<KnowledgeResult> {
    const v = this.db.vault()
    const available = v?.connected ? { token: v.token, writable: !!v.managed } : null
    const catalog = this.db.catalog()
    const check = () => {
      if (this.stopped || signal.aborted) throw new Problem('UNAVAILABLE')
    }
    if (req.action === 'status') return { vault: available }
    if (req.action === 'connect') {
      if (available) throw new Problem('VAULT_CONFLICT')
      const next = await connect(req.path, req.mode === 'initialize', v)
      check()
      this.db.recordVault(next)
      return { vault: { token: next.token, writable: !!next.managed } }
    }
    if (!v || !available || req.token !== available.token) throw new Problem('VAULT_CONFLICT')
    if (req.action === 'disconnect') {
      this.db.recordVault({ ...v, connected: false })
      return { vault: null }
    }
    const project = catalog.projects.find((p) => p.id === req.project)
    if (req.project && (!project || project.archived)) throw new Problem('STALE_PROJECT')
    const guard = async () => {
      await validate(v)
      check()
      if (this.db.catalog().revision !== catalog.revision) throw new Problem('STALE_PROJECT')
    }
    const dir = await folder(v, req.project, req.action === 'create')
    const observation = project ? await this.inspections.read(project.id, undefined, signal) : null
    const head = observation && 'commit' in observation ? observation.commit || '' : ''
    const scope = JSON.stringify([v.token, req.project, dir?.identity])
    const { files, skipped } = dir ? await scan(dir, check) : { files: [], skipped: 0 }
    await guard()
    const owner = JSON.stringify([v.managed?.identity, dir?.identity, req.project])
    const owned = v.managed ? this.db.owned(owner) : new Set<string>()
    const rows = files.map((file) => describe(file, scope, owned.has(file.name), head))
    const result = { vault: available, count: rows.length, skipped }
    if (req.action === 'search') return { ...result, ...search(rows, req) }
    if (!dir) throw conflict()
    function find(id: string, revision?: string) {
      const row = rows.find((r) => r.hit.id === id)
      if (!row || (revision && revision !== row.hit.revision)) throw conflict()
      return row
    }
    if (req.action === 'preview' || req.action === 'export') {
      if (
        project &&
        (!observation ||
          !('state' in observation) ||
          !['clean', 'dirty', 'folder'].includes(observation.state))
      )
        throw new Problem('PATH_UNAVAILABLE')
      const selected = req.notes.map((n) => find(n.id, n.revision))
      if (
        new Set(selected).size !== selected.length ||
        selected.some((r) => r.hit.archived || r.hit.warning === 'Unsupported properties')
      )
        throw conflict()
      for (const row of selected) {
        await verify(dir)
        if ((await readNote(dir, row.file.name)).revision !== row.hit.revision) throw conflict()
      }
      await guard()
      const packet = assemble(
        selected,
        req.purpose,
        project ? project.name + ' (' + project.id + ')' : 'Personal',
        head,
        req.action === 'preview' ? new Date().toISOString() : req.at,
      )
      const seal = createHmac('sha256', this.secret)
        .update(JSON.stringify([scope, req.purpose, packet]))
        .digest('hex')
      if (req.action === 'export' && req.seal !== seal) throw conflict()
      return { ...result, packet: { ...packet, seal } }
    }
    if (req.action === 'open') return { ...result, note: detail(find(req.id), rows) }
    if (!v.managed) throw new Problem('ACCESS_DENIED')
    const previous = req.action === 'create' ? undefined : find(req.id, req.revision)
    if (previous && (!previous.hit.editable || previous.hit.archived)) throw conflict()
    const old = previous?.file.content || ''
    const newline = old.includes('\r\n') ? '\r\n' : '\n'
    let content: string
    if (req.action === 'create') content = draft(req, head)
    else if (req.action === 'archive') {
      content = old.replace(/^archived: false\r?$/m, 'archived: true' + (newline === '\r\n' ? '\r' : ''))
      if (
        content === old ||
        !previous ||
        !describe({ ...previous.file, content }, scope, true, head).hit.archived
      )
        throw conflict()
    } else {
      const header = old.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0]
      if (!header) throw conflict()
      content = header + (header.endsWith('\n') ? '' : newline) + req.content.replace(/\r?\n/g, newline)
    }
    if (
      (!previous && files.length >= 1500) ||
      files.reduce((sum, f) => sum + Buffer.byteLength(f.content), 0) -
        Buffer.byteLength(old) +
        Buffer.byteLength(content) >
        8388608
    )
      throw limit()
    const saved = await writeNote(dir, content, guard, previous?.file)
    await guard()
    if (!previous) this.db.track(owner, saved.name)
    const next = describe(saved, scope, true, head)
    const current = rows.filter((row) => row !== previous).concat(next)
    return { ...result, count: current.length, note: detail(next, current) }
  }
}
