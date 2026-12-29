import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  Problem,
  registration,
  type Registration,
  settings,
  preferences,
  list,
  history,
  turn,
  id,
  create,
  send,
  conversation,
  type Turn,
  catalog,
  project,
  projectInput,
  updateProject,
  type Update,
  type ProjectInput,
} from '@jarvis/contracts'
import { migrate } from './schema.ts'
import { Recipes } from './recipes.ts'
import { Work } from './work.ts'
export { storage, version } from './schema.ts'

const now = () => new Date().toISOString()
const columns = 'id,title,provider,status,createdAt,updatedAt,projectId'
const turnColumns = 'id,conversationId,provider,status,startedAt,endedAt,reason'
export class Store {
  private db: DatabaseSync
  readonly recipes: Recipes
  readonly work: Work
  readonly migrated: boolean
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.recipes = new Recipes(this.db, (fn) => this.atomic(fn))
    this.work = new Work(this.db, this.recipes, (fn) => this.atomic(fn))
    try {
      // Keep the write lock between transactions. A second server cannot recover a live turn.
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA locking_mode=EXCLUSIVE')
      this.migrated = this.atomic(() => {
        const created = migrate(this.db)
        this.recipes.recover()
        try {
          this.work.validate()
        } catch {
          throw new Error('Invalid work history')
        }
        this.vault()
        this.settings()
        this.catalog()
        for (const row of this.list()) {
          const h = this.history(row.id)
          const last = h.turns.at(-1)
          if (h.messages.length !== 2 * h.turns.length || row.status !== (last?.status ?? 'empty'))
            throw Error('Invalid history')
          for (const [i, t] of h.turns.entries()) {
            const u = h.messages[i * 2],
              a = h.messages[i * 2 + 1]
            if (
              !u ||
              !a ||
              u.sequence !== i * 2 + 1 ||
              a.sequence !== i * 2 + 2 ||
              u.turnId !== t.id ||
              a.turnId !== t.id ||
              u.role !== 'user' ||
              a.role !== 'assistant' ||
              !u.content.trim() ||
              u.state !== 'completed' ||
              a.state !== t.status ||
              (t.status === 'running') !== (t.endedAt === null) ||
              (t.status === 'running' && last?.id !== t.id) ||
              (t.status === 'completed' && !a.content)
            )
              throw Error('Inconsistent history')
          }
          if (last?.status === 'running') this.settle(row.id, last.id, 'interrupted', 'restart')
        }
        return created
      })
    } catch (e) {
      this.close()
      throw e
    }
  }
  private atomic<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }
  close() {
    this.db.close()
  }
  settings() {
    const row = this.db
      .prepare(
        'SELECT provider,enterToSend,theme,reducedMotion,sidebarCollapsed,createdAt,updatedAt FROM settings',
      )
      .get()
    if (!row) throw Error('Missing settings')
    function flag(value: unknown) {
      if (value !== 0 && value !== 1) throw Error('Invalid setting')
      return value === 1
    }
    return settings.parse({
      ...row,
      enterToSend: flag(row.enterToSend),
      reducedMotion: flag(row.reducedMotion),
      sidebarCollapsed: flag(row.sidebarCollapsed),
    })
  }
  save(input: unknown) {
    const data = preferences.parse(input)
    return this.atomic(() => {
      const next = settings.parse({ ...this.settings(), ...data, updatedAt: now() })
      this.db
        .prepare(
          'UPDATE settings SET enterToSend=?, theme=?, reducedMotion=?, sidebarCollapsed=?, updatedAt=? WHERE singleton=1',
        )
        .run(+next.enterToSend, next.theme, +next.reducedMotion, +next.sidebarCollapsed, next.updatedAt)
      return this.settings()
    })
  }
  vault() {
    const row = this.db.prepare('SELECT registration FROM vault').get()
    return row ? registration.parse(JSON.parse(String(row.registration))) : null
  }
  recordVault(value: Registration) {
    this.db
      .prepare('INSERT OR REPLACE INTO vault VALUES(1,?)')
      .run(JSON.stringify(registration.parse(value)))
  }
  owned(folder: string) {
    return new Set(
      this.db
        .prepare('SELECT name FROM managed_notes WHERE folder=?')
        .all(folder)
        .map((row) => String(row.name)),
    )
  }
  track(folder: string, name: string) {
    this.db.prepare('INSERT INTO managed_notes VALUES(?,?)').run(folder, name)
  }
  active() {
    return id
      .nullable()
      .parse(this.db.prepare('SELECT activeProjectId FROM settings').get()?.activeProjectId)
  }
  project(key: string) {
    const row = this.db.prepare('SELECT * FROM projects WHERE id=?').get(id.parse(key))
    if (!row) throw new Problem('NOT_FOUND')
    const { metadata, identity, ...rest } = row
    if (typeof metadata !== 'string' || typeof identity !== 'string' || !/^\d+:\d+:\d+$/.test(identity))
      throw Error('Invalid project')
    const fields = projectInput.parse({ ...JSON.parse(metadata), path: row.path })
    return {
      record: project.parse({
        ...fields,
        ...rest,
        favorite: row.favorite === 1,
        archived: row.archived === 1,
      }),
      identity,
    }
  }
  catalog() {
    const rows = this.db.prepare('SELECT id FROM projects ORDER BY rowid DESC').all()
    const projects = rows.map((row) => this.project(String(row.id)).record)
    const activeProjectId = this.active()
    if (activeProjectId && !projects.some((p) => p.id === activeProjectId && !p.archived))
      throw Error('Invalid active project')
    return catalog.parse({
      projects,
      activeProjectId,
      revision: this.db.prepare('SELECT revision FROM settings').get()?.revision,
    })
  }
  private change(revision: number, fn: () => void) {
    return this.atomic(() => {
      if (
        !this.db.prepare('UPDATE settings SET revision=revision+1 WHERE revision=?').run(revision)
          .changes
      )
        throw new Problem('STALE_PROJECT')
      fn()
      return this.catalog()
    })
  }
  select(key: string | null, revision: number) {
    return this.change(revision, () => {
      if (key !== null) {
        if (this.project(key).record.archived) throw new Problem('NOT_FOUND')
        this.db.prepare('UPDATE projects SET lastOpenedAt=? WHERE id=?').run(now(), key)
      }
      this.db.prepare('UPDATE settings SET activeProjectId=?').run(key)
    })
  }
  private writeProject(key: string, fields: ProjectInput, identity: string, fresh: boolean) {
    const { path, ...metadata } = projectInput.parse(fields)
    const equivalent = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s)
    for (const row of this.db.prepare('SELECT path,identity FROM projects WHERE id<>?').all(key))
      if (row.identity === identity || equivalent(String(row.path)) === equivalent(path))
        throw new Problem('DUPLICATE')
    const at = now()
    if (fresh)
      this.db
        .prepare('INSERT INTO projects VALUES(?,?,?,?,0,0,?,?,NULL)')
        .run(key, path, identity, JSON.stringify(metadata), at, at)
    else
      this.db
        .prepare('UPDATE projects SET path=?,identity=?,metadata=?,updatedAt=? WHERE id=?')
        .run(path, identity, JSON.stringify(metadata), at, key)
  }
  register(fields: ProjectInput, identity: string, revision: number) {
    return this.change(revision, () => this.writeProject(randomUUID(), fields, identity, true))
  }
  update(key: string, input: Update, identity?: string) {
    const data = updateProject.parse(input)
    return this.change(data.revision, () => {
      this.project(key)
      if ('fields' in data) {
        if (!identity) throw new Problem('INVALID_PATH')
        this.writeProject(key, data.fields, identity, false)
      } else if ('favorite' in data) {
        this.db
          .prepare('UPDATE projects SET favorite=?,updatedAt=? WHERE id=?')
          .run(+data.favorite, now(), key)
      } else {
        if (data.archived) this.detach(key)
        this.db
          .prepare('UPDATE projects SET archived=?,updatedAt=? WHERE id=?')
          .run(+data.archived, now(), key)
      }
    })
  }
  private detach(key: string) {
    if (this.db.prepare("SELECT 1 FROM conversations WHERE projectId=? AND status='running'").get(key))
      throw new Problem('BUSY')
    this.db.prepare('UPDATE settings SET activeProjectId=NULL WHERE activeProjectId=?').run(key)
  }
  remove(key: string, revision: number) {
    return this.change(revision, () => {
      this.project(key)
      this.detach(key)
      this.db.prepare('DELETE FROM projects WHERE id=?').run(key)
    })
  }
  list(scope?: string | null) {
    return list.parse(
      this.db
        .prepare(
          'SELECT ' +
            columns +
            ' FROM conversations ' +
            (scope === undefined ? '' : 'WHERE projectId IS ? ') +
            'ORDER BY updatedAt DESC,rowid DESC',
        )
        .all(...(scope === undefined ? [] : [scope])),
    )
  }
  get(key: string) {
    const row = this.db
      .prepare('SELECT ' + columns + ' FROM conversations WHERE id=?')
      .get(id.parse(key))
    if (!row) throw new Problem('NOT_FOUND')
    return conversation.parse(row)
  }
  history(key: string) {
    return history.parse({
      conversation: this.get(key),
      messages: this.db
        .prepare('SELECT * FROM messages WHERE conversationId=? ORDER BY sequence')
        .all(key),
      turns: this.db
        .prepare('SELECT ' + turnColumns + ' FROM turns WHERE conversationId=? ORDER BY rowid')
        .all(key),
    })
  }
  private unique(requestId: string) {
    if (
      this.db
        .prepare(
          'SELECT 1 FROM conversations WHERE requestId=? UNION ALL SELECT 1 FROM turns WHERE requestId=?',
        )
        .get(requestId, requestId)
    )
      throw new Problem('DUPLICATE')
  }
  create(input: unknown) {
    const { requestId, provider, projectId = null } = create.parse(input)
    return this.atomic(() => {
      if (projectId !== this.active()) throw new Problem('STALE_PROJECT')
      this.unique(requestId)
      const key = randomUUID(),
        at = now()
      this.db
        .prepare("INSERT INTO conversations VALUES(?,?,'New conversation',?,'empty',?,?,?)")
        .run(key, requestId, provider, at, at, projectId)
      return this.get(key)
    })
  }
  begin(key: string, input: unknown) {
    const { content, requestId } = send.parse(input)
    return this.atomic(() => {
      this.unique(requestId)
      const row = this.get(key)
      if (row.projectId !== this.active()) throw new Problem('STALE_PROJECT')
      if (row.status === 'running') throw new Problem('BUSY')
      const at = now(),
        tid = randomUUID(),
        messageId = randomUUID()
      this.db
        .prepare("INSERT INTO turns VALUES(?,?,?,?,'running',?,NULL,NULL)")
        .run(tid, requestId, row.provider, key, at)
      const n = Number(
        this.db.prepare('SELECT count(*) AS n FROM messages WHERE conversationId=?').get(key)?.n,
      )
      const insert = this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?)')
      insert.run(randomUUID(), key, tid, 'user', content, n + 1, 'completed', at)
      insert.run(messageId, key, tid, 'assistant', '', n + 2, 'running', at)
      const title = n ? row.title : Array.from(content.replace(/\s+/g, ' ')).slice(0, 48).join('')
      this.db
        .prepare("UPDATE conversations SET title=?,status='running',updatedAt=? WHERE id=?")
        .run(title, at, key)
      return { conversationId: key, turnId: tid, messageId }
    })
  }
  append(key: string, tid: string, text: string) {
    if (!text || text.length > 512 || text.includes('\0') || !text.isWellFormed())
      throw new Problem('INVALID_INPUT')
    const result = this.db
      .prepare(
        "UPDATE messages SET content=content||? WHERE turnId=? AND conversationId=? AND state='running'",
      )
      .run(text, id.parse(tid), id.parse(key))
    if (result.changes !== 1) throw new Problem('BUSY')
  }
  finish(key: string, tid: string, state: Exclude<Turn['status'], 'running'>, reason: Turn['reason']) {
    return this.atomic(() => this.settle(key, tid, state, reason))
  }
  private settle(
    key: string,
    tid: string,
    state: Exclude<Turn['status'], 'running'>,
    reason: Turn['reason'],
  ) {
    const at = now()
    const row = this.db
      .prepare(
        "UPDATE turns SET status=?,reason=?,endedAt=? WHERE conversationId=? AND id=? AND status='running' RETURNING " +
          turnColumns,
      )
      .get(state, reason, at, id.parse(key), id.parse(tid))
    if (!row) throw new Problem('BUSY')
    const result = turn.parse(row)
    this.db.prepare("UPDATE messages SET state=? WHERE turnId=? AND role='assistant'").run(state, tid)
    this.db.prepare('UPDATE conversations SET status=?,updatedAt=? WHERE id=?').run(state, at, key)
    return result
  }
}
