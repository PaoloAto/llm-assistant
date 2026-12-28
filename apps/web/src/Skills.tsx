import { useEffect, useState, useRef } from 'react'
import { Layers, Star, Plus, ArrowLeft } from 'lucide-react'
import {
  sameRef,
  runStates,
  type Catalog,
  type Recipe,
  type RecipeRef,
  type RecipeSpec,
  type SkillRequest,
  type SkillResponse,
} from '@jarvis/contracts'
import { Editor, versionKey } from './RecipeEditor.tsx'
import { Preparation, invoke, issue } from './Preparation.tsx'
import { Stamp } from './ui.tsx'

const keyOf = (x: RecipeRef) => ({ id: x.id, version: x.version })
function History({
  data,
  catalog,
  open,
}: {
  data: SkillResponse
  catalog: Catalog
  open: (item: Recipe) => void
}) {
  const [scope, filter] = useState('')
  const [status, setStatus] = useState('')
  const [id, setId] = useState('')
  const runs = data.history ?? []
  return (
    <section className="ledger">
      <h2>Preparation history</h2>
      <p>
        Last 100 rehearsals. Inputs and generated output are temporary. Completed means preparation only.
      </p>
      <div className="kbar">
        <select aria-label="Filter status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {runStates.options.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select aria-label="Filter scope" value={scope} onChange={(e) => filter(e.target.value)}>
          <option value="">All scopes</option>
          <option value="personal">Personal</option>
          {catalog.projects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select aria-label="Filter definition" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">All definitions</option>
          {data.library
            ?.filter((x) => x.version === 1)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.spec.name}
              </option>
            ))}
        </select>
      </div>
      {!runs.length && <p>No rehearsals yet.</p>}
      {runs
        .filter(
          (r) =>
            (!status || r.state === status) &&
            (!id || r.recipe.id === id) &&
            (!scope || scope === (r.project ?? 'personal')),
        )
        .map((r) => {
          const item = data.library?.find((x) => sameRef(x, r.recipe))
          return (
            <details key={r.runId}>
              <summary>
                <b>
                  {item?.spec.name} · v{r.recipe.version}
                </b>{' '}
                · {r.state} · <Stamp iso={r.started} />
              </summary>
              <p>
                {r.project
                  ? (catalog.projects.find((x) => x.id === r.project)?.name ?? 'Removed project')
                  : 'Personal'}{' '}
                · {Date.parse(r.updated) - Date.parse(r.started)} ms elapsed · {r.bytes} bytes ·{' '}
                {r.sources.length} sources {r.failure && '· ' + r.failure}
              </p>
              <ol>
                {r.steps.map((s, i) => (
                  <li key={item?.spec.kind === 'workflow' ? item.spec.steps[i]?.key : s.id}>
                    {data.library?.find((x) => sameRef(x, s))?.spec.name} · v{s.version} · {s.state}
                  </li>
                ))}
              </ol>
              {item && (
                <button type="button" onClick={() => open(item)}>
                  View exact version
                </button>
              )}
            </details>
          )
        })}
    </section>
  )
}
const blank = { name: '', category: 'Custom', description: '', scope: 'project' } as const
const fresh: RecipeSpec = {
  ...blank,
  kind: 'skill',
  template: '',
  future: [],
  requiresNotes: false,
  inputs: [],
}
const flow: RecipeSpec = { ...blank, kind: 'workflow', steps: [] }
const tabs = ['Skills', 'Workflows', 'Favorites', 'Recent', 'History'] as const
type Tab = (typeof tabs)[number]
export function Skills({ catalog, disabled }: { catalog: Catalog; disabled: boolean }) {
  const [data, set] = useState<SkillResponse>({})
  const [tab, setTab] = useState<Tab>('Skills')
  const [, , , pin, edition] = location.hash.split('/')
  const [selected, pick] = useState<RecipeRef | undefined>(() =>
    pin ? { id: pin, version: Number(edition) } : undefined,
  )
  const [edit, change] = useState<{ spec: RecipeSpec; base?: RecipeRef }>()
  const [query, search] = useState('')
  const [category, filter] = useState('')
  const [origin, narrow] = useState('')
  const [error, report] = useState('')
  const [busy, wait] = useState(true)
  const [running, lock] = useState(false)
  const [message, say] = useState('')
  const reader = useRef<HTMLHeadingElement>(null)
  const scope = location.hash.split('/')[2] ?? catalog.activeProjectId ?? ''
  const all = data.library ?? []
  const newest = all.filter((r, i) => all.findIndex((s) => s.id === r.id) === i)
  const item = all.find((r) => selected && sameRef(r, selected))
  function open(r: RecipeRef) {
    pick(keyOf(r))
    change(undefined)
    report('')
    requestAnimationFrame(() => reader.current?.focus())
  }
  function reset() {
    pick(undefined)
    change(undefined)
    filter('')
    narrow('')
    search('')
    say('')
    report('')
  }
  async function load(action?: SkillRequest) {
    wait(true)
    report('')
    say('')
    try {
      const result = action ? await invoke(action) : null
      set(await invoke({ action: 'library' }))
      if (result?.saved) {
        reset()
        open(result.saved)
        say('Version saved.')
      }
    } catch (e) {
      report(issue(e))
    } finally {
      wait(false)
    }
  }
  const first = useRef(load)
  useEffect(() => {
    void first.current()
  }, [])
  const recent = Array.from(
    new Set(data.history?.flatMap((r) => [r.recipe.id, ...r.steps.map((s) => s.id)])),
  )
  const rows = newest.filter(
    (x) =>
      (tab === 'Favorites'
        ? x.favorite
        : tab === 'Recent'
          ? recent.includes(x.id)
          : x.spec.kind === (tab === 'Skills' ? 'skill' : 'workflow')) &&
      (origin === 'Archived'
        ? x.archived
        : !x.archived && (!origin || origin === (x.builtin ? 'Built-in' : 'Custom'))) &&
      (!category || category === x.spec.category) &&
      [x.spec.name, x.spec.description, x.spec.category]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  if (tab === 'Recent') rows.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id))
  const blocked = disabled || busy
  return (
    <div className="knowledge skills">
      <div className="kbar">
        <h1>
          <Layers /> Skills
        </h1>
        <span className="mode">Offline preparation only</span>
      </div>
      <div className="kbar tabs">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={!edit && tab === t}
            disabled={running || blocked}
            onClick={() => {
              reset()
              setTab(t)
              void load()
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <div role="status">{busy ? 'Loading library…' : message}</div>
      {error && <p role="alert">{error}</p>}
      {data.active && (
        <div className="kbar">
          Unfinished rehearsal · {data.active.state}
          <button
            type="button"
            onClick={() => void load({ action: 'cancel', runId: data.active!.runId })}
          >
            Cancel unfinished rehearsal
          </button>
        </div>
      )}
      {edit ? (
        <fieldset disabled={blocked}>
          <Editor
            initial={edit.spec}
            library={all}
            back={() => change(undefined)}
            save={(spec) => void load({ action: 'save', spec, base: edit.base })}
          />
        </fieldset>
      ) : tab === 'History' && !item ? (
        <History
          data={data}
          catalog={catalog}
          open={(r) => {
            setTab(r.spec.kind === 'skill' ? 'Skills' : 'Workflows')
            open(r)
          }}
        />
      ) : (
        <div className={'studioGrid ' + (item ? 'picked' : '')}>
          <fieldset disabled={running || blocked} className="library">
            <input
              type="search"
              aria-label="Search library"
              placeholder="Search library"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <div className="pair">
              <select aria-label="Category" value={category} onChange={(e) => filter(e.target.value)}>
                <option value="">All categories</option>
                {[...new Set(newest.map((r) => r.spec.category))].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <select aria-label="Origin" value={origin} onChange={(e) => narrow(e.target.value)}>
                <option value="">All active</option>
                <option>Built-in</option>
                <option>Custom</option>
                <option>Archived</option>
              </select>
            </div>
            <div className="kbar">
              <button
                type="button"
                className="primary"
                onClick={() => change({ spec: tab === 'Workflows' ? flow : fresh })}
              >
                <Plus />
                {tab === 'Workflows' ? 'New workflow' : 'New skill'}
              </button>
            </div>
            {!rows.length && !busy && <p>No matching definitions.</p>}
            {rows.map((r) => (
              <button
                className="entryRow"
                type="button"
                key={r.id}
                aria-pressed={item?.id === r.id}
                onClick={() => open(r)}
              >
                <small>
                  {r.spec.category} · v{r.version} {r.favorite ? '★' : ''}
                </small>
                <b>{r.spec.name}</b>
                <span>{r.spec.description}</span>
              </button>
            ))}
          </fieldset>
          {item ? (
            <article key={versionKey(item)}>
              <fieldset disabled={running || blocked}>
                <div className="kbar">
                  <button className="quiet" type="button" onClick={reset}>
                    <ArrowLeft />
                    Library
                  </button>
                  <select
                    aria-label="Definition version"
                    value={versionKey(item)}
                    onChange={(e) => {
                      const r = all.find((x) => versionKey(x) === e.target.value)
                      if (r) open(r)
                    }}
                  >
                    {all
                      .filter((x) => x.id === item.id)
                      .map((x) => (
                        <option key={x.version} value={versionKey(x)}>
                          Version {x.version}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void load({ action: 'favorite', id: item.id, value: !item.favorite })}
                  >
                    <Star />
                    {item.favorite ? 'Unfavorite' : 'Favorite'}
                  </button>
                </div>
                <small className="overline">
                  {item.builtin ? 'Built-in' : 'Custom'} · {item.id} · v{item.version}
                </small>
                <h2 ref={reader} tabIndex={-1}>
                  {item.spec.name}
                </h2>
                <p>{item.spec.description}</p>
                <div className="kbar">
                  <button
                    type="button"
                    onClick={() => change({ spec: { ...item.spec, name: 'Copy of ' + item.spec.name } })}
                  >
                    Duplicate
                  </button>
                  {!item.builtin && (
                    <>
                      {!item.archived && newest.includes(item) && (
                        <button
                          type="button"
                          onClick={() => change({ spec: item.spec, base: keyOf(item) })}
                        >
                          Edit version
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void load({ action: 'archive', id: item.id, value: !item.archived })
                        }
                      >
                        {item.archived ? 'Restore definition' : 'Archive definition'}
                      </button>
                    </>
                  )}
                </div>
                {item.spec.kind === 'skill' && (
                  <details>
                    <summary>Instructions and inputs</summary>
                    <pre>{item.spec.template}</pre>
                    <ul>
                      {item.spec.inputs.map((f) => (
                        <li key={f.key}>
                          {f.label} · {f.kind} · {f.required ? 'required' : 'optional'}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </fieldset>
              <Preparation
                item={item}
                library={all}
                catalog={catalog}
                initial={scope}
                locked={blocked || !!data.active}
                onChange={lock}
              />
            </article>
          ) : (
            <div className="intro">
              <Layers />
              <h2>Choose a skill or workflow</h2>
              <p>
                Prepare a brief from your inputs and selected knowledge. Review each step before copying
                or downloading Markdown.
              </p>
              <p>
                Nothing is sent to a provider. Rehearsals cannot run commands or change your repository.
              </p>
              <a className="quiet" href="#/knowledge">
                Browse knowledge
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
