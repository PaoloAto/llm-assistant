import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, truncateSync, unlinkSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { binding, fingerprint, receipt } from './authorization.ts'
import { restrictedArgs } from './native.ts'
import { profiles } from './compatibility.ts'
import { model } from './experiment-policy.ts'
import { openConversation } from './native-conversation.ts'
import { prepareReadinessDrill } from './readiness-drill.ts'
import { temporaryRegistry } from './fixtures/registry.ts'
import { responses } from './fixtures/responses.ts'

const denied = /READINESS_DENIED/
function setup(t: TestContext) {
  const { store, dispose } = temporaryRegistry()
  t.after(dispose)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const advance = (ms: number) => { now += ms }
  const scope = binding.parse({
    version: 1, purpose: 'offline-rehearsal', scenario: 'restart-recall', provider: 'openai', auth: 'chatgpt',
    account: fingerprint('user'), workspace: fingerprint('workspace'), executable: fingerprint('file'),
    versionInfo: fingerprint(profiles[1].cli), arguments: fingerprint(restrictedArgs),
    environment: fingerprint('env'), configuration: fingerprint('settings'), directory: fingerprint('empty'),
    permissions: fingerprint('controls'), model, effort: 'low', tier: 'default',
    submissions: 2, perTurnMs: 45000, durationMs: 120000, issued: now, expires: now + 180000,
  })
  const proposal = {
    source: 'synthetic-review', id: randomUUID(), storeId: store.identity, owner: fingerprint('operator'),
    experiment: 'stage-b-restart-recall', scope, binary: profiles[1].binary,
    route: fingerprint('route'), constraints: fingerprint('constraints'),
    limitations: { noHardSpendCap: true, noHardTokenCap: true, remoteStopUncertain: true },
  }
  const appliesTo = fingerprint(proposal)
  const assessment = {
    proposal,
    billing: {
      source: 'simulated-billing-review', appliesTo, checkedAt: now, expires: now + 60000,
      workspace: scope.workspace, model, effort: 'low', tier: 'default', included: true, modelEligible: true,
      tierEligible: true, payerConfirmed: true, routeEquivalent: true, sharedCredits: false,
      purchasedCredits: false, additionalUsage: false, recharge: false, overage: false, downstreamCharges: false,
      apiFallback: false, additionalSpendExcluded: true, meter: 'fixture-meter', applicability: 'confirmed',
    },
    isolation: {
      source: 'simulated-isolation-review', appliesTo, enforcement: scope.permissions,
      checkedAt: now, expires: now + 90000, toolsPrevented: true, externalContextExcluded: true,
      guestSeparate: true, hostMounts: false, clipboard: false, unrestrictedEgress: false,
      credentialsSeparated: true, teardownVerified: true,
    },
  }
  const frame = (stage: string) => ({ source: 'synthetic-snapshot', stage, observedAt: now,
    assessment: structuredClone(assessment), usageWorkspace: scope.workspace, usage: responses()['account/rateLimits/read'] })
  const start = () => prepareReadinessDrill(store, assessment)
  return { store, start, assessment, frame, advance, read: () => receipt(store, proposal.id) }
}

const choice = 'acknowledge-synthetic-risks'
test('bound rehearsal traverses four checks and retires two durable debits with no native capability', t => {
  const { start, read, frame } = setup(t)
  const review = start()
  const confirmation = review.simulateChoice(choice)
  assert.throws(() => openConversation(confirmation))
  assert.throws(() => openConversation(review))
  assert.equal(review.authorized, false)
  review.compare('connect-1', frame('connect-1'), confirmation)
  assert.equal(read().attempts, 0)
  review.compare('submit-1', frame('submit-1'))
  assert.deepEqual(read(), { state: 'active', attempts: 1 })
  review.compare('connect-2', frame('connect-2'))
  review.compare('submit-2', frame('submit-2'))
  assert.deepEqual(read(), { state: 'retired', attempts: 2 })
  assert.throws(() => review.compare('submit-2', frame('submit-2')), denied)
  assert.throws(start, denied)
})

for (const [part, fields] of Object.entries({
  scope: ['account','workspace','executable','versionInfo','arguments','configuration','environment',
    'directory','permissions','model','tier','effort','purpose','submissions'],
  proposal: ['id','binary','storeId','owner','route','constraints','experiment','limitations'],
  billing: ['appliesTo','source','workspace','model','tier','effort','meter','applicability','included',
    'modelEligible','tierEligible','payerConfirmed','routeEquivalent','sharedCredits','purchasedCredits',
    'additionalUsage','recharge','overage','downstreamCharges','apiFallback','additionalSpendExcluded'],
  isolation: ['appliesTo','enforcement','toolsPrevented','guestSeparate','externalContextExcluded','hostMounts',
    'clipboard','unrestrictedEgress','credentialsSeparated','teardownVerified'],
})) test('B.0 ' + part + ' remains pinned at every boundary', t => {
  const { start, read, assessment, frame } = setup(t)
  for (const field of fields) {
    assessment.proposal.id = randomUUID()
    assessment.billing.appliesTo = assessment.isolation.appliesTo = fingerprint(assessment.proposal)
    const review = start()
    review.compare('connect-1', frame('connect-1'), review.simulateChoice(choice))
    review.compare('submit-1', frame('submit-1'))
    review.compare('connect-2', frame('connect-2'))
    const stale = frame('submit-2')
    const { proposal, billing, isolation } = stale.assessment
    const record = (part === 'scope' ? proposal.scope : part === 'billing' ? billing
      : part === 'isolation' ? isolation : proposal) as Record<string, unknown>
    const old = record[field]
    record[field] = typeof old === 'boolean' ? !old : field === 'id' ? randomUUID() : fingerprint('other')
    assert.throws(() => review.compare('submit-2', stale), denied, field)
    assert.throws(() => review.compare('submit-2', frame('submit-2')), denied)
    assert.deepEqual(read(), { state: 'invalidated', attempts: 1 })
  }
})

for (const source of ['missing','serialized','other review','denial','stale','expired billing','rollback']) {
  test('B.0 owner rehearsal rejects ' + source, t => {
    const { start, read, frame, advance, assessment, store } = setup(t)
    function startOther() {
      const copy = structuredClone(assessment)
      copy.proposal.id = randomUUID()
      copy.billing.appliesTo = copy.isolation.appliesTo = fingerprint(copy.proposal)
      return prepareReadinessDrill(store, copy).simulateChoice(choice)
    }
    const review = start()
    if (source === 'denial') assert.throws(() => review.simulateChoice('deny'), denied)
    else {
      const actual = review.simulateChoice(choice)
      const forged = source === 'serialized' ? JSON.parse(JSON.stringify(actual))
        : source === 'other review' ? startOther() : source === 'missing' ? undefined : actual
      if (source === 'stale') advance(30000)
      if (source === 'expired billing') advance(60000)
      if (source === 'rollback') advance(-1)
      assert.throws(() => review.compare('connect-1', frame('connect-1'), forged), denied)
    }
    assert.throws(() => review.simulateChoice(choice), denied)
    assert.equal(read().attempts, 0)
  })
}

for (const problem of ['meter','old','future','credit','unknown payer','workspace','owner conflict','exhausted','wrong boundary','forged']) {
  test('B.0 rejects observation with ' + problem, t => {
    const { start, frame, read, advance } = setup(t)
    const review = start()
    const decision = review.simulateChoice(choice)
    const data = frame('connect-1')
    if (problem === 'old') advance(5001)
    if (problem === 'future') data.observedAt++
    if (problem === 'meter') data.usage.rateLimits.limitId = 'different'
    if (problem === 'credit') data.usage.rateLimits.credits.hasCredits = true
    if (problem === 'unknown payer') data.assessment.billing.payerConfirmed = false
    if (problem === 'workspace') data.usageWorkspace = fingerprint('other')
    if (problem === 'owner conflict') Object.assign(data.usage, { accountId: 'different' })
    if (problem === 'exhausted') data.usage.ordinaryUsageAllowed = false
    if (problem === 'wrong boundary') data.stage = 'submit-1'
    if (problem === 'forged') Object.assign(data, { authorized: true })
    assert.throws(() => review.compare('connect-1', data, decision), denied)
    assert.equal(read().attempts, 0)
  })
}

test('B.0 cannot provision production, accept native claims or admit mismatched billing at preparation', t => {
  const { store, assessment } = setup(t)
  const prepare = () => prepareReadinessDrill(store, assessment)
  assert.throws(() => prepareReadinessDrill({ ...store, root: process.cwd() }, assessment), denied)
  assert.throws(() => prepareReadinessDrill({ ...store, identity: fingerprint('replacement') }, assessment), denied)
  assert.throws(() => prepareReadinessDrill(store, { ...assessment, billing: undefined }), denied)
  for (const change of [{ source: 'browser' }, { sharedCredits: true }, { meter: '' }, { applicability: 'unknown' },
    { workspace: fingerprint('other') }, { tier: 'priority' }, { model: 'other' }, { expires: Date.now() }]) {
    assert.throws(() => prepareReadinessDrill(store, { ...assessment, billing: { ...assessment.billing, ...change } }), denied)
  }
  Object.assign(assessment.proposal.scope, { purpose: 'native' })
  assessment.billing.appliesTo = assessment.isolation.appliesTo = fingerprint(assessment.proposal)
  assert.throws(prepare, denied)
})

for (const problem of ['missing','corrupted']) test('B.0 never recovers ' + problem + ' registry by provisioning', t => {
  const { store, start, frame } = setup(t)
  const review = start()
  const file = join(store.root, 'authorization.sqlite')
  const decision = review.simulateChoice(choice)
  if (problem === 'missing') unlinkSync(file)
  else truncateSync(file, 7)
  assert.throws(() => review.compare('connect-1', frame('connect-1'), decision), denied)
  assert.equal(existsSync(file), problem !== 'missing')
})
