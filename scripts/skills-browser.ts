import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { synthetic } from '../apps/server/project-fixture.ts'

function controls(page: Page) {
  const button = (name: string) => page.locator('.skills').getByRole('button', { name, exact: true })
  const label = (name: string) => page.getByLabel(name, { exact: true })
  const rows = page.locator('.entryRow')
  return { button, label, rows }
}
export async function skillsFlow(page: Page, root: string) {
  const git = synthetic(root, 'offline')
  const api = (path: string, body?: object) =>
    page.evaluate(
      async ({ path, body }) => {
        const response = await fetch('/api/' + path, {
          method: body ? 'POST' : 'GET',
          headers: { 'x-jarvis': '1', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!response.ok) throw Error(path + ' ' + response.status)
        return response.json()
      },
      { path, body },
    )
  const { revision } = await api('projects')
  const catalog = await api('projects', { revision, fields: { name: 'Offline', path: git.path } })
  const project = catalog.projects.find((p: { name: string }) => p.name === 'Offline').id
  const path = join(root, 'Vault')
  const vault =
    (await api('knowledge', { action: 'status' })).vault ??
    (await api('knowledge', { action: 'connect', mode: 'initialize', path })).vault
  const token = vault.token
  await api('knowledge', {
    action: 'create',
    project,
    token,
    title: 'Preparation source',
    content: 'Selected evidence',
    category: 'Handoff',
    tags: '',
  })
  writeFileSync(
    join(path, 'JARVIS', 'Projects', project, 'Mismatch.md'),
    '---\nproject: null\n---\nForeign document',
  )
  await api('knowledge', { action: 'search', project, token, archive: false, offset: 0, query: '' })
  await page.reload()
  await page.getByRole('navigation').getByRole('link', { name: 'Skills' }).click()
  const { button, label, rows } = controls(page)
  await rows.nth(7).waitFor()
  assert.equal(await rows.count(), 8)
  await label('Category').selectOption('Discovery')
  await label('Search library').fill('onboard')
  assert.equal(await rows.count(), 1)
  await rows.first().focus()
  await page.keyboard.press('Enter')
  await page.getByText('Unavailable for execution').waitFor()
  for (const name of ['Favorite', 'Unfavorite', 'Favorite']) await button(name).click()
  await button('Unfavorite').waitFor()
  const scope = () => label('Preparation scope').selectOption(project)
  await scope()
  await label('Purpose').fill('Understand the project')
  const select = async () => {
    await button('Find notes').click()
    const foreign = page.getByRole('checkbox', { name: /Scope mismatch/ })
    await foreign.waitFor()
    assert.ok(await foreign.isDisabled())
    await page.getByRole('checkbox', { name: /Preparation source/ }).check()
  }
  const begin = async () => {
    await select()
    await button('Start rehearsal').click()
    await button('Prepare step').click()
    assert.ok(await label('Understanding objective').evaluate((el) => el.matches(':invalid')))
    await label('Understanding objective').fill('Check <script> boundaries')
    await button('Prepare step').click()
    await button('Confirm review').waitFor()
    assert.equal(await button('Export Markdown').count(), 0)
    const preview = await page
      .locator('.skills article > pre, .skills article fieldset:visible > pre:visible')
      .last()
      .innerText()
    assert.match(preview, /Selected evidence/)
    assert.doesNotMatch(preview, /Foreign document/)
    assert.match(preview, /Check <script>/)
    await button('Confirm review').click()
    await button('Export Markdown').waitFor()
    return preview
  }
  await begin()
  for (const width of [1920, 1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('main,.skills,article')).every(
            (e) => e.scrollWidth <= e.clientWidth + 1,
          ),
      ),
      String(width),
    )
  }
  let downloads = 0
  const count = () => downloads++
  page.on('download', count)
  git.run('commit', '--allow-empty', '-qm', 'new evidence')
  await button('Export Markdown').click()
  await page.getByText(/Evidence changed or is unavailable/).waitFor()
  assert.equal(downloads, 0)
  page.off('download', count)
  const preview = await begin()
  const next = page.waitForEvent('download')
  await button('Export Markdown').click()
  const download = await next
  assert.equal(readFileSync(await download.path(), 'utf8'), preview)
  await download.delete()
  await button('Library').click()
  await button('New skill').click()
  await label('Name').fill('Local brief')
  await label('Description').fill('A reusable example')
  await button('Add input').click()
  await label('Variable key').fill('topic')
  await label('Input label').fill('Topic')
  await label('Preparation template').fill('Explain {{topic}}')
  await button('Save version').click()
  await button('Edit version').click()
  await label('Name').fill('Local brief revised')
  await button('Save version').click()
  await page.getByRole('heading', { name: 'Local brief revised' }).waitFor()
  assert.equal(await label('Definition version').locator('option').count(), 2)
  await button('Workflows').click()
  await rows.nth(3).waitFor()
  await button('New workflow').click()
  await label('Name').fill('Local sequence')
  await label('Description').fill('Two reviewed steps')
  await button('Add step').click()
  await button('Add step').click()
  await page.getByLabel(/^Step 2/).selectOption({ label: 'Local brief · v1' })
  await button('Save version').click()
  await scope()
  await label('Purpose').fill('Verify pinned version')
  await button('Start rehearsal').click()
  await label('Understanding objective').fill('Learn')
  await button('Prepare step').click()
  await button('Confirm review').click()
  await label('Topic').fill('Next')
  await button('Prepare step').click()
  await button('Confirm review').click()
  await page.getByText('Rehearsal completed').waitFor()
  await button('New rehearsal').click()
  await button('Start rehearsal').click()
  await button('Cancel rehearsal').click()
  await page.getByText('Rehearsal cancelled').waitFor()
  await button('History').click()
  await page.locator('.ledger summary').filter({ hasText: 'cancelled' }).waitFor()
  assert.equal(await page.locator('.ledger summary').filter({ hasText: 'completed' }).count(), 3)
  await button('Favorites').click()
  await rows.filter({ hasText: 'Project Onboarding' }).click()
  await scope()
  await label('Purpose').fill('Do not resume')
  await button('Start rehearsal').click()
  await label('Understanding objective').fill('Ephemeral')
  await button('Prepare step').click()
  await button('Confirm review').waitFor()
  return project
}
export async function skillsRestored(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Skills' }).click()
  const { button, label, rows } = controls(page)
  await rows.filter({ hasText: 'Local brief revised' }).click()
  assert.equal(await label('Definition version').locator('option').count(), 2)
  await button('Favorites').click()
  await rows.filter({ hasText: 'Project Onboarding' }).waitFor()
  await button('Workflows').click()
  await rows.filter({ hasText: 'Local sequence' }).waitFor()
  await button('History').click()
  await page.locator('.ledger summary').filter({ hasText: 'interrupted' }).waitFor()
  assert.equal(await button('Confirm review').count(), 0)
  assert.equal(await button('Export Markdown').count(), 0)
  await page.getByRole('navigation').getByRole('link', { name: 'Providers' }).click()
  await page.getByText('Native execution blocked', { exact: true }).waitFor()
}
