import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  Problem,
  recipe,
  recordSchema,
  plan,
  sameRef,
  type Recipe,
  type Rehearsal,
  type RecipeRef,
  type RecipeSpec,
} from '@jarvis/contracts'

export class Recipes {
  private db: DatabaseSync
  private atomic: <T>(fn: () => T) => T
  constructor(db: DatabaseSync, atomic: <T>(fn: () => T) => T) {
    this.db = db
    this.atomic = atomic
  }
  library() {
    return this.db
      .prepare('SELECT * FROM recipes JOIN editions USING(id) ORDER BY recipes.rowid,version DESC')
      .all()
      .map((r) =>
        recipe.parse({
          ...r,
          spec: JSON.parse(String(r.spec)),
          builtin: r.builtin === 1,
          archived: r.archived === 1,
          favorite: r.favorite === 1,
        }),
      )
  }
  recover() {
    this.library()
    // Only the last issued run can be active. Validate summaries before exposing history.
    for (const run of this.history()) {
      if (['preparing', 'awaiting input', 'awaiting review'].includes(run.state)) {
        run.state = 'interrupted'
        for (const s of run.steps)
          if (['preparing', 'awaiting input', 'awaiting review'].includes(s.state))
            s.state = 'interrupted'
        this.update(run)
      }
    }
  }
  private insert(item: Recipe) {
    if (item.version === 1)
      this.db.prepare('INSERT INTO recipes(id,builtin) VALUES(?,?)').run(item.id, +item.builtin)
    this.db
      .prepare('INSERT INTO editions VALUES(?,?,?)')
      .run(item.id, item.version, JSON.stringify(item.spec))
  }
  seed(items: Recipe[]) {
    this.atomic(() => {
      const all = this.library()
      for (const item of items) {
        const old = all.find((x) => sameRef(x, item))
        if (old) {
          if (!old.builtin || JSON.stringify(old.spec) !== JSON.stringify(item.spec))
            throw Error('Built-in version changed')
        } else this.insert(item)
      }
    })
  }
  save(spec: RecipeSpec, base?: RecipeRef) {
    const all = this.library()
    const previous = all.find((x) => x.id === base?.id)
    if (
      base &&
      (!previous ||
        previous.version !== base.version ||
        previous.builtin ||
        previous.archived ||
        previous.spec.kind !== spec.kind)
    )
      throw new Problem('INVALID_INPUT')
    if (
      Buffer.byteLength(JSON.stringify(spec)) > 12288 ||
      (previous?.version ?? 0) >= 8 ||
      (!base &&
        all.filter((x) => !x.builtin && x.version === 1 && x.spec.kind === spec.kind).length >= 32)
    )
      throw new Problem('PREPARATION_LIMIT')
    const item = recipe.parse({
      id: previous?.id ?? randomUUID(),
      version: (previous?.version ?? 0) + 1,
      spec,
      builtin: false,
      favorite: false,
      archived: false,
    })
    if (spec.kind === 'workflow') {
      const steps = plan(item, all)
      if (
        steps.length !== spec.steps.length ||
        steps.some(
          (x) =>
            x.archived ||
            x.spec.kind !== 'skill' ||
            (x.spec.scope !== 'either' && x.spec.scope !== spec.scope),
        )
      )
        throw new Problem('INVALID_INPUT')
    }
    this.atomic(() => this.insert(item))
    return { id: item.id, version: item.version }
  }
  flag(action: 'archive' | 'favorite', id: string, value: boolean) {
    const stmt =
      action === 'archive'
        ? 'UPDATE recipes SET archived=? WHERE id=? AND builtin=0'
        : 'UPDATE recipes SET favorite=? WHERE id=?'
    if (!this.db.prepare(stmt).run(+value, id).changes) throw new Problem('INVALID_INPUT')
  }
  history() {
    return this.db
      .prepare('SELECT summary FROM rehearsals ORDER BY rowid DESC LIMIT 100')
      .all()
      .map((row) => recordSchema.parse(JSON.parse(String(row.summary))))
  }
  seen(requestId: string) {
    return !!this.db.prepare('SELECT 1 FROM rehearsals WHERE requestId=?').get(requestId)
  }
  begin(requestId: string, run: Rehearsal) {
    this.db
      .prepare('INSERT INTO rehearsals VALUES(?,?,?,?,?)')
      .run(
        run.runId,
        requestId,
        run.recipe.id,
        run.recipe.version,
        JSON.stringify(recordSchema.parse(run)),
      )
  }
  update(run: Rehearsal) {
    run.updated = new Date().toISOString()
    this.db
      .prepare('UPDATE rehearsals SET summary=? WHERE runId=?')
      .run(JSON.stringify(recordSchema.parse(run)), run.runId)
  }
}
