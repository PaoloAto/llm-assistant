import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { synthetic } from '../apps/server/project-fixture.ts'

export function advancedFlow(page: Page, root: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const detail = page.getByRole('region', { name: 'Project details' })
  const local = page.locator('.repository')
  const change = () => button('Working diff for sample.txt')
  const name = 'Horizon'
  const { path, run, file } = synthetic(root, name)
  const view = (name: string) => detail.getByRole('button', { name, exact: true }).click()
  const active = page.getByRole('combobox', { name: 'Active workspace' })
  async function fits() {
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'main,.projectDetail,.repoNav,.repository,.repoScroll,.patch,.projectDetail button',
          ),
        )
          .filter((el) => {
            const rect = el.getBoundingClientRect()
            if (el.matches('.repoNav button')) {
              const label = document.createRange()
              label.selectNodeContents(el)
              if (label.getClientRects().length > 1) return true
            }
            return (
              rect.width &&
              (rect.left < 0 ||
                rect.right > innerWidth + 1 ||
                el.scrollWidth > el.clientWidth + 1 ||
                (el.tagName === 'BUTTON' && rect.height < 44))
            )
          })
          .map((el) => el.className),
      ),
      [],
    )
  }
  async function shot(label: string) {
    await page.evaluate(() => document.fonts.ready)
    if ((page.viewportSize()?.width ?? 0) < 760)
      await page.locator('.repoNav').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    else await local.evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
    await fits()
    await page.screenshot({
      path: join('.artifacts', 'advanced-' + label + '.png'),
      mask: [page.locator('.projectMeta code')],
      maskColor: '#58728a',
    })
  }
  async function overview() {
    run('branch', 'feature/terrain')
    run('branch', 'release')
    mkdirSync(join(path, 'src'))
    writeFileSync(join(path, 'src', 'terrain.ts'), 'export const zoom = 8')
    writeFileSync(join(path, 'package.json'), '{}')
    run('add', 'src', 'package.json')
    run('commit', '-qm', 'Add elevation layer and project manifest')
    run('commit', '--allow-empty', '-qm', 'Refine <canvas> rendering at high zoom')
    appendFileSync(join(path, '.git', 'info', 'exclude'), '\nlocal-cache.txt\n')
    writeFileSync(join(path, 'local-cache.txt'), 'ignored content')
    appendFileSync(file, 'Draw contour lines\n')
    run('add', 'sample.txt')
    appendFileSync(file, 'Highlight <b>summits</b>\n')
    writeFileSync(join(path, 'notes on terrain.md'), 'draft')
    writeFileSync(join(path, 'src', 'terrain.ts'), 'export const zoom = 12')
    await button('Add project').click()
    const form = page.getByRole('dialog')
    await form.getByLabel('Project name').fill(name)
    await form.getByLabel('Description').fill('Terrain visualization and map rendering')
    await form.getByLabel('Project type').fill('Web')
    await form.getByLabel('Tags').fill('maps, typescript')
    await form.getByLabel('Local folder').fill(path)
    await form.getByRole('button', { name: 'Add project' }).click()
    await form.waitFor({ state: 'hidden' })
    await local.getByText('Uncommitted changes').waitFor()
    await button('Open project').click()
    await detail.getByText('Active project', { exact: true }).waitFor()
    await local.getByText('Uncommitted changes').waitFor()
    assert.deepEqual(await local.locator('.counts dd').allTextContents(), ['2', '1', '1'])
    await shot('overview')
  }
  async function diffs() {
    await button('Changes').focus()
    await page.keyboard.press('Enter')
    await change().waitFor()
    assert.equal(await local.locator('li').count(), 3)
    assert.doesNotMatch(await local.innerText(), /local-cache|Draw contour|summits/)
    await shot('changes')
    await button('Staged diff for sample.txt').click()
    const staged = local.getByRole('region', { name: 'Staged patch' })
    assert.match(await staged.innerText(), /\+Draw contour lines/)
    assert.doesNotMatch(await staged.innerText(), /summits/)
    await change().click()
    const working = local.getByRole('region', { name: 'Working tree patch' })
    assert.match(await working.innerText(), /\+Highlight <b>summits<\/b>/)
    assert.equal(await working.locator('b').count(), 0)
    assert.equal(await staged.count(), 0)
    await shot('diff')
    await change().click()
    appendFileSync(file, 'new edit\n')
    await change().click()
    await local.getByText(/Selection expired/).waitFor()
    await button('Refresh changes').click()
    await change().click()
    await working.getByText('+new edit', { exact: true }).waitFor()
  }
  async function refs() {
    await view('History')
    await local.getByText('Refine <canvas> rendering at high zoom', { exact: true }).waitFor()
    assert.equal(await local.locator('canvas,a').count(), 0)
    assert.equal(await local.locator('li').count(), 3)
    await shot('history')
    await view('Branches')
    await local.getByText('feature/terrain').waitFor()
    await local.locator('li').filter({ hasText: 'main' }).getByText('Current').waitFor()
    await shot('branches')
    await view('Structure')
    await local.getByText('Node.js').waitFor()
    assert.equal(await local.getByText('terrain.ts').count(), 0)
    await button('src').press('Space')
    await local.getByText('terrain.ts').waitFor()
    await shot('structure')
    await button('src').press('Space')
    await local.getByText('terrain.ts').waitFor({ state: 'hidden' })
  }
  async function responsive() {
    await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click()
    await page.getByLabel('Theme', { exact: true }).selectOption('dark')
    await page.locator('html[data-theme=dark]').waitFor()
    await page.getByRole('navigation').getByRole('link', { name: 'Projects' }).click()
    await detail.getByRole('heading', { name }).waitFor()
    await local.getByText('Uncommitted changes').waitFor()
    await view('Changes')
    await change().click()
    await local.locator('.patch').waitFor()
    await shot('dark')
    await page.setViewportSize({ width: 820, height: 1024 })
    await shot('tablet')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Inspect ' + name).click()
    await local.locator('.patch').waitFor()
    await shot('mobile')
    await page.setViewportSize({ width: 320, height: 640 })
    await shot('narrow')
    await view('Structure')
    await button('src').click()
    await local.getByText('terrain.ts').waitFor()
    await fits()
    await button('All projects').click()
    await page.setViewportSize({ width: 1366, height: 900 })
  }
  async function delayed() {
    const held = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    const url = '**/inspect'
    await page.route(
      url,
      async (route) => {
        const response = await route.fetch()
        held.resolve()
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const late = page.waitForResponse(
      (r) => r.url().endsWith('/inspect') && r.request().postDataJSON().view === 'history',
    )
    try {
      await view('History')
      await held.promise
      await button('Inspect Beacon').click()
      await view('Changes')
      await local.getByText(/No changes/).waitFor()
    } finally {
      release.resolve()
    }
    await (await late).finished()
    assert.doesNotMatch(await detail.innerText(), /high zoom|summits|terrain.ts/)
    for (const label of ['Beacon', name, 'Beacon', name]) {
      await active.selectOption({ label })
      await detail.getByRole('heading', { name: label, exact: true }).waitFor()
      await detail.getByText('Active project', { exact: true }).waitFor()
    }
    await button('Refresh Git status').click()
    await page.getByRole('button', { name: 'Refresh Git status', disabled: false }).waitFor()
    await local.getByText('Uncommitted changes').waitFor()
  }
  async function limits() {
    renameSync(path, path + '-moved')
    try {
      await view('Changes')
      await local.getByText(/Folder unavailable/).waitFor()
    } finally {
      renameSync(path + '-moved', path)
    }
    for (let i = 0; i < 105; i++) writeFileSync(join(path, 'extra-' + i), 'sample')
    await button('Refresh changes').click()
    await local.getByText(/Partial list/).waitFor()
    assert.equal(await local.locator('li').count(), 100)
    await fits()
  }
  return { overview, diffs, refs, responsive, delayed, limits }
}
