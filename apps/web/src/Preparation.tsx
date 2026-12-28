import { useState, useRef } from 'react'
import {
  eligible,
  knowledgeResult,
  plan,
  skillResponse,
  type Answer,
  type Recipe,
  type Catalog,
  type KnowledgeHit,
  type Rehearsal,
  type Prepared,
  type SkillRequest,
  type SkillResponse,
  type Skill,
} from '@jarvis/contracts'
import { request, explain } from './client.ts'

export const invoke = (body: SkillRequest) => request(skillResponse, 'skills', body)
export const issue = (e: unknown) => {
  switch (e instanceof Error ? e.message : '') {
    case 'STALE_CONTEXT':
    case 'NOTE_CONFLICT':
    case 'VAULT_CONFLICT':
    case 'STALE_PROJECT':
    case 'INELIGIBLE_SOURCE':
    case 'PATH_UNAVAILABLE':
      return 'Evidence changed or is unavailable. Review the project and select current sources for a new rehearsal.'
    case 'INVALID_RUN':
    case 'NOT_FOUND':
      return 'This version or review is unavailable. Refresh the library and start again.'
    case 'DUPLICATE':
      return 'Already received. Check history before starting again.'
    case 'PREPARATION_LIMIT':
    case 'VAULT_LIMIT':
      return 'Limit reached. Reduce the definition, inputs or selected sources.'
    default:
      return explain(e)
  }
}
function Inputs({ skill, submit }: { skill: Skill; submit: (a: Answer[]) => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const answers = skill.inputs.flatMap((f) => {
          const text = String(data.get(f.key) ?? '').trim()
          if (!text) return []
          const value =
            f.kind === 'integer'
              ? Number(text)
              : f.kind === 'boolean'
                ? text === 'Yes'
                : f.kind === 'list'
                  ? text
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : text
          return [{ key: f.key, value }]
        })
        submit(answers)
      }}
    >
      {skill.inputs.map((f) => (
        <label key={f.key} htmlFor={'answer-' + f.key}>
          {f.label}
          {f.required ? ' (required)' : ' (optional)'}
          {f.kind === 'boolean' || f.kind === 'choice' ? (
            <select id={'answer-' + f.key} name={f.key} required={f.required} aria-label={f.label}>
              <option value="">Choose</option>
              {(f.kind === 'boolean' ? ['Yes', 'No'] : f.options).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          ) : f.kind === 'long' || f.kind === 'list' ? (
            <textarea
              id={'answer-' + f.key}
              rows={3}
              name={f.key}
              aria-label={f.label}
              required={f.required}
              maxLength={3000}
              placeholder={f.kind === 'list' ? 'One item per line' : undefined}
            />
          ) : (
            <input
              id={'answer-' + f.key}
              name={f.key}
              aria-label={f.label}
              required={f.required}
              maxLength={240}
              type={f.kind === 'integer' ? 'number' : 'text'}
              min={-1000000}
              max={1000000}
            />
          )}
        </label>
      ))}
      {!skill.inputs.length && <p>This step uses your purpose and selected sources.</p>}
      <button type="submit" className="primary">
        Prepare step
      </button>
    </form>
  )
}
function outputFile(markdown: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }))
  link.download = 'jarvis-preparation.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function Preparation({
  item,
  library,
  catalog,
  initial,
  locked,
  onChange,
}: {
  item: Recipe
  library: Recipe[]
  catalog: Catalog
  initial: string
  locked: boolean
  onChange: (active: boolean) => void
}) {
  const steps = plan(item, library)
  const requires = steps.some((x) => x.spec.kind === 'skill' && x.spec.requiresNotes)
  const denied = [...new Set(steps.flatMap((x) => (x.spec.kind === 'skill' ? x.spec.future : [])))]
  const [scope, setScope] = useState(
    item.spec.scope === 'personal'
      ? 'personal'
      : initial === 'personal' && item.spec.scope === 'project'
        ? ''
        : initial,
  )
  const [purpose, setPurpose] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeHit[]>()
  const [selected, choose] = useState<KnowledgeHit[]>([])
  const [token, setToken] = useState('')
  const [run, setRun] = useState<Rehearsal>()
  const [output, show] = useState<Prepared>()
  const [busy, wait] = useState('')
  const [error, report] = useState('')
  const [notice, say] = useState('')
  const epoch = useRef(0)
  const attempt = useRef(crypto.randomUUID())
  const section = useRef<HTMLHeadingElement>(null)
  const project = scope === 'personal' ? null : scope
  const index = run?.steps.findIndex((x) => x.state !== 'completed') ?? 0
  const current = steps[index]
  const active = !!run && index >= 0 && run.state !== 'cancelled'
  const ref = { id: item.id, version: item.version }
  function focus() {
    requestAnimationFrame(() => section.current?.focus())
  }
  async function perform(label: string, fn: () => Promise<SkillResponse | undefined>) {
    const version = ++epoch.current
    wait(label)
    report('')
    say('')
    try {
      const data = await fn()
      if (epoch.current !== version || !data?.run) return
      setRun(data.run)
      show(data.output)
      onChange(!['completed', 'cancelled', 'failed'].includes(data.run.state))
      focus()
    } catch (e) {
      if (epoch.current !== version) return
      report(issue(e))
      if (run && (!(e instanceof Error) || e.message !== 'INVALID_INPUT')) {
        show(undefined)
        setRun(undefined)
        choose([])
        setHits(undefined)
        onChange(false)
        attempt.current = crypto.randomUUID()
      }
    } finally {
      if (epoch.current === version) wait('')
    }
  }
  function search() {
    void perform('Checking sources', async () => {
      const vault = (await request(knowledgeResult, 'knowledge', { action: 'status' })).vault
      if (!vault) throw Error('VAULT_CONFLICT')
      if (vault.token !== token) choose([])
      setToken(vault.token)
      const result = await request(knowledgeResult, 'knowledge', {
        action: 'search',
        project,
        token: vault.token,
        query,
        archive: false,
        offset: 0,
      })
      setHits(result.hits)
      say(
        'Showing ' + result.hits?.length + ' of ' + result.total + '. Narrow your search to find more.',
      )
      return undefined
    })
  }
  function start() {
    void perform('Starting', () =>
      invoke({
        action: 'start',
        requestId: attempt.current,
        recipe: ref,
        project,
        purpose,
        selection: selected.length
          ? { token, notes: selected.map(({ id, revision }) => ({ id, revision })) }
          : null,
      }),
    )
  }
  function release(copy: boolean) {
    if (!run || !output) return
    void perform('Revalidating sources', async () => {
      const result = await invoke({ action: 'export', runId: run.runId, seal: output.seal })
      if (result.output && section.current?.isConnected) {
        if (copy) await navigator.clipboard.writeText(result.output.markdown)
        else outputFile(result.output.markdown)
        say(copy ? 'Copied to clipboard.' : 'Download requested.')
      }
      return result
    })
  }
  return (
    <>
      <div className="capabilities">
        <p>
          <b>Available now</b> · Local preparation, registered project evidence and selected notes
        </p>
        <p>
          <b>Unavailable for execution</b> · {denied.join(', ') || 'No future capabilities declared'}
        </p>
        <p>
          <b>Authorization</b> · None granted
        </p>
      </div>
      {steps.length > 1 || item.spec.kind === 'workflow' ? (
        <ol className="sequence">
          {steps.map((step, i) => (
            <li key={item.spec.kind === 'workflow' ? item.spec.steps[i]?.key : step.id}>
              <b>{step.spec.name}</b> · v{step.version} {step.archived ? '· Archived' : ''}
              <small>{run?.steps[i]?.state ?? 'Review required'}</small>
            </li>
          ))}
        </ol>
      ) : null}
      <div role="status">{busy || notice}</div>
      {error && <p role="alert">{error}</p>}
      <h3 tabIndex={-1} ref={section}>
        {run
          ? run.state === 'completed'
            ? 'Rehearsal completed'
            : run.state === 'cancelled'
              ? 'Rehearsal cancelled'
              : 'Step ' + (index + 1) + ' of ' + steps.length + ' · ' + current?.spec.name
          : 'Prepare locally'}
      </h3>
      <fieldset disabled={!!busy || locked}>
        {!run ? (
          <>
            <label>
              Preparation scope
              <select
                aria-label="Preparation scope"
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value)
                  choose([])
                  setHits(undefined)
                  report('')
                }}
              >
                <option value="">Choose a scope</option>
                {item.spec.scope !== 'project' && <option value="personal">Personal</option>}
                {item.spec.scope !== 'personal' &&
                  catalog.projects
                    .filter((x) => !x.archived)
                    .map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
              </select>
            </label>
            <label>
              Purpose
              <input maxLength={300} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </label>
            <h3>
              Knowledge · {selected.length}/20 {requires ? 'required' : 'optional'}
            </h3>
            <form
              className="kbar"
              onSubmit={(e) => {
                e.preventDefault()
                search()
              }}
            >
              <input
                aria-label="Find sources"
                placeholder="Search this scope"
                maxLength={128}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button type="submit" disabled={!scope}>
                Find notes
              </button>
            </form>
            {!!selected.length && (
              <div className="kbar">
                {selected.map((x) => (
                  <button
                    type="button"
                    key={x.id}
                    onClick={() => choose(selected.filter((s) => s.id !== x.id))}
                  >
                    Remove {x.title}
                  </button>
                ))}
              </div>
            )}
            {hits && (
              <div className="sources">
                {hits.map((h) => (
                  <label key={h.id}>
                    <input
                      type="checkbox"
                      checked={selected.some((x) => x.id === h.id)}
                      disabled={
                        !eligible(h) || (selected.length >= 20 && !selected.some((x) => x.id === h.id))
                      }
                      onChange={(e) =>
                        choose(
                          e.target.checked ? [...selected, h] : selected.filter((x) => x.id !== h.id),
                        )
                      }
                    />{' '}
                    {h.title} ·{' '}
                    {eligible(h)
                      ? (h.provenance === 'undeclared' ? 'No declared scope · ' : '') + h.warning
                      : h.provenance === 'unsupported'
                        ? 'Unsupported metadata'
                        : 'Scope mismatch'}
                  </label>
                ))}
              </div>
            )}
            <button
              type="button"
              className="primary"
              disabled={
                !scope ||
                !purpose.trim() ||
                (requires && !selected.length) ||
                item.archived ||
                steps.some((x) => x.archived)
              }
              onClick={start}
            >
              Start rehearsal
            </button>
          </>
        ) : (
          <>
            <p>
              {catalog.projects.find((p) => p.id === run.project)?.name ??
                (run.project ? 'Unavailable project' : 'Personal')}{' '}
              · {purpose}
            </p>
            {run.state === 'awaiting input' && current?.spec.kind === 'skill' && (
              <Inputs
                key={index}
                skill={current.spec}
                submit={(answers) =>
                  void perform('Preparing step', () =>
                    invoke({ action: 'prepare', runId: run.runId, index, answers }),
                  )
                }
              />
            )}
            {output && (
              <>
                <p>{output.bytes} bytes · Review all text before sharing.</p>
                <pre>{output.markdown}</pre>
                {run.state === 'awaiting review' ? (
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      void perform('Checking review', () =>
                        invoke({ action: 'review', runId: run.runId, index, seal: output.seal }),
                      )
                    }
                  >
                    Confirm review
                  </button>
                ) : (
                  <div className="kbar">
                    <button type="button" onClick={() => release(true)}>
                      Copy output
                    </button>
                    <button type="button" className="primary" onClick={() => release(false)}>
                      Export Markdown
                    </button>
                  </div>
                )}
              </>
            )}
            {!active && (
              <button
                type="button"
                onClick={() => {
                  setRun(undefined)
                  show(undefined)
                  attempt.current = crypto.randomUUID()
                  say('')
                }}
              >
                New rehearsal
              </button>
            )}
          </>
        )}
      </fieldset>
      {active && run && (
        <button
          className="quiet"
          type="button"
          disabled={busy === 'Cancelling'}
          onClick={() =>
            void perform('Cancelling', () => invoke({ action: 'cancel', runId: run.runId }))
          }
        >
          Cancel rehearsal
        </button>
      )}
    </>
  )
}
