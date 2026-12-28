import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { application } from '../apps/server/index.ts'
import { portNumber } from '../apps/server/fixture.ts'
import { storage } from '../packages/database/index.ts'
import { Registry, unknown } from '../packages/providers/index.ts'
import { frontend } from './frontend.ts'
import { projectFlow } from './project-browser.ts'
import { integrityFlow, vaultFlow } from './knowledge-browser.ts'
import { advancedFlow } from './advanced-browser.ts'
import { skillsFlow, skillsRestored } from './skills-browser.ts'
import { taskFlow, taskRestored } from './task-browser.ts'
import type { Request } from 'playwright'

let browser: Browser
let page: Page
let server: ReturnType<typeof application>
let root: string
let url: string
let port: number
let assets: Awaited<ReturnType<typeof frontend>>
const errors: string[] = []
const captures = '.artifacts'
const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name }).click()
const button = (name: string) => page.getByRole('button', { name, exact: true })
const editor = () => page.getByRole('textbox', { name: 'Message' })

const text = (value: string) => page.getByText(value, { exact: true }).first().waitFor()
async function shot(name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(captures, name + '.png'), fullPage: true })
}
async function launch() {
  server = application({
    port,
    assets,
    file: storage(root),
    registry: new Registry(async () => ({ ...unknown(), failure: 'validation' })),
  })
  await server.start()
  url = server.session.origin + '/'
  await page.goto(url)
  await page.locator('.connection.green:visible, .railStatus.green:visible').waitFor()
}
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'jarvis-browser-'))
  mkdirSync(captures, { recursive: true })
  port = await portNumber()
  assets = await frontend()
  browser = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {})
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 } })
  page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 128))
  })
  page.on('requestfailed', (req) => errors.push(req.failure()?.errorText ?? 'network'))
  await launch()
})
after(async () => {
  await browser?.close()
  await server?.app.close()
  if (root) rmSync(root, { recursive: true, force: true })
})
test('E2E-01 authenticated workspace, keyboard access and SQLite status', async () => {
  await text('Local simulation ready')
  await text('No conversations yet')
  await page
    .locator('.readout .between')
    .filter({ hasText: 'SQLite' })
    .getByText('Connected', { exact: true })
    .waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.locator(':focus').innerText(), 'Skip to content')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator(':focus').getAttribute('id'), 'main')
  await shot('overview')
})
test('E2E-02 visible mock stream, safe user text and definitive completion', async () => {
  await button('New conversation').click()
  await editor().fill('Test the message stream <b>locally</b>')
  await editor().press('Enter')
  const reply = page.locator('article.assistant p').last()
  await page.locator('article.assistant .state').getByText('running').waitFor()
  await page.waitForFunction(() =>
    document.querySelector('article.assistant p')?.textContent?.startsWith('This is'),
  )
  const partial = await reply.innerText()
  assert.ok(
    await page
      .locator('.subject .rings')
      .evaluate((el) => getComputedStyle(el).animationName === 'spin'),
  )
  await shot('streaming')
  await page.locator('article.assistant .state').getByText('completed').waitFor()
  assert.ok((await reply.innerText()).length > partial.length)
  assert.equal(await page.locator('article b').count(), 0)
  await page.locator('.subject').getByText('Mock simulation').waitFor()
  await text('Mock · Simulated')
  await shot('conversations')
})
// Hash navigation can precede React's selection and the subscribed history read.
// A completed assistant from the previous chat must never satisfy this wait.
async function selectHistory(hash: string, prompt: string, unrelated: string) {
  const link = page.locator(`.threadList a[href="${hash}"]`)
  await link.click()
  await page.waitForURL(url + hash)
  await page.getByRole('heading', { level: 1, name: prompt, exact: true }).waitFor()
  await page.locator(`.threadList a[href="${hash}"][aria-current="true"]`).waitFor()
  const history = page.locator('.history').filter({
    has: page.locator('article.user').getByText(prompt, { exact: true }),
  })
  await history.waitFor()
  assert.ok(!(await history.innerText()).includes(unrelated))
  await history.locator('article.assistant').getByText('completed', { exact: true }).waitFor()
  assert.equal(await history.locator('article').count(), 2)
  assert.ok((await history.locator('article.assistant p').innerText()).includes(prompt))
  assert.ok(!(await history.innerText()).includes(unrelated))
  return history
}

test('E2E-03 switch conversations during a stream and reconcile saved text', async () => {
  const first = new URL(page.url()).hash
  const original = 'Test the message stream <b>locally</b>'
  const separate = 'Separate history'
  await button('New conversation').click()
  await editor().fill(separate)
  const second = new URL(page.url()).hash
  assert.notEqual(first, second)
  await button('Send').click()
  await button('Stop').waitFor()
  const firstHistory = await selectHistory(first, original, separate)

  // Hold one real read, switch back before it returns, then release the obsolete
  // response. No test delay or production timing change is needed.
  const endpoint = url + 'api/' + second.slice(2)
  const release = Promise.withResolvers<void>()
  await page.route(
    endpoint,
    async (route) => {
      const response = await route.fetch()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const pending = page.waitForRequest(endpoint)
  const late = page.waitForResponse(endpoint)
  try {
    await page.locator(`.threadList a[href="${second}"]`).click()
    await pending
    await page.locator(`.threadList a[href="${second}"][aria-current="true"]`).waitFor()
    assert.equal(await page.locator('.history').count(), 0)
    await selectHistory(first, original, separate)
  } finally {
    release.resolve()
  }
  assert.equal(await (await late).finished(), null)
  await firstHistory.waitFor()
  assert.equal(new URL(page.url()).hash, first)
  await selectHistory(second, separate, original)
})
test('E2E-04 preferences and conversation persist across service and session restart', async () => {
  await nav('Settings')
  await page.getByRole('switch', { name: /Send with Enter/ }).click()
  await text('Use the Send button to submit.')
  await shot('settings')
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('light')
  await page.locator('html[data-theme="light"]').waitFor()
  await page.getByRole('switch', { name: /Reduce motion/ }).click()
  await page.locator('html[data-reduced=true]').waitFor()
  await button('Collapse sidebar').click()
  await button('Expand sidebar').waitFor()
  await shot('light-settings')
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await page.locator('html[data-theme=light][data-reduced=true]').waitFor()
  await button('Expand sidebar').click()
  await button('Collapse sidebar').waitFor()
  await shot('light-overview')
  await nav('Settings')
  assert.equal(await page.getByRole('combobox').inputValue(), 'light')
  assert.equal(await page.getByRole('switch', { name: /Reduce motion/ }).isChecked(), true)
  await page.getByRole('combobox').selectOption('dark')
  await page.locator('html[data-theme=dark]').waitFor()
  assert.equal(await page.getByRole('switch', { name: /Send with Enter/ }).isChecked(), false)
  await nav('Conversations')
  await page.locator('.threadList a').filter({ hasText: 'Separate history' }).click()
  await page.locator('article.user p').getByText('Separate history').waitFor()
  assert.equal(await page.locator('article').count(), 2)
})
test('E2E-05 stop, simulated failure and explicit recovery without retries', async () => {
  await editor().fill('Cancel this response')
  await button('Send').click()
  await page.locator('.subject [data-state=streaming]').waitFor()
  assert.equal(
    await page.locator('.subject .rings').evaluate((el) => getComputedStyle(el).animationName),
    'none',
  )
  await button('Stop').click()
  const status = page.locator('article.assistant .state').last()
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('article.assistant .state')).at(-1)?.textContent ===
      'cancelled',
  )
  assert.equal(await page.locator('article.user').count(), 2)
  await editor().fill('/fail')
  await button('Send').click()
  await page.getByText(/Failed · Send another/).waitFor()
  await shot('failure')
  await editor().fill('Try again')
  await button('Send').click()
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('article.assistant .state')).at(-1)?.textContent ===
      'completed',
  )
  assert.equal(await status.innerText().then((s) => s.toLowerCase()), 'completed')
  assert.equal(await page.locator('article.user').count(), 4)
})
test('E2E-06 native execution remains unavailable even with a forged request', async () => {
  await nav('Providers')
  await text('Native execution blocked')
  assert.equal(await page.locator('.providers').getByRole('button').count(), 1)
  await page.getByText(/Protocol validation failed/).waitFor()
  await shot('providers')
  await button('Refresh diagnostics').click()
  await button('Refresh diagnostics').waitFor()
  const response = await page.request.post(url + 'api/conversations', {
    headers: { origin: server.session.origin, 'x-jarvis': '1' },
    data: { provider: 'codex', requestId: crypto.randomUUID() },
  })
  assert.equal(response.status(), 400)
})
test('E2E-07 desktop, tablet and mobile navigation, cards and composer fit', async () => {
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [820, 1024],
    [390, 844],
    [320, 640],
  ] as const) {
    await page.setViewportSize({ width, height })
    for (const name of ['Overview', 'Settings', 'Providers', 'Conversations']) {
      await nav(name)
      await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
      if (name === 'Conversations') {
        const thread = page.locator('.threadList a').filter({ hasText: 'Separate history' })
        await thread.click()
        await editor().waitFor()
        await page.getByRole('heading', { name: 'Separate history', exact: true }).waitFor()
        await page.locator('.subject').getByText('completed').waitFor()
        const rect = await page.locator('.composer').boundingBox()
        assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height)
        const transcript = await page.locator('.history').boundingBox()
        assert.ok(
          transcript && transcript.height >= height * 0.44,
          `${width}x${height}, transcript ${transcript?.height}px`,
        )
        assert.equal(await page.locator('.threads').isVisible(), width > 760)
      }
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' at ' + width,
      )
      const clipped = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'a,button,input,select,textarea,main,.scroll,.chat,.history,.threads',
          ),
        )
          .filter((el) => {
            const rect = el.getBoundingClientRect()
            return (
              rect.width > 0 &&
              (rect.left < 0 ||
                rect.right > innerWidth + 1 ||
                el.scrollWidth > el.clientWidth + 1 ||
                (el.matches('a,button,input,select,textarea') && rect.height < 44))
            )
          })
          .map((el) => [el.tagName, el.className]),
      )
      assert.deepEqual(clipped, [], name + ' at ' + width + ' ' + JSON.stringify(clipped))
      if (width === 390 || width === 320 || width === 820 || width === 1440 || width === 1280)
        await shot(
          (
            { 390: 'mobile', 320: 'narrow', 820: 'tablet', 1440: 'desktop', 1280: 'laptop' } as Record<
              number,
              string
            >
          )[width] +
            '-' +
            name.toLowerCase(),
        )
    }
  }
  assert.deepEqual(errors, [])
})
test('E2E-08 anonymous and foreign origins cannot access HTTP or upgrade sockets', async () => {
  let outsider = await browser.newPage()
  try {
    assert.equal(
      (await outsider.request.get(url + 'api/settings', { headers: { 'x-jarvis': '1' } })).status(),
      403,
    )
    await outsider.close()
    const other = 'http://127.0.0.1:' + (await portNumber()) + '/'
    // Check a different port even with the valid same-site session cookie.
    outsider = await page.context().newPage()
    await outsider.route(other, (r) => r.fulfill({ contentType: 'text/html', body: 'untrusted' }))
    await outsider.goto(other)
    assert.equal(
      await outsider.evaluate(
        async (base) =>
          new Promise((resolve) => {
            const socket = new WebSocket(base.replace('http:', 'ws:') + 'events')
            socket.onopen = () => resolve(true)
            socket.onerror = () => resolve(false)
          }),
        url,
      ),
      false,
    )
    for (const provider of ['mock', 'codex']) {
      const allowed = await outsider.evaluate(
        async ({ url, provider }) => {
          try {
            await fetch(url + 'api/conversations', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', 'x-jarvis': '1' },
              body: JSON.stringify({ provider, requestId: crypto.randomUUID() }),
            })
            return true
          } catch {
            return false
          }
        },
        { url, provider },
      )
      assert.equal(allowed, false)
    }
    const response = await page.request.get(url + 'api/conversations', { headers: { 'x-jarvis': '1' } })
    assert.equal((await response.json()).length, 2)
  } finally {
    await outsider.close()
  }
})
test('M2-09 mobile history restores focus and draft across keyboard-sized resizes', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await nav('Conversations')
  const thread = page.locator('.threadList a').filter({ hasText: 'Separate history' })
  await thread.click()
  await editor().fill('draft for this conversation')
  await editor().press('Enter')
  assert.equal(await editor().inputValue(), 'draft for this conversation\n')
  for (const height of [510, 360, 844]) {
    await page.setViewportSize({ width: 390, height })
    const rect = await page.locator('.composer').boundingBox()
    assert.ok(rect && rect.y + rect.height <= height && rect.y > 80)
    assert.equal(await editor().evaluate((el) => el === document.activeElement), true)
    if (height === 360) await shot('keyboard-resize')
  }
  const history = page.getByRole('link', { name: 'History', exact: true })
  await history.click()
  await page.locator('.threadList a:focus').waitFor()
  assert.equal(await thread.evaluate((el) => el === document.activeElement), true)
  await page.locator('.threadList a').filter({ hasText: 'Test the message stream' }).click()
  assert.equal(await editor().inputValue(), '')
  await history.click()
  await thread.click()
  assert.equal(await editor().inputValue(), 'draft for this conversation\n')
  await page.reload()
  await editor().waitFor()
  assert.equal(await editor().inputValue(), '')
  assert.equal(await page.locator('article').count(), 8)
})

async function newConversationFromHistory() {
  await nav('Conversations')
  await page.waitForURL(`${url}#/conversations`)
  // The outgoing mobile toolbar can still expose a button with the same name
  // until React commits the history view. Only click the destination control.
  const threads = page.locator('.chat.choosing .threads')
  await threads.waitFor()
  await threads.getByRole('button', { name: 'New conversation', exact: true }).click()
  await page.locator('.chat.selected .history .empty').waitFor()
}

test('M2-10 keyboard navigation, system theme, zoom reflow and motion overrides', async () => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const settings = page.getByRole('navigation').getByRole('link', { name: 'Settings' })
  await settings.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  assert.equal(
    await settings.evaluate(
      (el) => el === document.activeElement && getComputedStyle(el).outlineStyle === 'solid',
    ),
    true,
  )
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
  assert.equal(await page.locator(':focus').getAttribute('id'), 'main')
  // Leaving an active conversation re-subscribes to the workspace. Tab legitimately
  // skips disabled inputs until the authenticated snapshot has arrived.
  await page.getByRole('combobox', { name: 'Theme', disabled: false }).waitFor()
  await page.keyboard.press('Tab')
  await page.locator('select:focus').waitFor()
  const saved = page.waitForResponse(
    (r) => r.url() === `${url}api/settings` && r.request().method() === 'PATCH',
  )
  await page.keyboard.press('End')
  const response = await saved
  assert.equal(response.status(), 200)
  assert.equal(response.request().postDataJSON().theme, 'system')
  assert.equal((await response.json()).theme, 'system')
  await page.locator('html[data-theme=system]').waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Theme' }).inputValue(), 'system')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.waitForFunction(
      (color) => getComputedStyle(document.documentElement).backgroundColor === color,
      colorScheme === 'light' ? 'rgb(244, 247, 250)' : 'rgb(10, 16, 24)',
    )
    await shot('system-' + colorScheme)
  }
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.getByRole('switch', { name: /Reduce motion/ }).click()
  await page.locator('html[data-reduced=false]').waitFor()
  assert.ok(
    await settings.evaluate((el) =>
      getComputedStyle(el)
        .transitionDuration.split(',')
        .every((duration) => duration.trim() === '0s'),
    ),
  )
  // A 1280 x 720 window at 200% layout zoom offers a 640 x 360 CSS viewport.
  await page.setViewportSize({ width: 640, height: 360 })
  await newConversationFromHistory()
  await editor().fill('Reduced motion test')
  await button('Send').click()
  await page.locator('.subject [role=status]').getByText('streaming').waitFor()
  await page.locator('.subject [data-state=streaming]').waitFor()
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await shot('reduced')
  await page.locator('.subject [data-state=completed]').waitFor()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
})

test('M2-11 untrusted long lines, scroll control and explicit copy', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await newConversationFromHistory()
  const prompt = 'Inspect this example\n<img src=x onerror="alert(1)"> ' + 'word'.repeat(450)
  await editor().fill(prompt)
  await button('Send').click()
  const log = page.locator('.history')
  await log.locator('.assistant .running').waitFor()
  await log.focus()
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelector('.history')?.scrollTop === 0)
  await button('Latest').waitFor()
  await log.locator('.assistant .completed').waitFor({ state: 'attached' })
  assert.equal(await log.evaluate((el) => el.scrollTop), 0)
  assert.equal(await log.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await log.locator('img').count(), 0)
  assert.equal(await log.locator('.user p').textContent(), prompt)
  await button('Latest').click()
  await button('Latest').waitFor({ state: 'hidden' })
  assert.ok(await log.evaluate((el) => document.activeElement === el))
  // Exercise the click handler without touching the OS clipboard.
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          document.documentElement.dataset.copyResult = String(
            value === document.querySelector('.assistant p')?.textContent,
          )
        },
      },
    }),
  )
  await button('Copy').click()
  await text('Copied')
  assert.equal(await page.locator('html').getAttribute('data-copy-result'), 'true')
})

test('M2-12 a dropped subscription reconciles the committed stream without a replay', async () => {
  const tab = await page.context().newPage()
  try {
    tab.setDefaultTimeout(12000)
    let sends = 0
    tab.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/messages')) sends++
    })
    await tab.addInitScript(() => {
      const Native = window.WebSocket
      window.WebSocket = class extends Native {
        constructor(address: string | URL, protocols?: string | string[]) {
          super(address, protocols)
          window.addEventListener('drop-test-connection', () => this.close(4000), { once: true })
        }
      }
    })
    await tab.goto(url)
    await tab.getByRole('button', { name: 'New conversation' }).click()
    await tab.getByRole('textbox').fill('Reconcile this response'.repeat(10))
    await tab.getByRole('button', { name: 'Send' }).click()
    await tab.locator('.subject [data-state=streaming]').waitFor()
    await tab.evaluate(() => window.dispatchEvent(new Event('drop-test-connection')))
    await tab
      .getByRole('alert')
      .filter({ hasText: /Connection lost/ })
      .waitFor()
    assert.equal(await tab.getByRole('button', { name: 'Stop' }).isDisabled(), true)
    await tab.locator('.connection.green').waitFor()
    await tab.locator('article.assistant .completed').waitFor()
    assert.equal(await tab.locator('article').count(), 2)
    assert.equal(sends, 1)
    assert.match(await tab.locator('article.assistant p').innerText(), /Reconcile this response/)
    assert.deepEqual(errors, [])
  } finally {
    await tab.close()
  }
})

test('M2-02 a delayed workspace read cannot revert a keyboard theme save', {
  timeout: 20000,
}, async () => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await nav('Settings')
  const theme = page.getByRole('combobox', { name: 'Theme', disabled: false })
  await theme.waitFor()
  const path = `${url}api/settings`
  const release = Promise.withResolvers<void>()
  const old = Promise.withResolvers<string>()
  await page.route(
    path,
    async (route) => {
      const response = await route.fetch()
      old.resolve((await response.json()).theme)
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const headers = { origin: server.session.origin, 'x-jarvis': '1' }
  // A second client creates a Mock chat, invalidating the catalog. Hold only the
  // settings part of that snapshot, then let the user's keyboard save overtake it.
  const created = await page.request.post(`${url}api/conversations`, {
    headers,
    data: { provider: 'mock', requestId: crypto.randomUUID() },
  })
  const { id } = await created.json()
  try {
    assert.equal(await old.promise, 'system')
    await theme.press('Home')
    await page.locator('html[data-theme=dark]').waitFor()
  } finally {
    release.resolve()
  }
  await nav('Overview')
  await page.locator(`a[href="#/conversations/${id}"]`).waitFor()
  await nav('Settings')
  assert.equal(await theme.inputValue(), 'dark')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal((await (await page.request.get(path, { headers })).json()).theme, 'dark')
  assert.deepEqual(errors, [])
})

let flow: ReturnType<typeof projectFlow>
let heldRoom: string
const projectRequests = new Set<Request>()
test('M4-01 register, inspect, edit, favorite and filter two local repositories by keyboard and pointer', async () => {
  flow = projectFlow(page, root)
  page.on('request', (req) => projectRequests.add(req))
  page.on('requestfinished', (req) => projectRequests.delete(req))
  page.on('requestfailed', (req) => {
    projectRequests.delete(req)
    errors.push(new URL(req.url()).pathname.replace(/[a-f0-9-]{36}/g, 'id'))
  })
  page.on('response', (res) => {
    if (res.status() >= 400)
      errors.push(
        res.request().method() + ' ' + new URL(res.url()).pathname.replace(/[a-f0-9-]{36}/g, 'id'),
      )
  })
  await flow.arrange()
})
test('M4-02 project Mock conversations and General show distinct histories', async () => {
  heldRoom = await flow.conversations()
})
test('M4-03 delayed project history and rapid switching cannot revert the selected workspace', async () => {
  await flow.delayed(heldRoom)
})
test('M4-04 restart restores project, theme and history across responsive layouts', async () => {
  // Let the final selection's subscription reads settle before destroying the document.
  await Promise.all([...projectRequests].map(async (r) => (await r.response())?.finished()))
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await flow.restored()
})
test('M4-05 archive, restore, remove and verify files, history and native restrictions', async () => {
  await flow.removal()
  assert.deepEqual(errors, [])
})
test('M4-06 missing folder clears stale details and supports explicit refresh after recovery', async () => {
  await flow.moved()
  assert.deepEqual(errors, [])
})

let advanced: ReturnType<typeof advancedFlow>
test('M4-07 local excludes and distinct status counts in a project overview', async () => {
  advanced = advancedFlow(page, root)
  await advanced.overview()
})
test('M4-08 explicit inert staged and working previews, stale selection and refresh', async () => {
  await advanced.diffs()
})
test('M4-09 inert history, current branch and keyboard-controlled lazy expansion', async () => {
  await advanced.refs()
})
test('M4-10 responsive repository views in dark mode and narrow mobile navigation', async () => {
  await advanced.responsive()
})
test('M4-11 delayed history cannot repopulate another preview or rapid workspace switch', async () => {
  await advanced.delayed()
})
test('M4-12 unavailable folder, list truncation and recovery', async () => {
  await advanced.limits()
  assert.deepEqual(errors, [])
})
test('M5-01 managed vault, safe preview and editing', () => vaultFlow(page, root).create())
test('M5-02 refresh, search, provenance, links and export', () => vaultFlow(page, root).review())
test('M5-03 responsive keyboard access and project scope', () => vaultFlow(page, root).responsive())
test('M5-04 restart restores vault, conflict retains draft and disconnect preserves notes', async () => {
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await vaultFlow(page, root).restore()
})
test('M5.H1 mismatch blocks selection, stale preview cannot download, explicit rebuild recovers', async () => {
  await integrityFlow(page, root)
})
test('M6 library, context, review, stale export, versioned workflow and cancellation', async () => {
  await skillsFlow(page, root)
})
test('M6 restart restores definitions and interrupts pending review', async () => {
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await skillsRestored(page)
})
test('M7 scoped work, dependency blocks, stale tab, evidence, review and milestone acceptance', () =>
  taskFlow(page, root))
test('M7 restart preserves reviews, task scope and planning-only assignment', async () => {
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await taskRestored(page)
})
