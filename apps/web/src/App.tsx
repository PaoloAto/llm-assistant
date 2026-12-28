import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Box,
  BookOpen,
  Layers,
  ListChecks,
  ChevronRight,
  CircleAlert,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  MessagesSquare,
  PanelLeft,
  Settings2,
} from 'lucide-react'
import * as c from '@jarvis/contracts'
import { explain, request, useWorkspace, type Snapshot } from './client.ts'
import { Core, href } from './ui.tsx'
import { Conversations } from './Conversations.tsx'
import { Overview, Providers, Settings } from './Pages.tsx'
import { Projects } from './Projects.tsx'
import { Knowledge } from './Knowledge.tsx'
import { Skills } from './Skills.tsx'
import { Tasks } from './Tasks.tsx'

const pages = [
  ['overview', 'Overview', LayoutDashboard],
  ['conversations', 'Conversations', MessagesSquare],
  ['projects', 'Projects', FolderKanban],
  ['knowledge', 'Knowledge', BookOpen],
  ['skills', 'Skills', Layers],
  ['tasks', 'Tasks', ListChecks],
  ['providers', 'Providers', Cpu],
  ['settings', 'Settings', Settings2],
] as const
type Page = (typeof pages)[number][0]

type Preference = Partial<
  Pick<c.Settings, 'theme' | 'reducedMotion' | 'sidebarCollapsed' | 'enterToSend'>
>
function route() {
  const [, name, key] = location.hash.split('/')
  return {
    page: pages.find((item) => item[0] === name)?.[0] ?? 'overview',
    key: name === 'conversations' ? (c.id.safeParse(key).data ?? null) : null,
  }
}

export function App() {
  const [{ page, key }, navigate] = useState(route)
  const { data, connected, problem, settingsSaved, projectsSaved } = useWorkspace(key)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    function move() {
      navigate(route())
      setError('')
    }
    window.addEventListener('hashchange', move)
    return () => window.removeEventListener('hashchange', move)
  }, [])
  async function action(fn: () => Promise<void>) {
    if (pending.current || !connected) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(explain(e))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const actions = {
    project: async (path: string, body: object) => {
      if (pending.current || !connected || !data?.catalog) throw new c.Problem('BUSY')
      pending.current = true
      setBusy(true)
      setError('')
      try {
        const catalog = await request(c.catalog, path, { ...body, revision: data.catalog.revision })
        projectsSaved(catalog)
        if (catalog.activeProjectId !== data.catalog.activeProjectId && route().key)
          location.hash = '#/conversations'
        return catalog
      } finally {
        pending.current = false
        setBusy(false)
      }
    },
    select: (projectId: string | null) =>
      void actions
        .project('projects/active', { projectId })
        .then(() => {
          if (location.hash.startsWith('#/tasks/')) location.hash = '#/tasks'
        })
        .catch((e) => setError(explain(e))),
    create: () =>
      action(async () => {
        const before = location.hash
        const row = await request(c.conversation, 'conversations', {
          provider: 'mock',
          projectId: data?.catalog?.activeProjectId,
          requestId: crypto.randomUUID(),
        })
        if (location.hash === before) location.hash = href(row.id)
      }),
    refresh: () =>
      action(async () => {
        await request(c.providers, 'providers/codex/diagnostics', {})
      }),
    send: (content: string, sent: () => void) =>
      action(async () => {
        await request(c.conversation, 'conversations/' + key + '/messages', {
          requestId: crypto.randomUUID(),
          content,
        })
        sent()
      }),
    cancel: (turnId: string) =>
      action(async () => {
        await request(c.conversation, 'conversations/' + key + '/cancel', { turnId })
      }),
    save: (change: Preference) =>
      action(async () => {
        const settings = await request(c.settings, 'settings', {
          provider: 'mock',
          enterToSend: data?.settings.enterToSend,
          ...change,
        })
        settingsSaved(settings)
      }),
  }
  return (
    <Workspace {...{ data, page, connected, actions, busy, error: problem || error, selected: key }} />
  )
}
export type Actions = {
  project?: (path: string, body: object) => Promise<c.Catalog>
  select?: (projectId: string | null) => void
  create: () => void
  refresh: () => void
  send: (content: string, sent: () => void) => void
  cancel: (id: string) => void
  save: (change: Preference) => void
}
type Props = {
  data?: Snapshot
  page: Page
  selected: string | null
  connected: boolean
  busy: boolean
  error: string
  actions: Actions
}

export function Workspace({ data, page, selected, connected, busy, error, actions }: Props) {
  const disabled = busy || !connected
  const collapsed = data?.settings.sidebarCollapsed ?? false
  const title = pages.find((item) => item[0] === page)?.[1]
  const main = useRef<HTMLElement>(null)
  const previous = useRef({ page, selected })
  useLayoutEffect(() => {
    if (!data?.settings) return
    document.documentElement.dataset.theme = data.settings.theme
    document.documentElement.dataset.reduced = String(data.settings.reducedMotion)
  }, [data?.settings])
  useLayoutEffect(() => {
    if (previous.current.page !== page || previous.current.selected !== selected) {
      const back = previous.current.selected
      previous.current = { page, selected }
      const link =
        page === 'conversations' && !selected && back
          ? main.current?.querySelector<HTMLAnchorElement>('.threadList a[href="' + href(back) + '"]')
          : null
      if (link) link.focus()
      else main.current?.focus({ preventScroll: true })
    }
  }, [page, selected])
  return (
    <div className={'shell' + (collapsed ? ' collapsed' : '')}>
      <button type="button" className="skip" onClick={() => main.current?.focus()}>
        Skip to content
      </button>
      <aside className="rail">
        <a className="logo" aria-label="JARVIS home" href="#/overview">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <path d="M12 1 22 6.5v11L12 23 2 17.5v-11Z M6.5 8.5h9V15L12 17l-3.5-2v-2.5" />
          </svg>
          <span>JARVIS</span>
        </a>
        <nav aria-label="Main" id="primary">
          {pages.map(([name, label, Icon]) => (
            <a
              className="nav"
              key={name}
              href={'#/' + name}
              aria-current={page === name ? 'page' : undefined}
              aria-label={label}
              title={label}
            >
              <Icon />
              <span>{label}</span>
            </a>
          ))}
        </nav>
        <div className="base">
          <div className={'connection ' + (connected ? 'green' : 'warn')} role="status">
            <i className="dot" />
            {connected ? 'Connected' : error ? 'Disconnected' : 'Connecting…'}
          </div>
          <small>Local workspace</small>
        </div>
      </aside>
      <div className="stage">
        <header className="toolbar">
          <div className="line">
            <button
              type="button"
              className="quiet toggle"
              aria-label={(collapsed ? 'Expand' : 'Collapse') + ' sidebar'}
              aria-expanded={!collapsed}
              aria-controls="primary"
              disabled={disabled || !data}
              onClick={() => actions.save({ sidebarCollapsed: !collapsed })}
            >
              <PanelLeft />
            </button>
            {!data?.catalog?.projects.length && 'Workspace'}
            {!!data?.catalog?.projects.length && <Switcher {...{ data, actions, disabled }} />}
            <ChevronRight />
            <b>{title}</b>
          </div>
          <div className="line">
            <span role="status" className={'railStatus ' + (connected ? 'green' : 'warn')}>
              <i className="dot" />
              {connected ? 'Connected' : error ? 'Disconnected' : 'Connecting…'}
            </span>
            <span className="mode">
              <Box />
              Mock simulation
            </span>
          </div>
        </header>
        <main id="main" ref={main} tabIndex={-1} aria-label={title}>
          {!!data?.catalog?.projects.length && (
            <div className="mobileScope">
              <Switcher {...{ data, actions, disabled }} />
            </div>
          )}
          {error && (
            <div role="alert">
              <CircleAlert />
              {error}
              <button type="button" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          )}
          {!data && (
            <div className="empty" role="status">
              <Core state={error ? 'error' : 'starting'} />
              {!error && 'Opening local workspace…'}
            </div>
          )}
          {data &&
            (page === 'conversations' ? (
              <Conversations
                key={data.catalog?.activeProjectId ?? 'general'}
                {...{ data, selected, actions, disabled, connected, error }}
              />
            ) : (
              <div key={page} className="scroll">
                {page === 'overview' && <Overview {...{ data, connected, disabled, actions, error }} />}
                {page === 'projects' && data.catalog && actions.project && (
                  <Projects catalog={data.catalog} change={actions.project} disabled={disabled} />
                )}
                {page === 'knowledge' && data.catalog && (
                  <Knowledge catalog={data.catalog} disabled={disabled} />
                )}
                {page === 'tasks' && data.catalog && (
                  <Tasks
                    key={location.hash + data.catalog.revision}
                    catalog={data.catalog}
                    disabled={disabled}
                  />
                )}
                {page === 'skills' && data.catalog && (
                  <Skills catalog={data.catalog} disabled={disabled} />
                )}
                {page === 'providers' && (
                  <Providers
                    items={data.providers}
                    connected={connected}
                    disabled={disabled}
                    refresh={actions.refresh}
                  />
                )}
                {page === 'settings' && <Settings data={data} save={actions.save} disabled={disabled} />}
              </div>
            ))}
        </main>
      </div>
    </div>
  )
}

function Switcher({ data, actions, disabled }: { data: Snapshot; actions: Actions; disabled: boolean }) {
  return (
    <label className="workspaceChoice">
      <FolderKanban aria-hidden="true" />
      <select
        aria-label="Active workspace"
        disabled={disabled}
        value={data.catalog?.activeProjectId ?? ''}
        onChange={(e) => actions.select?.(e.target.value || null)}
      >
        <option value="">General workspace</option>
        {data.catalog?.projects
          .filter((p) => !p.archived)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
    </label>
  )
}
