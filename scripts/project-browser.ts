import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { synthetic } from '../apps/server/project-fixture.ts'

export function projectFlow(page: Page, root: string) {
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const nav = async (name: string) => {
    await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
    await page.getByRole('main', { name, exact: true }).waitFor()
  }
  const dialog = page.getByRole('dialog')
  const scope = page.getByRole('combobox', { name: 'Active workspace' })
  const detail = page.getByRole('region', { name: 'Project details' })
  const filter = page.getByLabel('Filter projects')
  const heading = (name: string) => detail.getByRole('heading', { name, exact: true }).waitFor()
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: join('.artifacts', 'projects-' + name + '.png'),
      mask: [page.locator('.projectMeta code')],
      maskColor: '#58728a',
    })
  }
  async function fits() {
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(
          document.querySelectorAll('main,.scroll,.projects,button,select,input,.projectDetail,.nav'),
        )
          .filter((el) => {
            const b = el.getBoundingClientRect()
            return (
              b.width > 0 &&
              (b.left < 0 ||
                b.right > innerWidth + 1 ||
                el.scrollWidth > el.clientWidth + 1 ||
                (el.matches('button,select,input,a') && b.height < 44))
            )
          })
          .map((el) => el.className),
      ),
      [],
    )
  }
  async function register(name: string, folder: string, description: string) {
    await btn('Add project').click()
    await dialog.getByLabel('Project name').fill(name)
    await dialog.getByLabel('Local folder').fill(folder)
    await dialog.getByLabel('Description').fill(description)
    await dialog.getByLabel('Tags').fill('local, preview')
    await dialog.getByRole('button', { name: 'Add project' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await heading(name)
    await detail.getByText('Create the local workspace').waitFor()
  }
  async function active(name: string) {
    await page.waitForFunction(
      (expected) =>
        Array.from(document.querySelectorAll<HTMLSelectElement>('.workspaceChoice select')).some(
          (s) => s.selectedOptions[0]?.text === expected && !s.disabled && s.offsetWidth > 0,
        ),
      name,
    )
  }
  async function message(content: string) {
    await page
      .locator('.chat.choosing .threads')
      .getByRole('button', { name: 'New conversation' })
      .click()
    await page.getByRole('textbox', { name: 'Message' }).fill(content)
    await btn('Send').click()
    await page.locator('article.assistant .completed').waitFor()
    assert.ok((await page.locator('article.assistant p').innerText()).includes(content))
  }
  const a = 'Atlas',
    b = 'Beacon'
  async function arrange() {
    await page.setViewportSize({ width: 1440, height: 940 })
    await nav('Overview')
    await nav('Projects')
    await page.getByText('Your first workspace').waitFor()
    await btn('Add project').focus()
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await btn('Add project').evaluate((el) => el === document.activeElement), true)
    const first = synthetic(root, a)
    const second = synthetic(root, b)
    first.run('remote', 'add', 'origin', 'https://example.invalid/demo/atlas.git')
    appendFileSync(first.file, 'local edit')
    writeFileSync(join(first.path, 'scratch.txt'), 'untouched')
    await register(a, first.path, 'Map editor and local tile tools')
    await detail.getByText('Uncommitted changes').waitFor()
    assert.deepEqual(await detail.locator('.counts dd').allTextContents(), ['1', '0', '1'])
    await register(b, second.path, 'Monitor and review build reports')
    await detail.getByText('Clean', { exact: true }).waitFor()
    await btn('Inspect Atlas').click()
    await btn('Edit project').click()
    await dialog.getByLabel('Project type').fill('Desktop')
    await dialog.getByLabel('Tags').fill('maps, tools')
    await btn('Save changes').click()
    await detail.getByText('Desktop').waitFor()
    await btn('Favorite Atlas').click()
    await page.locator('.favorite[aria-pressed=true]').waitFor()
    await filter.selectOption('Favorites')
    assert.equal(await btn('Inspect Beacon').count(), 0)
    await page.getByRole('searchbox').fill('absent')
    await page.getByText('No matching projects').waitFor()
    await btn('Clear filters').click()
    await page.getByRole('searchbox').fill('maps')
    assert.equal(await btn('Inspect Beacon').count(), 0)
    await page.getByRole('searchbox').fill('')
    await page.getByLabel('Sort projects').selectOption('Name')
    await btn('Open project').click()
    await active(a)
    await btn('Refresh Git status').click()
    await detail.getByText('Uncommitted changes').waitFor()
    await page.getByRole('button', { name: 'Refresh Git status', disabled: false }).waitFor()
    await fits()
    await shot('desktop')
  }
  async function conversations() {
    await page.getByRole('link', { name: 'Project conversations' }).click()
    await page.getByText('No conversations yet').waitFor()
    await message('Atlas only')
    const previous = page.url()
    await scope.selectOption({ label: b })
    await active(b)
    await page.getByText('No conversations yet').waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /Atlas only/)
    await message('Beacon only')
    await scope.selectOption({ label: 'General workspace' })
    await active('General workspace')
    await page.locator('.chat.choosing').waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /Atlas only|Beacon only/)
    await scope.selectOption({ label: a })
    await active(a)
    await page.locator('.threadList a').filter({ hasText: 'Atlas only' }).waitFor()
    return previous
  }
  async function delayed(previous: string) {
    const endpoint = previous.replace('#/', 'api/')
    const release = Promise.withResolvers<void>(),
      held = Promise.withResolvers<void>()
    await page.route(
      endpoint,
      async (route) => {
        const response = await route.fetch()
        held.resolve()
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const late = page.waitForResponse(endpoint)
    try {
      await page.locator('.threadList a').filter({ hasText: 'Atlas only' }).click()
      await held.promise
      await nav('Projects')
      await scope.selectOption({ label: b })
      await active(b)
      await nav('Conversations')
      await page.locator('.threadList a').filter({ hasText: 'Beacon only' }).click()
      await page.locator('article.assistant .completed').waitFor()
    } finally {
      release.resolve()
    }
    await (await late).finished()
    assert.doesNotMatch(await page.locator('main').innerText(), /Atlas only/)
    for (const name of [a, b, a]) {
      await scope.selectOption({ label: name })
      await active(name)
      await page
        .locator('.threadList a')
        .filter({ hasText: name + ' only' })
        .waitFor()
      assert.equal(await page.locator('.threadList a').count(), 1)
    }
  }
  async function restored() {
    await active(a)
    await nav('Conversations')
    await page.locator('.threadList a').filter({ hasText: 'Atlas only' }).click()
    await page.locator('article.assistant .completed').waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /Beacon only/)
    await nav('Settings')
    await page.getByLabel('Theme', { exact: true }).selectOption('light')
    await page.locator('html[data-theme=light]').waitFor()
    await nav('Projects')
    await heading(a)
    await detail.getByText('Uncommitted changes').waitFor()
    await shot('light')
    for (const [width, height] of [
      [820, 1024],
      [390, 844],
      [320, 640],
    ] as const) {
      await page.setViewportSize({ width, height })
      await fits()
      if (width < 760) {
        await btn('Inspect Atlas').click()
        await detail.waitFor()
        await fits()
        await shot('mobile-' + width)
        await btn('All projects').click()
        await page.locator('.projectPick:focus').waitFor()
      } else await shot('tablet')
    }
    await page.setViewportSize({ width: 1366, height: 900 })
  }
  async function removal() {
    await btn('Archive').click()
    await btn('Archive project').click()
    await active('General workspace')
    await btn('Restore project').click()
    await btn('Open project').click()
    await active(a)
    await nav('Conversations')
    await page.locator('.threadList a').filter({ hasText: 'Atlas only' }).waitFor()
    await nav('Projects')
    await btn('Remove registration').click()
    await btn('Remove project').click()
    await active('General workspace')
    await heading(b)
    assert.equal(readFileSync(join(root, a, 'scratch.txt'), 'utf8'), 'untouched')
    await nav('Conversations')
    await page.locator('.threadList a').filter({ hasText: 'Atlas only' }).waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /Beacon only/)
    await scope.selectOption({ label: b })
    await active(b)
    await page.locator('.threadList a').filter({ hasText: 'Beacon only' }).click()
    await page.locator('article.assistant .completed').waitFor()
    await nav('Providers')
    await page.getByText('Native execution blocked', { exact: true }).waitFor()
  }
  async function moved() {
    await nav('Projects')
    await heading(b)
    await detail.getByText('Clean', { exact: true }).waitFor()
    const path = join(root, b)
    renameSync(path, path + '-moved')
    try {
      await btn('Refresh Git status').click()
      await detail.getByText('Folder unavailable', { exact: true }).waitFor()
      assert.equal(await detail.locator('.commit').count(), 0)
    } finally {
      renameSync(path + '-moved', path)
    }
    await btn('Refresh Git status').click()
    await detail.getByText('Clean', { exact: true }).waitFor()
  }
  return { arrange, conversations, delayed, restored, removal, moved }
}
