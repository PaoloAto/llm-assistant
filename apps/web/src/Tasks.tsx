import { useCallback, useEffect, useRef, useState } from 'react'
import { ListChecks, Plus, RefreshCw } from 'lucide-react'
import {
  board,
  ack,
  filters,
  taskStates,
  priority,
  assignee,
  type Board,
  type Catalog,
  type SkillResponse,
  type Operation,
  type Card,
} from '@jarvis/contracts'
import { request, explain } from './client.ts'
import { invoke } from './Preparation.tsx'
import { WorkEditor } from './WorkEditor.tsx'
import { Activity, Meter, WorkDetail } from './WorkDetail.tsx'
const tabs = ['Overview', 'Kanban', 'List', 'Milestones', 'Review queue', 'Activity'] as const
type Tab = (typeof tabs)[number]
const read = (project: string | null, id: string | null = null, before?: number) =>
  request(board, 'tasks', { action: 'read', project, id, before })
function Metrics({ data }: { data: Board }) {
  const milestone = data.cards.find(
    (x) => x.kind === 'milestone' && !x.archived && !['Accepted', 'Cancelled'].includes(x.status),
  )
  const due = data.cards
    .filter((x) => x.due && !x.archived && !['Accepted', 'Completed', 'Cancelled'].includes(x.status))
    .sort((a, b) => String(a.due).localeCompare(String(b.due)))
    .slice(0, 3)
  return (
    <div className="metrics">
      <div>
        <h3>Task progress</h3>
        <Meter data={data.progress} />
      </div>
      <div>
        <h3>Latest open milestone</h3>
        {milestone?.progress ? (
          <>
            {milestone.title} · {milestone.status}
            <Meter data={milestone.progress} />
          </>
        ) : (
          <p>No open milestone.</p>
        )}
      </div>
      <div>
        <h3>Next due</h3>
        {due.map((x) => (
          <p key={x.id}>
            {x.due} · {x.title}
          </p>
        ))}
        {!due.length && <p>No deadlines set.</p>}
      </div>
    </div>
  )
}
export function WorkSummary({ project }: { project: string | null }) {
  const [data, set] = useState<Board>()
  const [error, show] = useState('')
  useEffect(() => {
    let version = 0
    function refresh() {
      const v = ++version
      void read(project)
        .then((r) => {
          if (v === version) {
            set(r)
            show('')
          }
        })
        .catch((e) => {
          if (v === version) show(explain(e))
        })
    }
    refresh()
    window.addEventListener('workchange', refresh)
    return () => {
      version++
      window.removeEventListener('workchange', refresh)
    }
  }, [project])
  return (
    <section className="taskSummary">
      <a className="quiet" href="#/tasks">
        Tasks · {project ? 'Active project' : 'Personal'} →
      </a>
      {error || (data && <Metrics data={data} />)}
    </section>
  )
}
function issue(e: unknown) {
  switch (e instanceof Error ? e.message : '') {
    case 'DEPENDENCY_CYCLE':
      return 'Dependency cycle. Remove the link that leads back to this task.'
    case 'NEEDS_PROOF':
      return 'Complete the work, check all criteria and record current evidence first.'
    case 'INVALID_WORK':
      return 'Change refused. Check blockers, review state, milestone code, references and scope. Reopen locked records before editing.'
    case 'STALE_WORK':
      return 'Newer work exists. Refresh to review the current record before trying again.'
    case 'WORK_LIMIT':
      return 'This scope has reached its limit of 600 records.'
    case 'NOTE_CONFLICT':
    case 'STALE_CONTEXT':
    case 'INELIGIBLE_SOURCE':
      return 'The source is unavailable or has changed. Check Knowledge again.'
    default:
      return explain(e)
  }
}
function Tile({
  row,
  scope,
  open,
  rows,
}: {
  row: Card
  scope: string
  open: (id: string) => void
  rows: Card[]
}) {
  return (
    <button className="workCard" type="button" onClick={() => open(row.id)}>
      <small>
        {row.priority && <span data-level={row.priority}>{row.priority} · </span>}
        {row.status}
        {row.independent ? ' · Independent acceptance reported' : ''}
        {row.archived ? ' · Archived' : ''}
      </small>
      <b>{row.title}</b>
      <span>
        {scope}
        {row.milestone ? ' / ' + rows.find((m) => m.id === row.milestone)?.title : ''}
      </span>
      {row.assignment && (
        <span>
          {row.assignment} {row.owner}
        </span>
      )}
      <small>
        {row.done}/{row.total} criteria {row.due && ' · Due ' + row.due}
      </small>
      {!!row.blockers.length && <strong>Blocked by {row.blockers.length}</strong>}
      {row.progress && <Meter data={row.progress} />}
    </button>
  )
}
function Results({
  data,
  tab,
  scope,
  open,
}: {
  data: Board
  tab: Tab
  scope: string
  open: (id: string) => void
}) {
  const [filter, set] = useState({
    search: '',
    priority: '',
    assignment: '',
    milestone: '',
    archived: false,
  })
  const [limit, expand] = useState(30)
  const parsed = filters.parse({
    ...filter,
    priority: filter.priority || null,
    assignment: filter.assignment || null,
    milestone: filter.milestone || null,
  })
  const rows = data.cards.filter(
    (x) =>
      (tab === 'Review queue'
        ? x.status === 'Awaiting review'
        : tab === 'Milestones'
          ? x.kind === 'milestone'
          : x.kind === 'task') &&
      x.archived === parsed.archived &&
      x.title.toLowerCase().includes(parsed.search.toLowerCase()) &&
      (!parsed.priority || x.priority === parsed.priority) &&
      (!parsed.assignment || x.assignment === parsed.assignment) &&
      (!parsed.milestone || x.milestone === parsed.milestone),
  )
  const tile = (row: Card) => <Tile key={row.id} {...{ row, scope, open, rows: data.cards }} />
  const lanes = taskStates.options.map((status) => ({
    status,
    cards: rows.filter((x) => x.status === status),
  }))
  return (
    <>
      <div className="kbar">
        <input
          type="search"
          maxLength={120}
          placeholder="Find by title"
          aria-label="Find by title"
          value={filter.search}
          onChange={(e) => set({ ...filter, search: e.target.value })}
        />
        {tab !== 'Milestones' && (
          <>
            <select
              aria-label="Filter priority"
              value={filter.priority}
              onChange={(e) => set({ ...filter, priority: e.target.value })}
            >
              <option value="">All priorities</option>
              {priority.options.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select
              aria-label="Filter assignment"
              value={filter.assignment}
              onChange={(e) => set({ ...filter, assignment: e.target.value })}
            >
              <option value="">All assignments</option>
              {assignee.options.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select
              aria-label="Filter milestone"
              value={filter.milestone}
              onChange={(e) => set({ ...filter, milestone: e.target.value })}
            >
              <option value="">All milestones</option>
              {data.cards
                .filter((x) => x.kind === 'milestone')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
            </select>
          </>
        )}
        {tab !== 'Review queue' && (
          <label>
            <input
              type="checkbox"
              checked={filter.archived}
              onChange={(e) => set({ ...filter, archived: e.target.checked })}
            />{' '}
            Archived only
          </label>
        )}
      </div>
      {!rows.length && <p>No matching work in {scope}.</p>}
      {tab === 'Kanban' ? (
        <div className="lanes">
          {lanes.map(({ status, cards }) => (
            <section key={status}>
              <h3>
                {status} <span>{cards.length}</span>
              </h3>
              {cards.slice(0, limit).map(tile)}
            </section>
          ))}
        </div>
      ) : (
        <div className="workList">{rows.slice(0, limit).map(tile)}</div>
      )}
      {(tab === 'Kanban' ? lanes.some((x) => x.cards.length > limit) : rows.length > limit) && (
        <button type="button" onClick={() => expand(limit + 30)}>
          Show more
        </button>
      )}
    </>
  )
}
export function Tasks({ catalog, disabled }: { catalog: Catalog; disabled: boolean }) {
  const key = location.hash.split('/')[2] || catalog.activeProjectId || 'personal'
  const project = key === 'personal' ? null : key
  const registered = catalog.projects.find((p) => p.id === project)
  const scope = registered?.name ?? 'Personal'
  const [data, set] = useState<Board>()
  const [library, provide] = useState<SkillResponse>({})
  const [tab, select] = useState<Tab>('Kanban')
  const [editor, edit] = useState<'task' | 'milestone'>()
  const [busy, wait] = useState(false)
  const [error, show] = useState('')
  const [message, say] = useState('')
  const [stale, mark] = useState(false)
  const serial = useRef(0)
  const header = useRef<HTMLHeadingElement>(null)
  const load = useCallback(
    async (id: string | null = null, before?: number, change?: { op: Operation; revision: number }) => {
      const v = ++serial.current
      wait(true)
      show('')
      say('')
      try {
        if (change) {
          const result = await request(ack, 'tasks', {
            action: 'change',
            project,
            requestId: crypto.randomUUID(),
            ...change,
          })
          id = result.id
        }
        const [next, recipes] = await Promise.all([
          read(project, id, before),
          invoke({ action: 'library' }),
        ])
        if (v !== serial.current) return
        set(next)
        provide(recipes)
        edit(undefined)
        mark(false)
        if (change) say('Saved · ' + next.detail?.status)
        if (!before && id) requestAnimationFrame(() => header.current?.focus())
      } catch (e) {
        if (v === serial.current) show(issue(e))
      } finally {
        if (v === serial.current) wait(false)
      }
    },
    [project],
  )
  useEffect(() => {
    void load()
    return () => {
      serial.current++
    }
  }, [load])
  useEffect(() => {
    function changed() {
      if (busy) return
      if (editor || data?.detail) {
        mark(true)
        return
      }
      void load()
    }
    window.addEventListener('workchange', changed)
    return () => window.removeEventListener('workchange', changed)
  }, [busy, editor, data, load])
  if (project && !registered)
    return (
      <p>
        Project unavailable. <a href="#/tasks">Open current tasks</a>
      </p>
    )
  const save = (op: Operation) => {
    if (data) void load(null, undefined, { op, revision: data.revision })
  }
  const open = (id: string) => void load(id)
  const more = (before?: number) => void load(data?.detail?.id ?? null, before)
  const back = () => void load()
  return (
    <div className="knowledge work">
      <div className="kbar">
        <h1 ref={header} tabIndex={-1}>
          <ListChecks /> Tasks
        </h1>
        <select
          aria-label="Task scope"
          value={key}
          disabled={busy}
          onChange={(e) => {
            location.hash = '#/tasks/' + e.target.value
          }}
        >
          <option value="personal">Personal</option>
          {catalog.projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
              {p.archived ? ' · Archived' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Refresh tasks"
          disabled={busy}
          onClick={() => void load(data?.detail?.id ?? null)}
        >
          <RefreshCw />
        </button>
      </div>
      <p>Assignments are planning labels. Native execution remains blocked.</p>
      <div role="status">
        {busy ? 'Updating workspace…' : stale ? 'Workspace changed. Refresh before saving.' : message}
      </div>
      {error && <p role="alert">{error}</p>}
      {registered?.archived && <p>Archived project · read only</p>}
      {data && (
        <fieldset disabled={busy || disabled}>
          <div className="kbar workTabs">
            {tabs.map((t) => (
              <button
                type="button"
                key={t}
                aria-pressed={t === tab && !data.detail && !editor}
                onClick={() => {
                  select(t)
                  back()
                }}
              >
                {t}
              </button>
            ))}
          </div>
          {!data.detail && !editor && !registered?.archived && (
            <div className="kbar">
              <button type="button" className="primary" onClick={() => edit('task')}>
                <Plus />
                New task
              </button>
              <button type="button" onClick={() => edit('milestone')}>
                New milestone
              </button>
            </div>
          )}
          {editor ? (
            <WorkEditor
              board={data}
              kind={editor}
              library={library}
              save={save}
              back={() => edit(undefined)}
            />
          ) : data.detail ? (
            <fieldset disabled={!!registered?.archived}>
              <WorkDetail
                key={data.detail.id + data.detail.revision}
                item={data.detail}
                {...{ data, scope, save, open, more, library }}
                edit={() => edit(data.detail!.fields.kind)}
              />
            </fieldset>
          ) : tab === 'Overview' ? (
            <Metrics data={data} />
          ) : tab === 'Activity' ? (
            <Activity {...{ data, open, more }} />
          ) : (
            <Results key={tab} {...{ data, tab, scope, open }} />
          )}
        </fieldset>
      )}
    </div>
  )
}
