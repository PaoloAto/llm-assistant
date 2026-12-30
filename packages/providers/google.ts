import { event, type Change } from '@jarvis/contracts'
import {
  googleProfile,
  googleRecord,
  type GoogleProfile,
  type GoogleRecord,
  type UsageObservation,
} from '@jarvis/contracts/google'
import { GoogleDecoder } from './google-decoder.ts'
import type { Assessment, EvidenceScope } from './readiness.ts'

type Result = Extract<GoogleRecord, { event: 'result' }>['result']
type Step = Extract<GoogleRecord, { event: 'step_update' }>['step_update']
type Stop =
  | 'failed'
  | 'blocked'
  | 'invalid'
  | 'stale'
  | 'incomplete'
  | 'interrupted'
  | 'cancel-requested'
  | 'cancelled'
type Delta = Extract<Change, { type: 'message.delta' }>
type Outcome =
  | { state: Stop; localCancellation: boolean }
  | { state: 'completed'; deltas: Delta[]; usage: UsageObservation[]; history: object }
type Binding = { handle: object; owner: Assessment; native: string }

// One pair of UUIDs per admission. Never evict an identity to make room.
export const maxOfflineAttempts = 256

// No process, IO, retry or execution capability. One new decoder per synthetic transport.
export class OfflineGoogle {
  #scope: EvidenceScope
  #conversation?: string
  #turns = new Set<string>()
  #messages = new Set<string>()
  #continuation?: 'active' | 'recovery-required' | Binding

  constructor(scope: EvidenceScope) {
    this.#scope = scope
  }

  begin(owner: Assessment, input: unknown, history?: object) {
    const parsed = googleProfile.safeParse(input)
    if (
      !parsed.success ||
      !this.#scope.current(owner) ||
      owner.blockers.length ||
      owner.evidence.provider !== 'google' ||
      parsed.data.model !== owner.evidence.model
    )
      throw Error('BLOCKED')

    const profile = parsed.data
    const prior = this.#continuation
    if (prior === 'recovery-required') throw Error('RECOVERY_REQUIRED')
    const turn = profile.turnId.toLowerCase()
    const message = profile.messageId.toLowerCase()
    if (
      prior === 'active' ||
      history !== prior?.handle ||
      (prior &&
        (!profile.capabilities.resume ||
          this.#conversation !== profile.conversationId ||
          !this.#scope.sameHistory(owner, prior.owner))) ||
      this.#turns.has(turn) ||
      this.#messages.has(message)
    )
      throw Error('BLOCKED')
    if (this.#turns.size >= maxOfflineAttempts) throw Error('ATTEMPT_LIMIT')

    // Admission consumes both IDs and any previous handle before callbacks can run.
    const state = new Turn(profile, prior?.native)
    this.#conversation ??= profile.conversationId
    this.#turns.add(turn)
    this.#messages.add(message)
    this.#continuation = 'active'
    let closed = false
    return Object.freeze({
      push: (chunk: Uint8Array) => {
        if (closed) return
        if (!this.#scope.current(owner)) state.stop('stale')
        else state.push(chunk)
      },
      cancel: () => {
        if (!closed) state.cancel()
      },
      finish: (exit: number | null): Outcome | undefined => {
        if (closed) return
        closed = true
        // Even a reported failure or cancellation cannot prove unchanged history.
        this.#continuation = 'recovery-required'
        try {
          if (!this.#scope.current(owner)) state.stop('stale')
          return state.finish(exit, (native) => {
            const handle = Object.freeze({})
            this.#continuation = { handle, owner, native }
            return handle
          })
        } finally {
          state.clear()
        }
      },
    })
  }
}

class Turn {
  #decoder = new GoogleDecoder()
  #profile: GoogleProfile
  #expected?: string
  #native?: string
  #last?: Step
  #answered = false
  #result?: Result
  #failure?: Stop
  #cancel = false
  #text = ''
  #usage: UsageObservation[] = []
  #deltas: Delta[] = []

  constructor(profile: GoogleProfile, expected?: string) {
    this.#profile = profile
    this.#expected = expected
  }

  cancel() {
    this.#cancel = true
  }

  clear() {
    this.#decoder.close()
    this.#expected = undefined
    this.#native = undefined
    this.#last = undefined
    this.#result = undefined
    this.#text = ''
    this.#usage = []
    this.#deltas = []
  }

  stop(reason: Stop) {
    this.#failure = reason
    this.clear()
  }

  push(bytes: Uint8Array) {
    if (this.#failure) return
    try {
      this.#decoder.feed(bytes, (raw) => this.#accept(raw))
    } catch {
      this.stop(this.#failure ?? 'invalid')
    }
  }

  #block(): never {
    this.#failure = 'blocked'
    throw Error()
  }

  #accept(raw: unknown) {
    if (this.#result) throw Error()
    if (!raw || typeof raw !== 'object' || !('event' in raw)) throw Error()
    if (typeof raw.event !== 'string' || !['init', 'step_update', 'result'].includes(raw.event))
      this.#block()
    if ('step_update' in raw && raw.step_update && typeof raw.step_update === 'object') {
      const s = raw.step_update
      if (
        'tool_info' in s ||
        'tool_name' in s ||
        ('step_type' in s &&
          (typeof s.step_type !== 'string' ||
            !['user_input', 'agent_response', 'checkpoint'].includes(s.step_type)))
      )
        this.#block()
    }
    const record = googleRecord.parse(raw)
    if (record.event === 'init') {
      if (this.#native || (this.#expected && record.conversation_id !== this.#expected)) throw Error()
      const init = record.init
      if (
        init.tools.length ||
        init.permission_mode !== 'request-review' ||
        (init.model !== undefined && init.model !== this.#profile.model)
      )
        this.#block()
      this.#native = record.conversation_id
      return
    }
    if (!this.#native) throw Error()
    if (record.event === 'step_update') {
      this.#step(record.step_update)
      return
    }
    const result = record.result
    if (result.conversation_id !== this.#native || result.num_turns > 1) throw Error()
    if (result.status === 'SUCCESS') {
      if (
        result.num_turns !== 1 ||
        result.error !== undefined ||
        !result.response ||
        this.#last?.state === 'ACTIVE'
      )
        throw Error()
      if (this.#text && result.response !== this.#text) throw Error()
      if (!this.#text) this.#append(result.response)
    }
    if (result.usage)
      this.#usage.push({ scope: this.#expected ? 'unknown' : 'session', counters: result.usage })
    this.#result = result
  }

  #step(step: Step) {
    if (step.conversation_id !== this.#native) throw Error()
    const prior = this.#last
    if (prior?.state === 'ACTIVE') {
      if (step.step_index !== prior.step_index || step.step_type !== prior.step_type) throw Error()
    } else {
      if (prior && step.step_index <= prior.step_index) throw Error()
      if (step.step_type === 'user_input' && prior) throw Error()
      if (step.step_type === 'agent_response') {
        if (this.#answered) throw Error()
        this.#answered = true
      }
      if (step.step_type === 'checkpoint' && !this.#answered) throw Error()
    }
    if (step.text_delta !== undefined) {
      if (step.step_type !== 'agent_response') throw Error()
      this.#append(step.text_delta)
    }
    if (step.usage) {
      if (step.state !== 'DONE') throw Error()
      this.#usage.push({ scope: 'step', index: step.step_index, counters: step.usage })
    }
    this.#last = step
  }

  #append(text: string) {
    if (this.#text.length + text.length > 8192) throw Error()
    const { conversationId, turnId, messageId } = this.#profile
    for (let start = 0; start < text.length; ) {
      let end = Math.min(start + 512, text.length)
      if (end < text.length && !text.slice(start, end).isWellFormed()) end--
      const fragment = text.slice(start, end)
      const delta: Delta = {
        type: 'message.delta',
        conversationId,
        turnId,
        messageId,
        text: fragment,
        offset: this.#text.length,
      }
      event.parse(delta)
      this.#deltas.push(delta)
      this.#text += fragment
      start = end
    }
  }

  finish(exit: number | null, bind: (native: string) => object): Outcome {
    const fail = (state: Stop) => ({ state, localCancellation: this.#cancel })
    if (this.#failure) return fail(this.#failure)
    if (!this.#decoder.close() || !this.#result || !this.#native)
      return fail(this.#cancel ? 'cancel-requested' : 'incomplete')
    switch (this.#result.status) {
      case 'CANCELED':
        return fail('cancelled')
      case 'INTERRUPTED':
        return fail('interrupted')
      case 'ERROR':
      case 'INVALID':
        return fail('failed')
      case 'WAITING':
      case 'RUNNING':
        return fail('incomplete')
      case 'SUCCESS':
        if (this.#cancel) return fail('cancel-requested')
        if (exit !== 0) return fail('incomplete')
        return {
          state: 'completed',
          deltas: this.#deltas,
          usage: this.#usage,
          history: bind(this.#native),
        }
    }
  }
}
