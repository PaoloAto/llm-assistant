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
    registry: new Registry(async () => unknown()),
  })
  await server.start()
  url = server.session.origin + '/'
  await page.goto(url)
  await page.locator('.connection.green').waitFor()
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
  await text('Workspace ready')
  await page.locator('.telemetry').getByText('connected', { exact: true }).waitFor()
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
  await page.locator('article.assistant small').getByText('running').waitFor()
  await page.waitForFunction(() =>
    document.querySelector('article.assistant p')?.textContent?.startsWith('This is'),
  )
  const partial = await reply.innerText()
  await page.locator('article.assistant small').getByText('completed').waitFor()
  assert.ok((await reply.innerText()).length > partial.length)
  assert.equal(await page.locator('article b').count(), 0)
  await text('Simulation')
  await text('Mock')
  await shot('conversations')
})
test('E2E-03 switch conversations during a stream and reconcile saved text', async () => {
  await button('New conversation').click()
  await editor().fill('Separate history')
  await button('Send').click()
  await button('Stop').waitFor()
  await page.locator('.threadList a').filter({ hasText: 'Test the message' }).click()
  await page.locator('article.user p').getByText('Test the message', { exact: false }).waitFor()
  assert.doesNotMatch(await page.locator('.history').innerText(), /Separate history/)
  await page.locator('.threadList a').filter({ hasText: 'Separate history' }).click()
  await page.locator('article.assistant small').getByText('completed').waitFor()
  assert.equal(await page.locator('article').count(), 2)
  assert.match(await page.locator('.history').innerText(), /Separate history/)
})
test('E2E-04 preferences and conversation persist across service and session restart', async () => {
  await nav('Settings')
  await page.getByRole('switch').click()
  await text('Use the Send button to submit.')
  await shot('settings')
  await page.goto('about:blank')
  await server.app.close()
  await launch()
  await nav('Settings')
  assert.equal(await page.getByRole('switch').isChecked(), false)
  await nav('Conversations')
  await page.locator('.threadList a').filter({ hasText: 'Separate history' }).click()
  await page.locator('article.user p').getByText('Separate history').waitFor()
  assert.equal(await page.locator('article').count(), 2)
})
test('E2E-05 stop, simulated failure and explicit recovery without retries', async () => {
  await editor().fill('Cancel this response')
  await button('Send').click()
  await button('Stop').click()
  const status = page.locator('article.assistant small').last()
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('article.assistant small')).at(-1)?.textContent ===
      'cancelled',
  )
  assert.equal(await page.locator('article.user').count(), 2)
  await editor().fill('/fail')
  await button('Send').click()
  await page.getByText(/Failed · Send another/).waitFor()
  await editor().fill('Try again')
  await button('Send').click()
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('article.assistant small')).at(-1)?.textContent ===
      'completed',
  )
  assert.equal(await status.innerText().then((s) => s.toLowerCase()), 'completed')
  assert.equal(await page.locator('article.user').count(), 4)
})
test('E2E-06 native execution remains unavailable even with a forged request', async () => {
  await nav('Providers')
  await text('Native execution blocked')
  assert.equal(await page.getByRole('main').getByRole('button').count(), 1)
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
  for (const width of [1440, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    for (const name of ['Overview', 'Settings', 'Providers', 'Conversations']) {
      await nav(name)
      await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
      if (name === 'Conversations') {
        await page.locator('.threadList a').first().click()
        await editor().waitFor()
      }
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' at ' + width,
      )
      if (width === 390) await shot('mobile-' + name.toLowerCase())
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
