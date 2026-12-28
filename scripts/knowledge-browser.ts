import type { Page } from 'playwright'
import { synthetic } from '../apps/server/project-fixture.ts'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function vaultFlow(page: Page, root: string) {
  const path = join(root, 'Vault'),
    dir = join(path, 'JARVIS', 'Personal')
  const source = () => join(dir, String(readdirSync(dir).find((n) => n !== 'Evidence.md')))
  const row = () => page.locator('.krow strong').filter({ hasText: /^Review log$/ })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const label = (name: string) => page.getByLabel(name, { exact: true })
  const nav = () => page.getByRole('navigation').getByRole('link', { name: 'Knowledge' }).click()
  const editor = page.getByRole('textbox', { name: 'Markdown', exact: true })
  return {
    async create() {
      await page.setViewportSize({ width: 1440, height: 900 })
      mkdirSync(path)
      await nav()
      await label('Vault directory').fill(path)
      await button('Initialize or reconnect').click()
      await button('New note').click()
      await label('Title').fill('Review log')
      await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('Decision')
      await label('Tags').fill('review')
      await editor.fill(
        '# Hello\n<script>throw 42</script> ![](https://invalid.example/img) [[Evidence]]',
      )
      await button('Save note').click()
      await button('Edit').waitFor()
      await page.locator('.reading').getByText('Hello').waitFor()
      assert.equal(await page.locator('.reading img,.reading script,.reading a').count(), 0)
      await button('Edit').click()
      await editor.fill('Revised [[Evidence]]')
      await button('Save note').click()
      await button('Edit').waitFor()
      await page
        .locator('.reading')
        .getByText(/Revised/)
        .waitFor()
      assert.ok(readFileSync(source(), 'utf8').includes('Revised'))
    },
    async review() {
      writeFileSync(
        join(dir, 'Evidence.md'),
        '---\ncommit: ' + '1'.repeat(40) + '\n---\n外部 [[Review log]]',
      )
      await button('Rebuild index').click()
      await page.getByText(/2 indexed/).waitFor()
      await label('Search notes').fill('Revised')
      await label('Filter category').selectOption('Decision')
      await button('Search').click()
      await page.getByText('Results · 1').waitFor()
      await row().click()
      await button('Evidence').first().click()
      await page
        .locator('article')
        .getByText(/Repository unavailable/)
        .waitFor()
      await page
        .locator('.kbar')
        .filter({ hasText: 'Backlinks' })
        .getByRole('button', { name: 'Review log' })
        .click()
      await button('Add to context').click()
      await label('Purpose').fill('Synthetic review')
      await button('Preview context').click()
      await page
        .locator('.kcontext pre')
        .getByText(/Revised/)
        .waitFor()
      const file = page.waitForEvent('download')
      await page.getByRole('button', { name: /Export Markdown/ }).click()
      assert.ok(readFileSync(await (await file).path(), 'utf8').includes('Synthetic review'))
      await button('Clear selection').click()
    },
    async responsive() {
      for (const width of [1920, 1440, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 820 })
        await button('Edit').focus()
        assert.ok(await button('Edit').evaluate((el) => el === document.activeElement))
        assert.ok(
          await page.locator('.knowledge').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          String(width),
        )
        await page.screenshot({ path: '.artifacts/knowledge-' + width + '.png' })
      }
      await button('Back to list').click()
      const folder = label('Knowledge folder')
      const project = await folder.locator('option:not([disabled])').nth(1).getAttribute('value')
      assert.ok(project)
      await folder.selectOption(project)
      await page.getByText('No matching notes.').waitFor()
      await folder.selectOption({ index: 0 })
      await row().click()
      await button('Edit').waitFor()
    },
    async restore() {
      await nav()
      await row().click()
      await button('Edit').click()
      await editor.fill('Unsaved work')
      writeFileSync(source(), readFileSync(source(), 'utf8') + ' external')
      await button('Save note').click()
      await page.getByText(/Note changed or unavailable/).waitFor()
      assert.equal(await editor.inputValue(), 'Unsaved work')
      page.once('dialog', (dialog) => dialog.accept())
      await button('Discard draft').click()
      await page
        .locator('.reading')
        .getByText(/external/)
        .waitFor()
      await button('Disconnect').click()
      await button('Initialize or reconnect').waitFor()
      assert.ok(readFileSync(source(), 'utf8').includes('external'))
    },
  }
}
export async function integrityFlow(page: Page, root: string) {
  const git = synthetic(root, 'freshness')
  const api = async (path: string, body?: object) =>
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
  const catalog = await api('projects')
  const registered = await api('projects', {
    revision: catalog.revision,
    fields: { name: 'Freshness', path: git.path },
  })
  const id = registered.projects.find((p: { name: string }) => p.name === 'Freshness').id
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const path = join(root, 'Vault')
  await page.getByLabel('Vault directory').fill(path)
  await button('Initialize or reconnect').click()
  const folder = page.getByLabel('Knowledge folder')
  await folder.selectOption(id)
  await page.getByText('No matching notes.').waitFor()
  await button('New note').click()
  await page.getByLabel('Title', { exact: true }).fill('Stable handoff')
  await page.getByRole('textbox', { name: 'Markdown', exact: true }).fill('Ready for review')
  await button('Save note').click()
  await page.getByRole('button', { name: 'Edit', exact: true, disabled: false }).waitFor()
  const dir = join(path, 'JARVIS', 'Projects', id)
  const file = join(dir, 'Personal.md')
  const bytes = '---\nproject: null\n---\nPersonal material'
  writeFileSync(file, bytes)
  await button('Rebuild index').click()
  const row = page.locator('.krow:enabled').filter({ hasText: 'Personal material' })
  await row.getByText('Scope mismatch', { exact: true }).waitFor()
  await row.focus()
  assert.ok(await row.evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Enter')
  await page
    .locator('article')
    .getByText(/declares Personal/)
    .waitFor()
  assert.ok(await button('Add to context').isDisabled())
  assert.equal(readFileSync(file, 'utf8'), bytes)
  await button('Back to list').click()
  await page.locator('.krow strong').filter({ hasText: 'Stable handoff' }).click()
  await button('Add to context').click()
  await page.getByLabel('Purpose').fill('Check provenance')
  const preview = button('Preview context')
  await preview.click()
  const download = page.getByRole('button', { name: /Export Markdown/ })
  await download.waitFor()
  const downloads: string[] = []
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  git.run('commit', '--allow-empty', '-qm', 'New revision')
  await download.click()
  await page
    .getByRole('alert')
    .filter({ hasText: /Preview expired/ })
    .waitFor()
  assert.equal(await download.count(), 0)
  assert.equal(await page.getByLabel('Purpose').inputValue(), 'Check provenance')
  assert.deepEqual(downloads, [])
  await preview.click()
  const head = git.run('rev-parse', 'HEAD')
  await page.locator('.kcontext pre').getByText(new RegExp(head)).waitFor()
  const next = page.waitForEvent('download')
  await download.click()
  assert.ok(readFileSync(await (await next).path(), 'utf8').includes(head))
  assert.deepEqual(downloads, ['jarvis-context.md'])
  return id
}
