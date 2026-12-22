import { randomUUID } from 'node:crypto'
import { model } from '../experiment-policy.ts'
import { fixture } from './responses.ts'
import { existsSync, lstatSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createRoot, initializeStore, inspectRoot } from '../authorization.ts'

// Only this test fixture owns disposal. Never take a path from a caller.
export function temporaryRegistry() {
  const root = createRoot()
  const initial = inspectRoot(root)
  const store = initializeStore(root)
  return { store, dispose() {
    if (inspectRoot(root) !== initial) throw Error('Fixture changed')
    for (const name of ['authorization.sqlite-journal','authorization.sqlite']) {
      const path = join(root, name)
      if (existsSync(path) && lstatSync(path).isFile()) unlinkSync(path)
    }
    rmdirSync(root)
  } }
}

export function grantFor(storeId: string) {
  return {
    mode: 'offline-rehearsal', id: randomUUID(), storeId, issued: Date.now(), expires: Date.now() + 180_000,
    scenario: 'restart-recall', provider: 'openai', authentication: 'chatgpt',
    model, effort: 'low', tier: 'default', workspace: fixture.workspace, directory: 'fresh-temporary',
    attempts: 2, durationMs: 120_000,
    confirmations: { normalRoute: true, workspace: true, includedUsage: true, entitlement: true,
      noExtraBilling: true, noCreditUseOrPurchase: true, isolation: true, noTokenCapUnderstood: true, exactExperiment: true },
  }
}
