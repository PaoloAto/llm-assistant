import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowLeft,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  MessagesSquare,
  Pencil,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import * as c from '@jarvis/contracts'
import { explain, request } from './client.ts'
import { Stamp } from './ui.tsx'
import { RepositoryViews } from './RepositoryViews.tsx'

const labels = {
  busy: 'Inspection busy',
  clean: 'Clean',
  dirty: 'Changes',
  folder: 'Local folder',
  unavailable: 'Folder unavailable',
  'no-git': 'Git unavailable',
  failed: 'Inspection failed',
  timeout: 'Inspection timed out',
  'too-large': 'Inspection limit reached',
  restricted: 'Inspection restricted',
}
const help = {
  busy: 'Other checks are in progress. Refresh again shortly.',
  folder: 'No Git repository at this root. You can still use project conversations.',
  unavailable: 'Check folder access. If it moved, edit the project and confirm the new path.',
  'no-git': 'Check your Git installation and restart JARVIS.',
  failed: 'Check the local repository and try refreshing.',
  timeout: 'Git took too long. Try again when the workspace is idle.',
  'too-large': 'Repository data exceeded the local inspection limit.',
  restricted: 'Unsupported repository layout. For a linked worktree, register the main folder first.',
}
type Props = {
  catalog: c.Catalog
  change: (path: string, body: object) => Promise<c.Catalog>
  disabled: boolean
}
type Mode = 'add' | 'edit' | 'archive' | 'remove'
const titles = {
  add: 'Add project',
  edit: 'Edit project',
  archive: 'Archive project',
  remove: 'Remove project',
}
const providers = { mock: 'Mock', codex: 'Codex', google: 'Antigravity / Gemini', claude: 'Claude' }
const filters = ['Projects', 'Favorites', 'Archived'] as const

function Editor({
  mode,
  project,
  save,
  cancel,
  disabled,
  error,
}: {
  mode: Mode
  project?: c.Project
  save: (fields?: c.ProjectInput) => void
  cancel: () => void
  disabled: boolean
  error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [invalid, setInvalid] = useState('')
  const destructive = mode === 'archive' || mode === 'remove'
  const p = mode === 'add' ? undefined : project
  // Close while still mounted so the browser can restore focus to the opener.
  useLayoutEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => el?.close()
  }, [])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (destructive) return save()
    const values = new FormData(e.currentTarget)
    const parsed = c.projectInput.safeParse({
      ...Object.fromEntries(values),
      tags: [
        ...new Set(
          String(values.get('tags'))
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ],
      remote: values.get('remote') || null,
      preferredProvider: values.get('preferredProvider') || null,
      preferredModel: values.get('preferredModel') || null,
    })
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0])
      const el = e.currentTarget.elements.namedItem(field)
      if (el instanceof HTMLElement) el.focus()
      setInvalid(
        field === 'remote'
          ? 'Use an HTTPS repository URL without credentials, query or fragment.'
          : field === 'tags'
            ? 'Use up to 12 tags of 32 characters each.'
            : 'Check the highlighted field. Use plain text without secrets or control characters.',
      )
      return
    }
    setInvalid('')
    save(parsed.data)
  }
  return (
    <dialog
      ref={dialog}
      className="projectDialog"
      aria-labelledby="project-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!disabled) cancel()
      }}
    >
      <form onSubmit={submit} autoComplete="off">
        <div className="between">
          <h2 id="project-title">{titles[mode]}</h2>
          <button
            className="quiet"
            type="button"
            disabled={disabled}
            aria-label="Close"
            onClick={cancel}
          >
            <X />
          </button>
        </div>
        {destructive ? (
          <p>
            {mode === 'archive' ? (
              <>
                Hide <b>{p?.name}</b> and its conversations until you restore it.{' '}
              </>
            ) : (
              <>
                Remove <b>{p?.name}</b> from JARVIS? Its conversations will move to General. You can’t
                undo this association change.{' '}
              </>
            )}
            The folder and files stay in place.
          </p>
        ) : (
          <>
            <label>
              Project name
              <input required name="name" maxLength={80} defaultValue={p?.name} />
            </label>
            <label>
              Local folder
              <input
                name="path"
                required
                maxLength={1024}
                spellCheck={false}
                defaultValue={p?.path}
                placeholder="Paste the full local path…"
              />
              <small>
                Use the folder itself, without links or junctions. JARVIS checks access and reads local
                Git status.
              </small>
            </label>
            <label>
              Description
              <textarea name="description" rows={2} maxLength={360} defaultValue={p?.description} />
            </label>
            <div className="fieldPair">
              <label>
                Project type
                <input required name="kind" maxLength={50} defaultValue={p?.kind ?? 'Software'} />
              </label>
              <label>
                Tags
                <input
                  name="tags"
                  placeholder="Separate with commas…"
                  defaultValue={p?.tags.join(', ')}
                />
              </label>
            </div>
            <details open={!!(p?.remote || p?.preferredProvider || p?.preferredModel)}>
              <summary>Repository URL and preferences</summary>
              <label>
                Repository URL
                <input
                  type="url"
                  name="remote"
                  maxLength={400}
                  defaultValue={p?.remote ?? ''}
                  spellCheck={false}
                />
              </label>
              <div className="fieldPair">
                <label>
                  Preferred provider
                  <select name="preferredProvider" defaultValue={p?.preferredProvider ?? ''}>
                    <option value="">No preference</option>
                    {Object.entries(providers).map(([id, name]) => (
                      <option value={id} key={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Preferred model
                  <input
                    name="preferredModel"
                    maxLength={90}
                    defaultValue={p?.preferredModel ?? ''}
                    spellCheck={false}
                  />
                </label>
              </div>
              <small>Preferences only. Conversations always use Mock.</small>
            </details>
            <small>Stored locally. Keep secrets and credentials out of these fields.</small>
          </>
        )}
        {(invalid || error) && <p role="alert">{invalid || error}</p>}
        <div className="line projectSubmit">
          <button type="button" disabled={disabled} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className={destructive ? 'failure' : 'primary'} disabled={disabled}>
            {mode === 'edit' ? 'Save changes' : titles[mode]}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function Repository({
  result,
  refresh,
  loading,
  disabled,
}: {
  result?: c.Inspection
  refresh: () => void
  loading: boolean
  disabled: boolean
}) {
  const origin = result && 'remote' in result ? result.remote : null
  const provider = origin
    ? ((
        { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'bitbucket.org': 'Bitbucket' } as Record<
          string,
          string
        >
      )[new URL(origin).hostname] ?? 'Other')
    : null
  return (
    <section className="box repository" aria-label="Repository status">
      <div className="block between">
        <h3 className="line">
          <FolderGit2 />
          Repository
        </h3>
        <button
          className="quiet"
          type="button"
          onClick={refresh}
          disabled={disabled || loading}
          aria-label="Refresh Git status"
        >
          <RefreshCw />
          {loading ? 'Checking…' : 'Refresh'}
        </button>
      </div>
      {!result ? (
        <div role="status" className="block">
          {loading ? 'Reading local Git status…' : 'Refresh to check this folder.'}
        </div>
      ) : 'branch' in result ? (
        <>
          <div className="block repoBody">
            <div className="between">
              <strong className="line">
                <GitBranch />
                {result.branch ?? 'Detached HEAD'}
              </strong>
              <span className={'state ' + (result.state === 'clean' ? 'green' : 'warn')}>
                <i className="dot" />
                {result.state === 'clean' ? 'Clean' : 'Uncommitted changes'}
              </span>
            </div>
            <div className="commit">
              <GitCommitHorizontal />
              <code title={result.commit ?? undefined}>{result.commit?.slice(0, 8)}</code>
              {result.commit ? (result.summary ?? 'Summary unavailable') : 'No commits yet'}
            </div>
            <dl className="counts">
              {(['modified', 'staged', 'untracked'] as const).map((k) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{result[k]}</dd>
                </div>
              ))}
            </dl>
            <p>
              Origin{provider ? ' · ' + provider : ' · No supported remote'}
              {origin && <code>{origin}</code>}
            </p>
          </div>
        </>
      ) : (
        <div className="block">
          <b className={result.state === 'folder' ? '' : 'warn'}>{labels[result.state]}</b>
          <p>{help[result.state]}</p>
        </div>
      )}
      {result && (
        <small className="block">
          Checked <Stamp iso={result.refreshedAt} /> · Read only
          {'branch' in result && (
            <span> · Isolated Git view excludes external settings and submodule changes.</span>
          )}
        </small>
      )}
    </section>
  )
}

export function Projects({ catalog, change, disabled }: Props) {
  const { projects, activeProjectId } = catalog
  const [query, search] = useState('')
  const [filter, setFilter] = useState<(typeof filters)[number]>('Projects')
  const [sort, setSort] = useState('Recent')
  const [preview, choose] = useState<string | null>(null)
  const [dialog, edit] = useState<{ mode: Mode; revision: number; project?: c.Project }>()
  const mode = dialog?.mode
  const [error, report] = useState('')
  const [attempt, retry] = useState(0)
  const [completed, finish] = useState('')
  const [observations, observe] = useState<
    Record<string, { path: string; revision: number; result: c.Inspection }>
  >({})
  const { revision } = catalog
  const previousActive = useRef(activeProjectId)
  useLayoutEffect(() => {
    if (activeProjectId && activeProjectId !== previousActive.current) choose(activeProjectId)
    previousActive.current = activeProjectId
  }, [activeProjectId])
  const detail = useRef<HTMLElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const term = query.trim().toLowerCase()
  const rows = projects
    .filter(
      (p) =>
        p.archived === (filter === 'Archived') &&
        (filter !== 'Favorites' || p.favorite) &&
        [p.name, p.description, p.kind, ...p.tags].some((s) => s.toLowerCase().includes(term)),
    )
    .sort((a, b) =>
      sort === 'Name'
        ? a.name.localeCompare(b.name)
        : (sort === 'Recent' ? (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? '') : 0) ||
          b.updatedAt.localeCompare(a.updatedAt),
    )
  const current =
    rows.find((p) => p.id === preview) ?? rows.find((p) => p.id === activeProjectId) ?? rows[0]
  const key = current?.id,
    path = current?.path,
    archived = current?.archived
  const selected = key && key === activeProjectId
  const check = [key, path, archived, revision, attempt].join(':')
  const [expanded, setExpanded] = useState(false)
  const recorded = (p: c.Project) =>
    observations[p.id]?.path === p.path && observations[p.id]?.revision === revision
      ? observations[p.id]?.result
      : undefined
  useEffect(() => {
    if (!key || !path || archived) return
    let stale = false
    async function read() {
      try {
        const result = await request(c.inspection, 'projects/' + key + '/repository', undefined, true)
        if (!stale && key && path) observe((old) => ({ ...old, [key]: { path, revision, result } }))
      } catch {
        if (!stale && key) {
          observe((old) => {
            const next = { ...old }
            delete next[key]
            return next
          })
          report('Couldn’t refresh this folder. Check its registration and try again.')
        }
      } finally {
        if (!stale) finish(check)
      }
    }
    void read()
    return () => {
      stale = true
    }
  }, [key, path, archived, check, revision])
  useEffect(() => {
    if (expanded && key && !document.activeElement?.closest('.projectFilters,.projectSearch'))
      detail.current?.focus()
  }, [expanded, key])
  function open(value: Mode) {
    report('')
    edit({ mode: value, revision: catalog.revision, project: current })
  }
  function close() {
    edit(undefined)
    report('')
  }
  async function update(endpoint: string, body: object, after?: (data: c.Catalog) => void) {
    report('')
    try {
      const result = await change(endpoint, body)
      close()
      after?.(result)
    } catch (e) {
      report(
        e instanceof c.Problem && e.message === 'DUPLICATE'
          ? 'Folder already registered. Check archived projects too.'
          : e instanceof c.Problem && e.message === 'NOT_FOUND'
            ? 'Project unavailable. Return to the list.'
            : explain(e),
      )
    }
  }
  function save(fields?: c.ProjectInput) {
    if (!dialog || dialog.revision !== catalog.revision || dialog.project?.id !== key) {
      report('Projects changed. Close this dialog and check your selection.')
      return
    }
    const adding = mode === 'add'
    const endpoint = adding ? 'projects' : 'projects/' + key + (mode === 'remove' ? '/remove' : '')
    void update(
      endpoint,
      fields ? { fields } : mode === 'remove' ? { confirm: true } : { archived: true },
      (result) => {
        search('')
        setFilter(mode === 'archive' || (mode === 'edit' && archived) ? 'Archived' : 'Projects')
        choose(adding ? (result.projects[0]?.id ?? null) : mode === 'remove' ? null : (key ?? null))
        setExpanded(mode !== 'remove')
        if (mode === 'edit') retry((n) => n + 1)
        if (mode === 'remove') add.current?.focus()
      },
    )
  }
  function back() {
    setExpanded(false)
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>('.projectPick[aria-pressed=true]')?.focus(),
    )
  }
  return (
    <div className={'top projects' + (expanded && current ? ' inspecting' : '')}>
      <div className="between headline">
        <h1>Projects</h1>
        <button
          type="button"
          ref={add}
          disabled={disabled}
          className="primary"
          onClick={() => open('add')}
        >
          <FolderPlus />
          Add project
        </button>
      </div>
      {!mode && error && <p role="alert">{error}</p>}
      {!projects.length ? (
        <div className="empty box projectWelcome">
          <FolderGit2 />
          <h2>Your first workspace</h2>
          <p>Add a local folder to check its Git status and keep its conversations together.</p>
        </div>
      ) : (
        <div className="projectGrid">
          <section aria-label="Project collection" className="projectList">
            <label className="projectSearch">
              <Search aria-hidden="true" />
              <input
                name="search"
                type="search"
                aria-label="Search projects"
                placeholder="Search projects and tags…"
                autoComplete="off"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div className="between projectFilters">
              <select
                aria-label="Filter projects"
                value={filter}
                onChange={(e) => setFilter(e.target.value as typeof filter)}
              >
                {filters.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="Recent">Last opened</option>
                <option value="Name">Name</option>
                <option value="Updated">Last updated</option>
              </select>
            </div>
            <div className="box">
              {!rows.length && (
                <div className="empty">
                  <Search />
                  <h3>No matching projects</h3>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      search('')
                      setFilter('Projects')
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              )}
              {rows.map((p) => {
                const r = recorded(p)
                return (
                  <div key={p.id} className="projectRow">
                    <button
                      className="projectPick"
                      aria-label={'Inspect ' + p.name}
                      type="button"
                      aria-pressed={key === p.id}
                      onClick={() => {
                        choose(p.id)
                        setExpanded(true)
                        report('')
                      }}
                    >
                      <span className="line">
                        <Folder />
                        {p.name}
                        {p.id === activeProjectId && <span className="mode">Active</span>}
                      </span>
                      {p.description && <span className="brief">{p.description}</span>}
                      <small>
                        {p.archived
                          ? 'Archived'
                          : r
                            ? ('branch' in r ? (r.branch ?? 'Detached') + ' · ' : '') + labels[r.state]
                            : 'Not checked'}
                      </small>
                      <small>
                        {p.lastOpenedAt ? 'Opened' : 'Updated'}{' '}
                        <Stamp iso={p.lastOpenedAt ?? p.updatedAt} />
                      </small>
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      className="quiet favorite"
                      aria-pressed={p.favorite}
                      aria-label={'Favorite ' + p.name}
                      onClick={() => void update('projects/' + p.id, { favorite: !p.favorite })}
                    >
                      <Star fill={p.favorite ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
          {current && (
            <section ref={detail} tabIndex={-1} aria-label="Project details" className="projectDetail">
              <button className="quiet projectBack" type="button" onClick={back}>
                <ArrowLeft />
                All projects
              </button>
              <div className="between">
                <span className="overline">
                  {archived ? 'Archived' : selected ? 'Active project' : 'Project overview'}
                </span>
                <button type="button" className="quiet" disabled={disabled} onClick={() => open('edit')}>
                  <Pencil />
                  Edit project
                </button>
              </div>
              <h2>{current.name}</h2>
              {current.description && <p>{current.description}</p>}
              <div className="tags">
                <span>{current.kind}</span>
                {current.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
              <div className="line projectActions">
                {archived ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void update('projects/' + key, { archived: false }, () => setFilter('Projects'))
                    }
                  >
                    <ArchiveRestore />
                    Restore project
                  </button>
                ) : selected ? (
                  <>
                    <a className="quiet" href={'#/knowledge/' + key}>
                      Project knowledge
                    </a>
                    <a className="quiet" href={'#/tasks/'+key}>Project tasks</a>
                    <a className="quiet" href={'#/skills/' + key}>
                      Project skills
                    </a>
                    <a href="#/conversations" className="primary">
                      <MessagesSquare />
                      Project conversations
                      <ArrowRight />
                    </a>
                  </>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={disabled}
                    onClick={() => void update('projects/active', { projectId: key })}
                  >
                    Open project
                    <ArrowRight />
                  </button>
                )}
              </div>
              {!archived && (
                <RepositoryViews
                  key={current.id + revision}
                  scope={{ id: current.id, revision }}
                  disabled={disabled}
                >
                  <Repository
                    result={recorded(current)}
                    refresh={() => {
                      report('')
                      retry((n) => n + 1)
                    }}
                    loading={completed !== check}
                    disabled={disabled}
                  />
                </RepositoryViews>
              )}
              <dl className="projectMeta">
                <div>
                  <dt>Local folder</dt>
                  <dd>
                    <code>{current.path}</code>
                  </dd>
                </div>
                <div>
                  <dt>Registered</dt>
                  <dd>
                    <Stamp iso={current.createdAt} />
                  </dd>
                </div>
                <div>
                  <dt>Last opened</dt>
                  <dd>{current.lastOpenedAt ? <Stamp iso={current.lastOpenedAt} /> : 'Never'}</dd>
                </div>
                <div>
                  <dt>Record updated</dt>
                  <dd>
                    <Stamp iso={current.updatedAt} />
                  </dd>
                </div>
                {current.remote && (
                  <div>
                    <dt>Repository URL</dt>
                    <dd>{current.remote}</dd>
                  </div>
                )}
                {(current.preferredProvider || current.preferredModel) && (
                  <div>
                    <dt>Preferences only</dt>
                    <dd>
                      {[
                        current.preferredProvider && providers[current.preferredProvider],
                        current.preferredModel,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                )}
              </dl>
              <div className="line projectActions">
                {!archived && (
                  <button
                    className="quiet"
                    type="button"
                    disabled={disabled}
                    onClick={() => open('archive')}
                  >
                    <Archive />
                    Archive
                  </button>
                )}
                <button
                  className="quiet failure"
                  type="button"
                  disabled={disabled}
                  onClick={() => open('remove')}
                >
                  <Trash2 />
                  Remove registration
                </button>
              </div>
            </section>
          )}
        </div>
      )}
      {mode && (
        <Editor
          mode={mode}
          project={dialog.project}
          save={save}
          error={error}
          disabled={disabled}
          cancel={close}
        />
      )}
    </div>
  )
}
