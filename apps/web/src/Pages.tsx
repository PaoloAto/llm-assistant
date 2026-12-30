import {
  ArrowRight,
  Box,
  Database,
  LockKeyhole,
  RefreshCw,
  Server,
  Terminal,
  type LucideIcon,
} from 'lucide-react'
import { accountPolicy, type Providers as Catalog } from '@jarvis/contracts'
import type { Actions } from './App.tsx'
import type { Snapshot } from './client.ts'
import { Core, Start, Threads } from './ui.tsx'
import { WorkSummary } from './Tasks.tsx'

type Context = { data: Snapshot; connected: boolean; disabled: boolean; actions: Actions; error: string }
function Row({
  icon: Icon,
  name,
  value,
  tone = '',
}: {
  icon: LucideIcon
  name: string
  value: string
  tone?: string
}) {
  return (
    <div className="between">
      <span className="name">
        <Icon />
        {name}
      </span>
      <span className={'state ' + tone}>
        <i className="dot" />
        {value}
      </span>
    </div>
  )
}
function Heading({ title, link, path }: { title: string; link: string; path: string }) {
  return (
    <div className="between hdr">
      <h2>{title}</h2>
      <a href={'#/' + path} className="quiet">
        {link}
        <ArrowRight />
      </a>
    </div>
  )
}
function ProviderAccess({ items, connected }: { items: Catalog; connected: boolean }) {
  const [local, native] = items
  return (
    <div className="box access">
      <div className="block">
        <Row
          icon={Box}
          name={local.name}
          value={connected ? 'Enabled' : 'Offline'}
          tone={connected ? 'green' : 'warn'}
        />
        <p>Simulated replies, streaming and cancellation. No external usage.</p>
      </div>
      <div className="block">
        <Row icon={Terminal} name={native.name} value="Read only" tone="warn" />
        <p>
          {connected ? 'Diagnostics ' + native.observation.diagnostic : 'Stale diagnostics'}. Model
          access and workspace permissions remain unverified.
        </p>
        <div className="name fine">
          <LockKeyhole />
          Native execution blocked
        </div>
      </div>
    </div>
  )
}

export function Overview({ data, connected, disabled, actions, error }: Context) {
  const running = data.list.some((row) => row.status === 'running')
  const state = !connected
    ? error
      ? 'disconnected'
      : 'connecting'
    : error
      ? 'error'
      : running
        ? 'streaming'
        : 'ready'
  const labels = {
    disconnected: 'Workspace disconnected',
    connecting: 'Connecting…',
    error: 'Check the last action',
    streaming: 'Mock reply streaming',
    ready: 'Local simulation ready',
  }
  return (
    <div className="top">
      <div className="between headline">
        <h1>Overview</h1>
        <Start disabled={disabled} create={actions.create} />
      </div>
      <section className="signal">
        <Core state={state} />
        <div>
          <span className="overline">Mock provider</span>
          <h2 role="status">{labels[state]}</h2>
          <p>Messages stay on this device. Only Mock can reply.</p>
        </div>
        <div className="readout">
          <Row
            icon={Server}
            name="Local server"
            tone={connected ? 'green' : 'warn'}
            value={connected ? 'Connected' : 'Offline'}
          />
          <Row
            icon={Database}
            name="SQLite"
            tone={connected ? 'green' : ''}
            value={connected && data.status.storage === 'connected' ? 'Connected' : 'Unknown'}
          />
          <Row icon={LockKeyhole} name="Native execution" tone="warn" value="Blocked" />
        </div>
      </section>
      {data.catalog && (
        <WorkSummary
          key={data.catalog.activeProjectId ?? 'personal'}
          project={data.catalog.activeProjectId}
        />
      )}
      <div className="grid">
        <section>
          <Heading title="Recent conversations" link="View all" path="conversations" />
          <div className="box">
            <Threads rows={data.list.slice(0, 5)} selected={null} recent />
          </div>
        </section>
        <section>
          <Heading title="Provider access" link="Details" path="providers" />
          <ProviderAccess items={data.providers} connected={connected} />
          <a className="quiet" href="#/skills">
            Prepare an offline workflow <ArrowRight />
          </a>
          <small className="fine">Planned providers are listed under Providers.</small>
        </section>
      </div>
    </div>
  )
}

function Facts({ title, rows }: { title: string; rows: Record<string, string | number | null> }) {
  return (
    <section className="facts">
      <h3>{title}</h3>
      <dl>
        {Object.entries(rows).map(([label, value]) => (
          <div className="between" key={label}>
            <dt>{label}</dt>
            <dd>{value ?? 'Unknown'}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
export function Providers({
  items,
  connected,
  disabled,
  refresh,
}: {
  items: Catalog
  connected: boolean
  disabled: boolean
  refresh: Actions['refresh']
}) {
  const [, codex, ...planned] = items
  const o = codex.observation
  const checking = o.diagnostic === 'checking'
  const failure =
    o.failure &&
    {
      validation: 'Protocol validation failed. Client compatibility could not be verified.',
      unsupported: 'Unsupported Codex build or platform. Diagnostics are blocked.',
      route: 'The standard OpenAI route could not be verified. Diagnostics are blocked.',
    }[o.failure]
  const compatibility =
    o.failure === 'unsupported'
      ? 'Unsupported'
      : o.failure === 'validation'
        ? 'Validation failed'
        : o.compatibility === 'diagnostics'
          ? 'Read-only diagnostics'
          : 'Unverified'
  const usage = o.ordinaryUsage === null ? null : o.ordinaryUsage ? 'Available' : 'Unavailable'
  const auth = {
    chatgpt: 'ChatGPT',
    apiKey: 'API key',
    amazonBedrock: 'Amazon Bedrock',
    gcp: 'Google Cloud',
    none: 'Sign-in required',
    unknown: 'Unknown',
  }
  return (
    <div className="top providers">
      <h1>Providers</h1>
      <div className="grid">
        <section>
          <h2>Provider access</h2>
          <ProviderAccess items={items} connected={connected} />
          <h2>Planned integrations</h2>
          <div className="box">
            {planned.map((item) => (
              <div className="between block" key={item.id}>
                <b>{item.name}</b>
                <small>Planned</small>
              </div>
            ))}
          </div>
        </section>
        <section className="diagnostics">
          <h2>Codex diagnostics</h2>
          <div className="box">
            <div className="block">
              <div className="between">
                <strong className={failure ? 'warn' : ''} role="status">
                  {connected ? 'Diagnostics ' + o.diagnostic : 'Stale · last known results'}
                </strong>
                <button type="button" onClick={refresh} disabled={disabled || checking}>
                  <RefreshCw />
                  {checking ? 'Checking…' : 'Refresh diagnostics'}
                </button>
              </div>
              <p>
                {failure ??
                  (checking
                    ? 'Checking the local client…'
                    : o.diagnostic === 'unavailable'
                      ? 'No verified client response. Check the local installation.'
                      : 'These results describe the last check only.')}
              </p>
              <small>Refresh reads metadata through Codex. No messages are sent.</small>
            </div>
            <Facts
              title="Local client"
              rows={{
                Installation: o.installed,
                'CLI version': o.version,
                Compatibility: compatibility,
                'Provider route': o.route.replaceAll('_', ' ').toLowerCase(),
              }}
            />
            <Facts
              title="Account snapshot"
              rows={{
                Authentication: auth[o.auth],
                'Reported plan': o.plan,
                'Visible models': o.models,
                'Ordinary usage': usage,
              }}
            />
            <Facts
              title="Execution safeguards"
              rows={{
                Entitlement: 'Unverified',
                'Account-native usage': accountPolicy.normalUsage,
                Billing: codex.billing,
                'Workspace restrictions': 'Unknown',
                Authorization: 'No grant',
                'Native readiness': codex.execution,
              }}
            />
            <p className="block">
              Normal usage may consume configured credits. Compatibility, account routing,
              workspace permission, tool isolation and execution approval are still required.
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}

export function Settings({
  data,
  save,
  disabled,
}: {
  data: Snapshot
  save: Actions['save']
  disabled: boolean
}) {
  const s = data.settings
  function toggle(
    field: 'reducedMotion' | 'sidebarCollapsed' | 'enterToSend',
    name: string,
    hint: string,
  ) {
    return (
      <label className="between block">
        <span>
          {name}
          <small>{hint}</small>
        </span>
        <input
          name={field}
          type="checkbox"
          role="switch"
          aria-checked={s[field]}
          checked={s[field]}
          disabled={disabled}
          onChange={(e) => save({ [field]: e.target.checked })}
        />
      </label>
    )
  }
  return (
    <div className="top prefs">
      <h1>Settings</h1>
      <section>
        <h2>Appearance</h2>
        <div className="box">
          <label className="between block">
            <span>
              Theme<small>System follows your device.</small>
            </span>
            <select
              name="theme"
              aria-label="Theme"
              value={s.theme}
              disabled={disabled}
              onChange={(e) => {
                const theme = e.target.value
                if (theme === 'system' || theme === 'light' || theme === 'dark') save({ theme })
              }}
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </label>
          {toggle('reducedMotion', 'Reduce motion', 'Device motion restrictions always apply.')}
          {toggle('sidebarCollapsed', 'Collapse sidebar', 'Use compact navigation on desktop.')}
        </div>
      </section>
      <section>
        <h2>Conversations</h2>
        <div className="box">
          {toggle(
            'enterToSend',
            'Send with Enter',
            s.enterToSend ? 'Use Shift + Enter for a new line.' : 'Use the Send button to submit.',
          )}
          <div className="between block">
            <span>
              Default provider<small>Only local simulation is enabled.</small>
            </span>
            <span className="mode">
              <Box />
              Mock
            </span>
          </div>
        </div>
      </section>
      <section>
        <h2>Local storage</h2>
        <p>
          SQLite saves conversations and preferences on this device. Anyone with access to your operating
          system account can read them.
        </p>
        <small>Database schema {data.status.schema}</small>
      </section>
    </div>
  )
}
