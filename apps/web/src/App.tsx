import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Box,
  ChevronRight,
  CircleAlert,
  Cpu,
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

const pages = [
  ['overview', 'Overview', LayoutDashboard],
  ['conversations', 'Conversations', MessagesSquare],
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
  const { data, connected, problem, setData } = useWorkspace(key)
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
    create: () =>
      action(async () => {
        const row = await request(c.conversation, 'conversations', {
          provider: 'mock',
          requestId: crypto.randomUUID(),
        })
        location.hash = href(row.id)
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
        setData((old) => (old ? { ...old, settings } : old))
      }),
  }
  return (
    <Workspace {...{ data, page, connected, actions, busy, error: problem || error, selected: key }} />
  )
}
export type Actions = {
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
            Workspace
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
              <Conversations {...{ data, selected, actions, disabled, connected, error }} />
            ) : (
              <div key={page} className="scroll">
                {page === 'overview' && <Overview {...{ data, connected, disabled, actions, error }} />}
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
