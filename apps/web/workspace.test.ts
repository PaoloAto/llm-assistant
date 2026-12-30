import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { appendDelta, type Snapshot } from './src/client.ts'

// Use the project compiler for JSX only. Browser interactions run separately in Playwright.
const hook = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const result = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2024,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
      },
    })
    return { format: 'module', source: result.outputText, shortCircuit: true }
  },
})
const { Workspace } = await import('./src/App.tsx')
hook.deregister()
const at = new Date().toISOString()
const data: Snapshot = {
  list: [],
  history: null,
  status: { app: 'running', storage: 'connected', schema: 1 },
  settings: {
    provider: 'mock',
    enterToSend: true,
    theme: 'dark',
    sidebarCollapsed: false,
    reducedMotion: false,
    createdAt: at,
    updatedAt: at,
  },
  providers: [
    { id: 'mock', name: 'Mock', execution: 'enabled', stream: true, cancel: true },
    {
      id: 'codex',
      name: 'OpenAI Codex',
      execution: 'blocked',
      billing: 'unverified',
      observation: {
        installed: 'unknown',
        version: null,
        auth: 'unknown',
        plan: 'unknown',
        route: 'UNKNOWN',
        models: null,
        ordinaryUsage: null,
        diagnostic: 'unavailable',
      },
    },
    { id: 'google', name: 'Antigravity / Gemini', execution: 'planned' },
    { id: 'claude', name: 'Claude', execution: 'planned' },
  ],
}
type Props = Parameters<typeof Workspace>[0]
const noop = () => {}
function render(props: Partial<Props> = {}) {
  return renderToStaticMarkup(
    createElement(Workspace, {
      page: 'overview',
      connected: true,
      selected: null,
      busy: false,
      error: '',
      data,
      actions: { create: noop, refresh: noop, send: noop, cancel: noop, save: noop },
      ...props,
    }),
  )
}
test('loading and backend failure offer recovery', () => {
  assert.match(render({ data: undefined, connected: false }), /Opening local workspace/)
  assert.match(
    render({ data: undefined, connected: false, error: 'Offline' }),
    /role="alert".*Offline.*Reload/,
  )
})
test('navigation, simulated provider, creation and empty state are visible', () => {
  const html = render()
  for (const name of [
    'Overview',
    'Conversations',
    'Providers',
    'Settings',
    'Mock provider',
    'New conversation',
    'No conversations yet',
  ])
    assert.ok(html.includes(name))
})
test('blocked provider exposes only read-only refresh', () => {
  const html = render({ page: 'providers' })
  assert.match(html, /Native execution blocked/)
  assert.match(html, /Refresh diagnostics/)
  assert.doesNotMatch(html, /Start Codex|API key|Execute/)
})
test('preferences show keyboard behavior without native controls', () => {
  assert.match(render({ page: 'settings' }), /Send with Enter.*Shift \+ Enter/)
})
for (const status of ['running', 'cancelled', 'failed', 'completed'] as const) {
  test('history, composer and simulated ' + status + ' state', () => {
    const id = randomUUID(),
      turnId = randomUUID()
    const html = render({
      page: 'conversations',
      selected: id,
      data: {
        ...data,
        history: {
          conversation: { id, provider: 'mock', title: 'Example', status, createdAt: at, updatedAt: at },
          messages: [
            {
              id: randomUUID(),
              conversationId: id,
              turnId,
              content: '<script>partial</script>',
              role: 'assistant',
              state: status,
              sequence: 2,
              createdAt: at,
            },
          ],
          turns: [
            {
              id: turnId,
              conversationId: id,
              provider: 'mock',
              status,
              startedAt: at,
              endedAt: null,
              reason: null,
            },
          ],
        },
      },
    })
    assert.match(html, /Mock · Simulated/)
    assert.match(html, /&lt;script&gt;partial/)
    assert.match(html, /aria-label="Message"/)
    assert.match(html, status === 'running' ? /Stop/ : /Send/)
    assert.ok(html.includes(status))
  })
}
test('stream reducer only accepts matching contiguous deltas and ignores duplicates', () => {
  const id = randomUUID(),
    turnId = randomUUID(),
    messageId = randomUUID()
  const history: NonNullable<Snapshot['history']> = {
    conversation: {
      id,
      provider: 'mock',
      title: 'Example',
      status: 'running',
      createdAt: at,
      updatedAt: at,
    },
    messages: [
      {
        id: messageId,
        conversationId: id,
        turnId,
        content: '',
        role: 'assistant',
        state: 'running',
        sequence: 2,
        createdAt: at,
      },
    ],
    turns: [
      {
        id: turnId,
        conversationId: id,
        provider: 'mock',
        status: 'running',
        startedAt: at,
        endedAt: null,
        reason: null,
      },
    ],
  }
  const delta = {
    type: 'message.delta' as const,
    conversationId: id,
    turnId,
    messageId,
    offset: 0,
    text: 'sample',
  }
  const next = appendDelta(history, delta)
  assert.ok(next)
  assert.equal(next.messages[0]?.content, 'sample')
  assert.equal(appendDelta(next, delta), next)
  for (const bad of [
    { offset: 20 },
    { turnId: randomUUID() },
    { conversationId: randomUUID() },
    { messageId: randomUUID() },
  ]) {
    assert.equal(appendDelta(next, { ...delta, ...bad }), null)
  }
})
test('diagnostics separate failed validation from unavailable metadata and stale results', () => {
  const validation = structuredClone(data)
  validation.providers[1].observation.failure = 'validation'
  const html = render({ page: 'providers', data: validation })
  assert.match(html, /Protocol validation failed/)
  assert.doesNotMatch(html, /0\.18|unsupported version|Signed out/)
  assert.match(html, /Visible models<\/dt><dd>Unknown/)
  assert.match(html, /Native execution blocked/)
  assert.doesNotMatch(render({ page: 'providers' }), /Protocol validation failed/)
  assert.match(render({ page: 'providers', connected: false }), /Stale · last known results/)
})
test('known zero, partial metadata and sign-in cannot enable execution', () => {
  const sample = structuredClone(data)
  Object.assign(sample.providers[1].observation, {
    auth: 'chatgpt',
    models: 0,
    ordinaryUsage: true,
    diagnostic: 'partial',
  })
  const html = render({ page: 'providers', data: sample })
  assert.match(html, /Visible models<\/dt><dd>0/)
  assert.match(html, /Diagnostics partial/)
  assert.match(html, /ChatGPT/)
  assert.match(html, /No grant/)
  assert.match(html, /Native execution blocked/)
  assert.match(html, /Billing<\/dt><dd>unverified/)
})
test('normal usage acceptance conveys neither free billing nor execution permission', () => {
  const sample = structuredClone(data)
  sample.providers[1].observation.auth = 'none'
  const html = render({ page: 'providers', data: sample })
  for (const text of ['Account-native usage</dt><dd>accepted', 'Billing</dt><dd>unverified',
    'Workspace restrictions</dt><dd>Unknown', 'Sign-in required', 'No grant', 'Native execution blocked'])
    assert.ok(html.includes(text))
})
test('unreviewed executable is unsupported without a guessed version or zero usage', () => {
  const sample = structuredClone(data)
  Object.assign(sample.providers[1].observation, { installed: 'detected', failure: 'unsupported' })
  const html = render({ page: 'providers', data: sample })
  assert.match(html, /Unsupported Codex build or platform/)
  for (const label of ['CLI version', 'Visible models', 'Ordinary usage'])
    assert.ok(html.includes(`${label}</dt><dd>Unknown`))
  assert.match(html, /Native execution blocked/)
  assert.match(render({ data: sample }), /Local simulation ready/)
})
test('read-only compatibility, stale results and blocked native execution remain distinct', () => {
  const sample = structuredClone(data)
  Object.assign(sample.providers[1].observation, {
    installed: 'detected',
    version: '0.180.0',
    compatibility: 'diagnostics',
    diagnostic: 'available',
    auth: 'chatgpt',
    models: 3,
    ordinaryUsage: true,
  })
  for (const connected of [true, false]) {
    const html = render({ page: 'providers', data: sample, connected })
    assert.match(html, connected ? /Diagnostics available/ : /Stale · last known results/)
    for (const value of ['0.180.0', 'Read-only diagnostics', 'No grant', 'Native execution blocked'])
      assert.ok(html.includes(value))
  }
})
test('an unverified route has its own explanation and cannot enable native use', () => {
  const sample = structuredClone(data)
  sample.providers[1].observation.failure = 'route'
  const html = render({ page: 'providers', data: sample })
  assert.match(html, /standard OpenAI route could not be verified/)
  assert.doesNotMatch(html, /Unsupported Codex|Read-only diagnostics/)
  assert.match(html, /Native execution blocked/)
})
test('pending selection with unrelated history never exposes the previous title or message', () => {
  const id = randomUUID()
  const html = render({
    page: 'conversations',
    selected: randomUUID(),
    data: {
      ...data,
      history: {
        conversation: {
          id,
          provider: 'mock',
          title: 'Wrong conversation',
          status: 'empty',
          createdAt: at,
          updatedAt: at,
        },
        messages: [],
        turns: [],
      },
    },
  })
  assert.match(html, /Opening conversation/)
  assert.doesNotMatch(html, /Wrong conversation|textarea/)
})
