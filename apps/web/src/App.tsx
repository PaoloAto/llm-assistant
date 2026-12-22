import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ChevronRight,
  CircleAlert,
  Cpu,
  Database,
  LayoutDashboard,
  MessageSquare,
  MessagesSquare,
  Plus,
  Radio,
  RefreshCw,
  Settings2,
  Square,
  ArrowUp,
  Terminal,
  Box,
  LockKeyhole,
  Hexagon,
  Orbit,
  Sparkles,
  HardDrive,
  Server,
  type LucideIcon,
} from 'lucide-react'
import * as c from '@jarvis/contracts'
import { explain, request, useWorkspace, type Snapshot } from './client.ts'

const pages = [
  ['overview', 'Overview', LayoutDashboard],
  ['conversations', 'Conversations', MessagesSquare],
  ['providers', 'Providers', Cpu],
  ['settings', 'Settings', Settings2],
] as const
type Page = (typeof pages)[number][0]
const href = (id: string) => '#/conversations/' + id
const format = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const stamp = (iso: string) => <time dateTime={iso}>{format.format(new Date(iso))}</time>
const marks: LucideIcon[] = [Box, Orbit, Sparkles, Hexagon]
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
    save: (enterToSend: boolean) =>
      action(async () => {
        const settings = await request(c.settings, 'settings', { provider: 'mock', enterToSend })
        setData((old) => (old ? { ...old, settings } : old))
      }),
  }
  return (
    <Workspace {...{ data, page, connected, actions, busy, error: problem || error, selected: key }} />
  )
}
type Actions = {
  create: () => void
  refresh: () => void
  send: (content: string, sent: () => void) => void
  cancel: (id: string) => void
  save: (enter: boolean) => void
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
  const history = data?.history?.conversation.id === selected ? data.history : null
  const start = (
    <button type="button" className="primary" disabled={disabled} onClick={actions.create}>
      <Plus />
      New conversation
    </button>
  )
  const active = pages.find((item) => item[0] === page)
  return (
    <div className="shell">
      <button type="button" className="skip" onClick={() => document.getElementById('main')?.focus()}>
        Skip to content
      </button>
      <aside>
        <a className="brand" href="#/overview">
          <img src={new URL('./mark.svg', import.meta.url).href} width="40" height="40" alt="" />
          JARVIS
        </a>
        <nav aria-label="Main">
          {pages.map(([name, label, Icon]) => (
            <a key={name} href={'#/' + name} aria-current={page === name ? 'page' : undefined}>
              <Icon />
              {label}
            </a>
          ))}
        </nav>
        <div className="local">
          <HardDrive />
          <div>
            Local workspace<small>Stored on this device</small>
          </div>
        </div>
      </aside>
      <main id="main" tabIndex={-1}>
        <header>
          <h1>{active?.[1]}</h1>
          <span className={'connection ' + (connected ? 'green' : 'amber')}>
            <i />
            {connected ? 'Connected' : 'Connecting…'}
          </span>
        </header>
        {error && (
          <div role="alert">
            <CircleAlert />
            {error}
            <button type="button" onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        )}
        {!data && !error && <p role="status">Opening local workspace…</p>}
        {data && page === 'overview' && (
          <>
            <section className="hero">
              <Signal />
              <div className="intro">
                <span className="eyebrow">
                  <Radio /> Mock provider
                </span>
                <h2>{connected ? 'Workspace ready' : 'Reconnecting…'}</h2>
                <p>Try a simulated conversation. Messages stay on this device.</p>
                {start}
              </div>
            </section>
            <div className="telemetry">
              <span>
                <Server /> Local server <strong>{connected ? 'Running' : 'Unknown'}</strong>
              </span>
              <span>
                <Database /> SQLite <strong>{connected ? data.status.storage : 'Unknown'}</strong>
              </span>
              <span>
                <LockKeyhole /> Native execution <strong>Blocked</strong>
              </span>
            </div>
            <div className="grid">
              <section className="panel">
                <div className="row">
                  <h2>Recent conversations</h2>
                  <a href="#/conversations">
                    View all <ArrowRight />
                  </a>
                </div>
                <Threads rows={data.list.slice(0, 5)} selected={null} />
              </section>
              <section className="panel">
                <div className="row">
                  <h2>Providers</h2>
                  <a href="#/providers">
                    Details <ArrowRight />
                  </a>
                </div>
                <ProviderRows providers={data.providers} />
              </section>
            </div>
          </>
        )}
        {data && page === 'conversations' && (
          <div className="chat">
            <section className="panel threads">
              {start}
              <Threads rows={data.list} selected={selected} />
            </section>
            <section className="panel dialogue">
              <div className="row">
                <span className="identity">
                  <Box />
                  Mock
                </span>
                <span className="tag">Simulation</span>
              </div>
              {history ? (
                <Chat
                  key={history.conversation.id}
                  history={history}
                  enter={data.settings.enterToSend}
                  disabled={disabled}
                  actions={actions}
                />
              ) : (
                <div className="empty">
                  <MessagesSquare />
                  <h2>{selected ? 'Opening conversation…' : 'Choose a conversation'}</h2>
                  {!selected && <p>Start a new conversation or open a saved one.</p>}
                </div>
              )}
            </section>
          </div>
        )}
        {data && page === 'providers' && (
          <Providers items={data.providers} disabled={disabled} refresh={actions.refresh} />
        )}
        {data && page === 'settings' && (
          <section className="panel prefs">
            <h2>Conversations</h2>
            <div className="row">
              <div>
                Default provider<small>Only the local simulation is enabled.</small>
              </div>
              <span className="tag">Mock</span>
            </div>
            <label className="row">
              <span>
                Send with Enter
                <small>
                  {data.settings.enterToSend
                    ? 'Use Shift + Enter for a new line.'
                    : 'Use the Send button to submit.'}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={data.settings.enterToSend}
                disabled={disabled}
                checked={data.settings.enterToSend}
                onChange={(e) => actions.save(e.target.checked)}
              />
            </label>
            <h2>Local storage</h2>
            <p>
              Conversations and preferences are saved in SQLite on this device. Anyone with access to
              your operating system account can read them.
            </p>
            <div className="row">
              <span>Database schema</span>
              <strong>Version {data.status.schema}</strong>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}

function Threads({ rows, selected }: { rows: c.Summary[]; selected: string | null }) {
  if (!rows.length)
    return (
      <div className="empty">
        <MessageSquare />
        <h3>No conversations yet</h3>
        <p>New conversations will appear here.</p>
      </div>
    )
  return (
    <div className="threadList">
      {rows.map((row) => (
        <a key={row.id} href={href(row.id)} aria-current={row.id === selected ? 'true' : undefined}>
          <MessageSquare />
          <span>
            <b>{row.title}</b>
            <small>
              {stamp(row.updatedAt)} · {row.status}
            </small>
          </span>
          <ChevronRight />
        </a>
      ))}
    </div>
  )
}

function ProviderRows({ providers }: { providers: c.Providers }) {
  return providers.map((item, i) => {
    const Icon = marks[i] ?? Box
    return (
      <div key={item.id} className="provider row">
        <span className={'symbol ' + item.id}>
          <Icon />
        </span>
        <span>
          {item.name}
          {item.id === 'codex' && <small>Diagnostics {item.observation.diagnostic}</small>}
        </span>
        <span className={'status ' + item.execution}>
          <i />
          {item.execution}
        </span>
      </div>
    )
  })
}

function Providers({
  items,
  disabled,
  refresh,
}: {
  items: c.Providers
  disabled: boolean
  refresh: () => void
}) {
  const o = items[1].observation
  return (
    <div className="grid providerGrid">
      <section className="panel">
        <h2>Provider access</h2>
        <ProviderRows providers={items} />
        <p>
          Mock runs locally with no external usage. Antigravity, Gemini and Claude are planned
          integrations.
        </p>
      </section>
      <section className="panel">
        <div className="row">
          <h2>Codex diagnostics</h2>
          <span className="tag blocked">Read only</span>
        </div>
        <dl>
          {Object.entries({
            'Codex CLI': o.version ?? o.installed,
            Authentication: o.auth,
            'Reported plan': o.plan,
            'Provider route': o.route.replaceAll('_', ' ').toLowerCase(),
            'Visible models': o.models ?? 'Unknown',
            'Ordinary usage':
              o.ordinaryUsage === null ? 'Unknown' : o.ordinaryUsage ? 'Allowed' : 'Unavailable',
            Billing: items[1].billing,
          }).map(([label, value]) => (
            <div className="row" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <h3>
          <LockKeyhole /> Native execution blocked
        </h3>
        <p>
          Workspace, entitlement, usage coverage, cost and tool isolation still need verification.
          Sign-in cannot authorize a turn.
        </p>
        <button type="button" disabled={disabled || o.diagnostic === 'checking'} onClick={refresh}>
          <RefreshCw />
          {o.diagnostic === 'checking' ? 'Checking…' : 'Refresh diagnostics'}
        </button>
        <small>Reads account metadata through Codex. No messages are sent.</small>
      </section>
    </div>
  )
}

function Chat({
  history,
  disabled,
  enter,
  actions,
}: {
  history: c.History
  disabled: boolean
  enter: boolean
  actions: Actions
}) {
  const [text, setText] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const turn = history.turns.at(-1)
  const active = turn?.status === 'running'
  const last = history.messages.at(-1)
  const progress = last?.content
  useEffect(() => {
    const el = log.current
    if (el && follow.current && progress !== undefined) el.scrollTop = el.scrollHeight
  }, [progress])
  function submit() {
    if (!active && !disabled && text.trim()) {
      follow.current = true
      actions.send(text, () => setText(''))
    }
  }
  return (
    <>
      <div
        className="history"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {!history.messages.length && (
          <div className="empty">
            <Terminal />
            <h2>Test the local stream</h2>
            <p>Send a message for a simulated reply. Type /fail to test recovery.</p>
          </div>
        )}
        {history.messages.map((m) => (
          <article key={m.id} className={m.role}>
            <h3>
              {m.role === 'user' ? 'You' : 'Mock · Simulated'} {stamp(m.createdAt)}
            </h3>
            <p>{m.content || (m.state === 'running' ? 'Waiting…' : 'No output')}</p>
            {m.role === 'assistant' && (
              <small>
                {m.state === 'failed' ? 'Failed · Send another message to try again.' : m.state}
              </small>
            )}
          </article>
        ))}
      </div>
      <span className="sr" role="status">
        {turn?.status}
      </span>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <textarea
          rows={2}
          maxLength={4000}
          name="message"
          autoComplete="off"
          aria-label="Message"
          placeholder="Message Mock…"
          value={text}
          readOnly={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (enter && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="row">
          <small>{enter ? 'Shift + Enter for a new line' : 'Enter for a new line'}</small>
          {active ? (
            <button
              type="button"
              key="cancel"
              disabled={disabled}
              onClick={() => actions.cancel(turn.id)}
            >
              <Square />
              Stop
            </button>
          ) : (
            <button type="submit" className="primary" key="send" disabled={disabled || !text.trim()}>
              Send <ArrowUp />
            </button>
          )}
        </div>
      </form>
    </>
  )
}

function Signal() {
  return (
    <svg className="signal" viewBox="0 0 530 260" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#3192ff" stopOpacity="0" />
          <stop offset=".43" stopColor="#53e9ff" />
          <stop offset=".82" stopColor="#7290ff" />
          <stop offset="1" stopColor="#9e82ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 46 }, (_, i) => {
        const t = i / 45
        return (
          <path
            key={t}
            d={`M0 ${152 + 40 * t} C135 ${92 + 220 * t},164 ${294 - 360 * t},262 ${125 + 25 * t} S398 ${-53 + 356 * t},555 ${153 - 85 * t}`}
            stroke="url(#wave)"
            opacity={0.78 - 0.52 * t}
            strokeWidth=".95"
          />
        )
      })}
    </svg>
  )
}
