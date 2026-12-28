import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { board } from '../packages/contracts/index.ts'
const api = (page: Page, path: string, body?: object) =>
  page.evaluate(
    async ({ path, body }) => {
      const res = await fetch('/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', 'x-jarvis': '1' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw Error(path + ' ' + res.status)
      return res.json()
    },
    { path, body },
  )
function selectors(page: Page) {
  const work = page.locator('.work')
  const label = (name: string) =>
    [
      'Milestone',
      'Priority',
      'Intended assignment',
      'Exact skill or workflow',
      'Outcome',
      'Task scope',
    ].includes(name)
      ? work.getByRole('combobox', { name, exact: true })
      : work.getByLabel(name, { exact: true })
  const button = (name: string) => work.getByRole('button', { name, exact: true })
  const card = (title: string) => work.locator('.workCard').filter({ hasText: title })
  const nav = (name: string) =>
    page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
  const click = async (name: string) => {
    await button(name).click()
    await work.locator(':scope > fieldset:enabled').waitFor()
  }
  return { work, label, button, card, nav, click }
}
export async function taskFlow(page: Page, root: string) {
  async function project(name: string) {
    const path = join(root, name)
    mkdirSync(path)
    const { revision } = await api(page, 'projects')
    const data = await api(page, 'projects', { revision, fields: { name, path } })
    return String(data.projects.find((p: { name: string }) => p.name === name).id)
  }
  const a = await project('M7 Atlas'),
    b = await project('M7 Beacon')
  await page.reload()
  const { work, label, button, card, nav, click } = selectors(page)
  await nav('Tasks')
  await label('Task scope').selectOption(a)
  await button('New milestone').focus()
  assert.ok(await button('New milestone').evaluate((e) => e.matches(':focus')))
  await page.keyboard.press('Enter')
  await label('Milestone code').fill('M7')
  await label('Title').fill('Release')
  await label('Objective').fill('Review a delivery')
  await label('Acceptance criteria').fill('Sign off milestone')
  await click('Save milestone')
  await work.getByText('No work defined.').waitFor()
  async function create(title: string, dependency = false) {
    await click('Kanban')
    await click('New task')
    await label('Title').fill(title)
    await label('Description').fill('<script>inert</script>')
    await label('Acceptance criteria').fill('Verify ' + title)
    await label('Milestone').selectOption({ label: 'M7 · Release' })
    await label('Priority').selectOption('High')
    await label('Intended assignment').selectOption('Codex')
    await label('Exact skill or workflow').selectOption({ label: 'Project Onboarding · v1' })
    if (dependency) {
      await work.getByText(/Dependencies · choose/).click()
      await work.getByRole('checkbox', { name: /First change/ }).check()
    }
    await click('Save task')
    await work.getByRole('heading', { name: title, exact: true }).waitFor()
  }
  await create('First change')
  await create('Second change', true)
  await click('Kanban')
  await card('Second change').getByText('Blocked by 1').waitFor()
  for (const width of [1920, 1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('main,.work,.lanes,.workCard')).every(
            (e) => e.scrollWidth <= e.clientWidth + 1,
          ),
      ),
      String(width),
    )
  }
  await card('First change').click()
  await click('Edit task')
  await label('Priority').selectOption('Urgent')
  await work.getByText(/Dependencies · choose/).click()
  const dep = work.getByRole('checkbox', { name: /Second change/ })
  await dep.check()
  await click('Save task')
  await work.getByText(/Dependency cycle/).waitFor()
  await dep.uncheck()
  await click('Save task')
  await work.getByText(/Urgent priority/).waitFor()
  await work.getByText('<script>inert</script>', { exact: true }).first().waitFor()
  await click('Move to Ready')
  const evidence = async (title: string) => {
    await label('Verify ' + title).click()
    await work.getByText(/Acceptance criteria · 1\/1/).waitFor()
    await label('Evidence summary').fill('Tested ' + title + ' in isolation')
    await click('Record evidence')
    await click('Move to Awaiting review')
  }
  const review = async (accept: boolean) => {
    await label('Reviewer').fill('External reviewer')
    await label('Outcome').selectOption(accept ? 'Accept' : 'Request changes')
    await label('Review summary').fill(accept ? 'Verified all checks' : 'Found missing check')
    if (!accept) await label('Required corrections').fill('Add regression coverage')
    await click('Record decision')
  }
  await click('Move to In progress')
  await evidence('First change')
  await review(false)
  await click('Move to In progress')
  await evidence('First change')
  await review(true)
  await work.getByText(/Decision recorded/).waitFor()
  await click('Milestones')
  await card('Release').getByText('50% complete').waitFor()
  await click('List')
  await card('Second change').click()
  await click('Edit task')
  const other = await page.context().browser()!.newPage()
  try {
    await other.goto(page.url())
    const state = board.parse(await api(other, 'tasks', { action: 'read', project: a, id: null }))
    const id = state.cards.find((x) => x.title === 'Second change')!.id
    await api(other, 'tasks', {
      action: 'change',
      project: a,
      requestId: crypto.randomUUID(),
      revision: state.revision,
      op: { type: 'move', id, status: 'Ready' },
    })
    await label('Title').fill('Stale attempt')
    await click('Save task')
    await work.getByText(/Newer work exists/).waitFor()
    await click('Refresh tasks')
    await work.getByRole('heading', { name: 'Second change' }).waitFor()
  } finally {
    await other.close()
  }
  await click('Move to In progress')
  await evidence('Second change')
  await review(true)
  await click('Milestones')
  await card('Release').getByText('100% complete').waitFor()
  await card('Release').click()
  await label('Sign off milestone').click()
  await work.getByText(/Acceptance criteria · 1\/1/).waitFor()
  await label('Evidence summary').fill('Reviewed both delivered changes')
  await click('Record evidence')
  await click('Move to Delivered')
  await click('Move to Awaiting review')
  await review(true)
  await work.getByText(/Decision recorded/).waitFor()
  for (const scope of [b, 'personal']) {
    await label('Task scope').selectOption(scope)
    await work.getByText(/No matching work/).waitFor()
    assert.equal(await card('First change').count(), 0)
  }
  await click('New task')
  await label('Title').fill('Personal plan')
  await label('Acceptance criteria').fill('Read personal notes')
  await click('Save task')
  await work.getByRole('heading', { name: 'Personal plan' }).waitFor()
  await label('Task scope').selectOption(a)
  await card('First change').click()
  await work.getByRole('link', { name: 'Open Project Onboarding' }).click()
  await page.getByRole('heading', { name: 'Project Onboarding' }).waitFor()
  assert.equal(await page.getByLabel('Preparation scope').inputValue(), a)
}
export async function taskRestored(page: Page) {
  const { work, nav, click, card, label } = selectors(page)
  await nav('Tasks')
  await label('Task scope').selectOption({ label: 'M7 Atlas' })
  await card('First change').click()
  await work.getByText(/Found missing check/).waitFor()
  await work
    .getByText(/Tested First change in isolation/)
    .first()
    .waitFor()
  await work.getByRole('link', { name: 'Open Project Onboarding' }).waitFor()
  await click('Milestones')
  await card('Release').getByText('100% complete').waitFor()
  await card('Release')
    .getByText(/Accepted/)
    .waitFor()
  await label('Task scope').selectOption('personal')
  await card('Personal plan').waitFor()
  await nav('Providers')
  await page.getByText('Native execution blocked', { exact: true }).waitFor()
}
