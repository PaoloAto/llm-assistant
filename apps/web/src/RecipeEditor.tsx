import { useState } from 'react'
import {
  capability,
  fieldKind,
  recipeSpec,
  type Recipe,
  type RecipeSpec,
  type Field,
} from '@jarvis/contracts'

export const versionKey = (r: { id: string; version: number }) => r.id + '@' + r.version
export function Editor({
  initial,
  library,
  save,
  back,
}: {
  initial: RecipeSpec
  library: Recipe[]
  save: (spec: RecipeSpec) => void
  back: () => void
}) {
  const [draft, set] = useState(initial)
  const [slots] = useState(() => Array.from({ length: 12 }, () => crypto.randomUUID()))
  const [error, report] = useState('')
  const choices = library.filter(
    (x) =>
      x.spec.kind === 'skill' &&
      !x.archived &&
      (x.spec.scope === 'either' || x.spec.scope === draft.scope),
  )
  function update(i: number, patch: Partial<Field>) {
    if (draft.kind === 'skill')
      set({ ...draft, inputs: draft.inputs.map((f, j) => (j === i ? { ...f, ...patch } : f)) })
  }
  return (
    <form
      className="studio"
      onSubmit={(e) => {
        e.preventDefault()
        const parsed = recipeSpec.safeParse(draft)
        if (!parsed.success)
          return report(
            'Check field keys, options, template variables and step count. Each key must be unique.',
          )
        if (
          parsed.data.kind === 'workflow' &&
          parsed.data.steps.some((s) => !choices.some((c) => versionKey(c) === versionKey(s.skill)))
        )
          return report('Choose compatible skills for this scope.')
        report('')
        save(parsed.data)
      }}
    >
      <h2>Custom {draft.kind}</h2>
      <p>Definitions are stored locally. Leave private inputs and credentials out of reusable text.</p>
      <label>
        Name
        <input
          required
          maxLength={80}
          value={draft.name}
          onChange={(e) => set({ ...draft, name: e.target.value })}
        />
      </label>
      <label>
        Description
        <input
          required
          maxLength={400}
          value={draft.description}
          onChange={(e) => set({ ...draft, description: e.target.value })}
        />
      </label>
      <div className="pair">
        <label>
          Category
          <input
            required
            maxLength={40}
            value={draft.category}
            onChange={(e) => set({ ...draft, category: e.target.value })}
          />
        </label>
        <label>
          Allowed scope
          <select
            value={draft.scope}
            onChange={(e) => set({ ...draft, scope: e.target.value as RecipeSpec['scope'] })}
          >
            <option value="project">Project</option>
            <option value="personal">Personal</option>
            <option value="either">Either</option>
          </select>
        </label>
      </div>
      {draft.kind === 'skill' ? (
        <>
          <h3>Input fields</h3>
          {draft.inputs.map((f, i) => (
            <fieldset key={slots[i]} className="field">
              <legend>Input {i + 1}</legend>
              <div className="pair">
                <label>
                  Variable key
                  <input
                    required
                    value={f.key}
                    maxLength={32}
                    pattern="[a-z][a-zA-Z0-9_]*"
                    onChange={(e) => update(i, { key: e.target.value })}
                  />
                </label>
                <label>
                  Input label
                  <input
                    required
                    value={f.label}
                    maxLength={80}
                    onChange={(e) => update(i, { label: e.target.value })}
                  />
                </label>
              </div>
              <div className="kbar">
                <select
                  aria-label="Input type"
                  value={f.kind}
                  onChange={(e) => update(i, { kind: e.target.value as Field['kind'], options: [] })}
                >
                  {fieldKind.options.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) => update(i, { required: e.target.checked })}
                  />{' '}
                  Required
                </label>
                <button
                  type="button"
                  onClick={() => set({ ...draft, inputs: draft.inputs.filter((_, j) => i !== j) })}
                >
                  Remove input
                </button>
              </div>
              {f.kind === 'choice' && (
                <label>
                  Options, separated by commas
                  <input
                    required
                    value={f.options.join(',')}
                    onChange={(e) => update(i, { options: e.target.value.split(',') })}
                  />
                </label>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            disabled={draft.inputs.length >= 12}
            onClick={() =>
              set({
                ...draft,
                inputs: [
                  ...draft.inputs,
                  { key: '', label: '', kind: 'short', required: true, options: [] },
                ],
              })
            }
          >
            Add input
          </button>
          <label>
            Preparation template
            <textarea
              required
              rows={6}
              maxLength={4096}
              value={draft.template}
              onChange={(e) => set({ ...draft, template: e.target.value })}
            />
          </label>
          <small>
            Use double braces around a variable key, for example {'{{topic}}'}. Expressions are
            unsupported.
          </small>
          <label>
            <input
              type="checkbox"
              checked={draft.requiresNotes}
              onChange={(e) => set({ ...draft, requiresNotes: e.target.checked })}
            />{' '}
            Require selected knowledge
          </label>
          <h3>Future capabilities · unavailable</h3>
          <div className="kbar">
            {capability.options.map((c) => (
              <label key={c}>
                <input
                  type="checkbox"
                  checked={draft.future.includes(c)}
                  onChange={(e) =>
                    set({
                      ...draft,
                      future: e.target.checked
                        ? [...draft.future, c]
                        : draft.future.filter((v) => v !== c),
                    })
                  }
                />{' '}
                {c}
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <h3>Ordered steps</h3>
          <p>Each step requests its own typed inputs and pauses for review. Choose exact versions.</p>
          {draft.steps.map((s, i) => (
            <div className="kbar" key={s.key}>
              <label>
                Step {i + 1}
                <select
                  required
                  value={versionKey(s.skill)}
                  onChange={(e) => {
                    const selected = choices.find((x) => versionKey(x) === e.target.value)
                    if (selected)
                      set({
                        ...draft,
                        steps: draft.steps.map((v, j) =>
                          i === j ? { ...v, skill: { id: selected.id, version: selected.version } } : v,
                        ),
                      })
                  }}
                >
                  <option value="">Choose skill</option>
                  {choices.map((x) => (
                    <option key={versionKey(x)} value={versionKey(x)}>
                      {x.spec.name} · v{x.version}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!i}
                onClick={() => {
                  const steps = [...draft.steps]
                  steps.splice(i, 1)
                  steps.splice(i - 1, 0, s)
                  set({ ...draft, steps })
                }}
              >
                Move up
              </button>
              <button
                type="button"
                onClick={() => set({ ...draft, steps: draft.steps.filter((_, j) => i !== j) })}
              >
                Remove step
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={!choices.length || draft.steps.length >= 12}
            onClick={() => {
              const pick = choices[0]
              if (pick)
                set({
                  ...draft,
                  steps: [
                    ...draft.steps,
                    {
                      key: 's' + crypto.randomUUID().slice(0, 8),
                      binding: 'prompt',
                      review: true,
                      skill: { id: pick.id, version: pick.version },
                    },
                  ],
                })
            }}
          >
            Add step
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="kbar">
        <button className="primary" type="submit">
          Save version
        </button>
        <button type="button" onClick={back}>
          Cancel edit
        </button>
      </div>
    </form>
  )
}
