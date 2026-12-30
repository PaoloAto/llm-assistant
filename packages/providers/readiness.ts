import { accountEvidence, type AccountEvidence } from '@jarvis/contracts'

// Evidence for a conversation-only review. No input can supply execution authority.
function assess(e: AccountEvidence) {
  const blockers: (keyof AccountEvidence)[] = []
  function requireEvidence(key: keyof AccountEvidence, satisfied: boolean) {
    if (!satisfied) blockers.push(key)
  }
  requireEvidence('compatibility', e.compatibility === 'verified')
  requireEvidence('authentication', e.authentication === 'connected')
  requireEvidence('account', e.account !== null)
  requireEvidence('kind', e.kind !== 'unknown')
  requireEvidence('workspace', e.workspace !== null)
  requireEvidence('route', e.route === 'account-native')
  requireEvidence('configuration', e.configuration !== null)
  requireEvidence('capabilities', e.capabilities !== null)
  requireEvidence('model', e.model !== null)
  requireEvidence('entitlement', e.entitlement === 'allowed')
  requireEvidence('workspacePermission', e.workspacePermission === 'allowed')
  requireEvidence('transfer', e.transfer === 'allowed')
  requireEvidence('usage', e.usage !== 'unavailable')
  requireEvidence('normalUsage', e.normalUsage === 'accepted')
  requireEvidence('tools', e.tools === 'denied')
  requireEvidence('filesystem', e.filesystem === 'denied')
  requireEvidence('isolation', e.isolation === 'verified')
  return Object.freeze({
    evidence: e,
    blockers: Object.freeze(blockers),
    authorization: 'required',
    execution: 'blocked',
  } as const)
}

export type Assessment = ReturnType<typeof assess>

// Each refresh revokes the old generation immediately, even on failure or A → B → A.
// A single-use callback prevents a slow earlier observation overwriting newer evidence.
export class EvidenceScope {
  #pending?: symbol
  #current?: Assessment

  invalidate() {
    this.#pending = undefined
    this.#current = undefined
  }

  refresh() {
    this.invalidate()
    const pending = Symbol()
    this.#pending = pending
    return (value: unknown) => {
      if (this.#pending !== pending) return
      this.#pending = undefined
      const result = accountEvidence.safeParse(value)
      if (!result.success) return
      this.#current = assess(result.data)
      return this.#current
    }
  }

  current(snapshot: Assessment) {
    return this.#current !== undefined && this.#current === snapshot
  }

  // A fresh generation may view the same history. It cannot inherit a prior approval.
  sameHistory(snapshot: Assessment, previous: Assessment) {
    if (!this.current(snapshot)) return false
    const now = snapshot.evidence
    const old = previous.evidence
    return (
      [now, old].every(
        (e) =>
          e.account !== null &&
          e.kind !== 'unknown' &&
          e.workspace !== null &&
          e.route === 'account-native' &&
          e.authentication === 'connected' &&
          e.workspacePermission === 'allowed' &&
          e.transfer === 'allowed',
      ) &&
      now.provider === old.provider &&
      now.kind === old.kind &&
      now.account === old.account &&
      now.workspace === old.workspace
    )
  }
}
