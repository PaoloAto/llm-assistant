import { useEffect, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  File,
  FolderClosed,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  History,
  RefreshCw,
  FolderTree,
} from 'lucide-react'
import * as c from '@jarvis/contracts'
import { request } from './client.ts'
import { Stamp } from './ui.tsx'

type Scope = { id: string; revision: number }
const sections = {
  changes: { label: 'Changes', heading: 'Changed files', icon: GitCompare },
  history: { label: 'History', heading: 'Recent commits', icon: History },
  branches: { label: 'Branches', heading: 'Local branches', icon: GitBranch },
  structure: { label: 'Structure', heading: 'Project structure', icon: FolderTree },
}
const views = Object.keys(sections) as (keyof typeof sections)[]
const notices = {
  unavailable: 'Folder unavailable or changed. Check its registration and refresh.',
  timeout: 'Inspection timed out. Try again when the project is idle.',
  busy: 'Two inspections are in progress. Refresh shortly.',
  stale: 'Selection expired. Refresh to see the latest changes.',
  restricted: 'This layout or file cannot be inspected safely.',
  failed: 'Unable to read local data. Check permissions and repository integrity.',
  'too-large': 'The inspection exceeded its size limit.',
  folder: 'No Git repository here. You can still explore Structure.',
  'no-git': 'No trusted Git installation available.',
}
function Read({
  scope,
  view,
  folder,
  selection,
  side,
  children,
}: {
  scope: Scope
  view: c.PanelRequest['view']
  folder?: string
  selection?: string
  side?: 'staged' | 'working'
  children: (result: Exclude<c.Panel, { view: 'notice' }>) => ReactNode
}) {
  const { id, revision } = scope
  const [data, setData] = useState<c.Panel>()
  // Parents key each read by its selection. A delayed response cannot populate
  // a new project, registry revision, section, refresh or folder.
  useEffect(() => {
    let current = true
    request(c.panel, 'projects/' + id + '/inspect', { view, revision, folder, selection, side })
      .then((next) => {
        if (current) setData(next)
      })
      .catch(() => {
        if (current) setData({ view: 'notice', reason: 'unavailable' })
      })
    return () => {
      current = false
    }
  }, [id, revision, view, folder, selection, side])
  if (!data)
    return (
      <p className="repoNote" role="status">
        Reading local {view}…
      </p>
    )
  if (data.view === 'notice' || data.view !== view || (data.view === 'diff' && data.side !== side))
    return (
      <p className="repoNote warn" role="status">
        {notices[data.view === 'notice' ? data.reason : 'failed']}
      </p>
    )
  return (
    <>
      {children(data)}
      {data.truncated && (
        <p role="status" className="repoNote warn">
          {data.view === 'diff' ? 'Patch truncated.' : 'Partial list. Inspection limit reached.'}
        </p>
      )}
    </>
  )
}

function Tree({ scope, data }: { scope: Scope; data: c.Result<'structure'> }) {
  return (
    <>
      <ul className="folderList">
        {data.rows.map((entry) => (
          <li key={entry.name}>
            {entry.folder ? (
              <Directory scope={scope} name={entry.name} folder={entry.folder} />
            ) : (
              <span className="line">
                {entry.type === 'file' ? <File /> : <FolderClosed />}
                <bdi>{entry.name}</bdi>
                {(entry.hint || entry.type === 'directory') && (
                  <small>{entry.hint ?? 'Depth limit'}</small>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {data.omitted && (
        <small className="repoNote">Some entries hidden by local safety and size rules.</small>
      )}
      {!data.rows.length && !data.truncated && <p className="repoNote">No visible entries.</p>}
    </>
  )
}
function Directory({ scope, name, folder }: { scope: Scope; name: string; folder: string }) {
  const [open, toggle] = useState(false)
  const [loaded, load] = useState(false)
  return (
    <>
      <button
        type="button"
        className="quiet"
        aria-expanded={open}
        onClick={() => {
          load(true)
          toggle(!open)
        }}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        {open ? <FolderOpen /> : <FolderClosed />}
        <bdi>{name}</bdi>
      </button>
      {loaded && (
        <div hidden={!open}>
          <Read scope={scope} view="structure" folder={folder}>
            {(result) => result.view === 'structure' && <Tree scope={scope} data={result} />}
          </Read>
        </div>
      )}
    </>
  )
}
function Diff({ data }: { data: c.Result<'diff'> }) {
  if (data.binary)
    return (
      <p role="status" className="repoNote">
        Binary change · preview unavailable
      </p>
    )
  const lines = data.lines.map((text, i) => ({ text, number: i + 1 }))
  return (
    <section
      className="patch"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: allow keyboard scrolling through long patches.
      tabIndex={0}
      aria-label={data.side === 'staged' ? 'Staged patch' : 'Working tree patch'}
    >
      {lines.map(({ number, text }) => (
        <code
          key={number}
          className={
            text.startsWith('@@')
              ? 'context'
              : text[0] === '+'
                ? 'added'
                : text[0] === '-'
                  ? 'deleted'
                  : ''
          }
        >
          {text + '\n'}
        </code>
      ))}
    </section>
  )
}

function Changes({ data, scope }: { data: c.Result<'changes'>; scope: Scope }) {
  const [chosen, choose] = useState<{ selection: string; side: 'staged' | 'working' }>()
  if (!data.rows.length) return <p className="repoNote">No changes in the isolated Git view.</p>
  return (
    <>
      <p className="repoNote">
        Choose a diff to preview it locally. Patches can contain sensitive data.
      </p>
      <ul className="repoList">
        {data.rows.map(({ name, index, worktree, selection }, i) => {
          const active = chosen && chosen.selection === selection ? chosen : undefined
          return (
            <li key={selection ?? i}>
              <div className="changeRow">
                <div>
                  <code dir="auto">{name}</code>
                  <div className="fileState">
                    {index && <span>Staged · {index}</span>}
                    {worktree && <span>Working · {worktree}</span>}
                  </div>
                </div>
                <div className="line">
                  {selection &&
                    (['staged', 'working'] as const).map((side) => {
                      const status = side === 'staged' ? index : worktree
                      if (!status || !['added', 'deleted', 'modified'].includes(status)) return null
                      const text = side === 'staged' ? 'Staged diff' : 'Working diff'
                      const open = active?.side === side
                      return (
                        <button
                          type="button"
                          key={side}
                          aria-label={text + ' for ' + name}
                          aria-expanded={open}
                          onClick={() => choose(open ? undefined : { selection, side })}
                        >
                          {text}
                          {open ? <ChevronDown /> : <ChevronRight />}
                        </button>
                      )
                    })}
                  {!selection && <small>No preview</small>}
                </div>
              </div>
              {active && (
                <Read key={active.side} scope={scope} view="diff" {...active}>
                  {(r) => r.view === 'diff' && <Diff data={r} />}
                </Read>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Contents({ data, scope }: { data: Exclude<c.Panel, { view: 'notice' }>; scope: Scope }) {
  switch (data.view) {
    case 'changes':
      return <Changes scope={scope} data={data} />
    case 'history':
      return data.rows.length ? (
        <ol className="repoList">
          {data.rows.map((commit) => (
            <li key={commit.oid}>
              <div className="line">
                <GitCommitHorizontal />
                <code title={commit.oid}>{commit.oid.slice(0, 8)}</code>
                {commit.parents.length > 1 && <small>Merge</small>}
                <small>
                  <Stamp iso={commit.time} />
                </small>
              </div>
              <strong dir="auto">{commit.subject ?? 'Subject unavailable'}</strong>
            </li>
          ))}
        </ol>
      ) : (
        <p className="repoNote">No commits yet.</p>
      )
    case 'branches':
      return (
        <>
          {!data.head && <p className="repoNote">Detached HEAD · {data.tip?.slice(0, 8)}</p>}
          {!data.tip && <p className="repoNote">{data.head} has no commits yet.</p>}
          <ul className="repoList">
            {data.rows.map((branch) => (
              <li key={branch.name}>
                <div className="line">
                  <GitBranch />
                  <strong dir="auto">{branch.name}</strong>
                  {branch.current && <span className="state green">Current</span>}
                </div>
                <div className="line">
                  <code title={branch.oid}>{branch.oid.slice(0, 8)}</code>
                  <small>
                    <Stamp iso={branch.time} />
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </>
      )
    case 'structure':
      return <Tree scope={scope} data={data} />
    default:
      return null
  }
}
export function RepositoryViews({
  scope,
  children,
  disabled,
}: {
  scope: Scope
  children: ReactNode
  disabled: boolean
}) {
  const [view, select] = useState<'overview' | keyof typeof sections>('overview')
  const [version, refresh] = useState(0)
  const current = view === 'overview' ? null : sections[view]
  return (
    <>
      <fieldset aria-label="Project sections" className="repoNav">
        <button type="button" aria-pressed={view === 'overview'} onClick={() => select('overview')}>
          Overview
        </button>
        {views.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={view === item}
            disabled={disabled}
            onClick={() => select(item)}
          >
            {sections[item].label}
          </button>
        ))}
      </fieldset>
      {view !== 'overview' && current ? (
        <section className="box repository repoPanel" aria-label={current.heading}>
          <div className="block between">
            <h3 className="line">
              <current.icon />
              {current.heading}
            </h3>
            <button
              type="button"
              className="quiet"
              aria-label={'Refresh ' + view}
              disabled={disabled}
              onClick={() => refresh((v) => v + 1)}
            >
              <RefreshCw />
              Refresh
            </button>
          </div>
          <div className="repoScroll" key={view + version}>
            <Read scope={scope} view={view}>
              {(data) => <Contents scope={scope} data={data} />}
            </Read>
          </div>
          <small className="block">Local snapshot · Read only</small>
        </section>
      ) : (
        children
      )}
    </>
  )
}
