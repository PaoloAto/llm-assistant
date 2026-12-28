import { useState, type FormEvent } from 'react'
import {
  priority,
  assignee,
  sameRef,
  plan,
  workFields,
  type Board,
  type SkillResponse,
  type WorkFields,
  type Operation,
} from '@jarvis/contracts'
import { versionKey } from './RecipeEditor.tsx'

export type Save = (op: Operation) => void
export const value = (d: FormData, name: string) => String(d.get(name) ?? '').trim()
export function WorkEditor({
  board,
  kind,
  library,
  save,
  back,
}: {
  board: Board
  kind: WorkFields['kind']
  library: SkillResponse
  save: Save
  back: () => void
}) {
  const original = board.detail?.fields
  const f = original?.kind === 'task' ? original : null
  const [ref, pin] = useState(f?.recipe ? versionKey(f.recipe) : '')
  const [error, show] = useState('')
  const items = library.library ?? []
  const selected = items.find((x) => versionKey(x) === ref)
  const runs =
    library.history?.filter(
      (x) => selected && sameRef(x.recipe, selected) && board.project === x.project,
    ) ?? []
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget),
      get = (k: string) => value(d, k)
    const fields = workFields.safeParse({
      kind,
      title: get('title'),
      description: get('description'),
      due: get('due') || null,
      criteria: get('criteria')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean),
      ...(kind === 'milestone'
        ? { code: get('code') }
        : {
            priority: get('priority'),
            assignment: get('assignment'),
            owner: get('owner'),
            tests: get('tests'),
            milestone: get('milestone') || null,
            dependencies: d.getAll('dependencies'),
            recipe: selected ? { id: selected.id, version: selected.version } : null,
            runId: get('runId') || null,
          }),
    })
    if (!fields.success || (ref && !selected))
      return show(
        'Check title, date, criteria, code and references. Use up to 12 unique criteria of 3–180 characters each.',
      )
    save(
      board.detail
        ? { type: 'edit', id: board.detail.id, fields: fields.data }
        : { type: 'create', fields: fields.data },
    )
  }
  return (
    <form className="paper" onSubmit={submit}>
      <h2>
        {original ? 'Edit' : 'New'} {kind}
      </h2>
      {original && (
        <p>
          Saving edits clears checked criteria and current evidence. Earlier records stay in history.
        </p>
      )}
      {kind === 'milestone' && (
        <label>
          Milestone code
          <input
            required
            name="code"
            maxLength={24}
            defaultValue={original?.kind === 'milestone' ? original.code : ''}
          />
        </label>
      )}
      <label>
        Title
        <input required name="title" maxLength={120} defaultValue={original?.title} />
      </label>
      <label>
        {kind === 'task' ? 'Description' : 'Objective'}
        <textarea name="description" rows={3} maxLength={3000} defaultValue={original?.description} />
      </label>
      <label>
        Acceptance criteria
        <textarea
          required
          name="criteria"
          rows={3}
          placeholder="One requirement per line"
          defaultValue={original?.criteria.join('\n')}
        />
      </label>
      <div className="twins">
        <label>
          Due date
          <input type="date" name="due" defaultValue={original?.due ?? ''} />
        </label>
        {kind === 'task' && (
          <>
            <label>
              Milestone
              <select name="milestone" defaultValue={f?.milestone ?? ''}>
                <option value="">None</option>
                {board.cards
                  .filter((x) => x.kind === 'milestone' && (!x.archived || x.id === f?.milestone))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Priority
              <select name="priority" defaultValue={f?.priority ?? 'Normal'}>
                {priority.options.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Intended assignment
              <select name="assignment" defaultValue={f?.assignment}>
                {assignee.options.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Owner label
              <input name="owner" maxLength={60} defaultValue={f?.owner} />
            </label>
          </>
        )}
      </div>
      {kind === 'task' && (
        <>
          <label>
            Required tests
            <textarea name="tests" maxLength={800} defaultValue={f?.tests} />
          </label>
          <details>
            <summary>Dependencies · choose up to 20</summary>
            <div className="checklist">
              {board.cards
                .filter(
                  (x) =>
                    x.kind === 'task' &&
                    x.id !== board.detail?.id &&
                    (!x.archived || f?.dependencies.includes(x.id)),
                )
                .map((x) => (
                  <label key={x.id}>
                    <input
                      type="checkbox"
                      name="dependencies"
                      value={x.id}
                      defaultChecked={f?.dependencies.includes(x.id)}
                    />{' '}
                    {x.title} · {x.status}
                  </label>
                ))}
            </div>
          </details>
          <label>
            Exact skill or workflow
            <select value={ref} onChange={(e) => pin(e.target.value)}>
              <option value="">None</option>
              {items
                .filter(
                  (x) =>
                    versionKey(x) === ref ||
                    (!x.archived &&
                      (x.spec.scope === 'either' ||
                        x.spec.scope === (board.project ? 'project' : 'personal')) &&
                      !plan(x, items).some((s) => s.archived)),
                )
                .map((x) => (
                  <option key={versionKey(x)} value={versionKey(x)}>
                    {x.spec.name} · v{x.version}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Preparation record
            <select
              key={ref}
              name="runId"
              defaultValue={f?.recipe && versionKey(f.recipe) === ref ? (f.runId ?? '') : ''}
            >
              <option value="">None</option>
              {f?.runId &&
                f.recipe &&
                versionKey(f.recipe) === ref &&
                !runs.some((r) => r.runId === f.runId) && (
                  <option value={f.runId}>Earlier record · {f.runId}</option>
                )}
              {runs.map((x) => (
                <option key={x.runId} value={x.runId}>
                  {x.state} · {x.started} · {x.runId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="kbar">
        <button type="submit" className="primary">
          Save {kind}
        </button>
        <button type="button" onClick={back}>
          Cancel edit
        </button>
      </div>
    </form>
  )
}
