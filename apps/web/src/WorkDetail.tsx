import { useState } from 'react'
import {
  decision,
  evidenceKinds,
  proof,
  locked,
  moves,
  finished,
  plan,
  sameRef,
  knowledgeResult,
  eligible,
  ack,
  type Board,
  type SkillResponse,
  type KnowledgeHit,
  type WorkItem,
  type Progress,
} from '@jarvis/contracts'
import { value, type Save } from './WorkEditor.tsx'
import { request } from './client.ts'

export function Meter({ data }: { data: Progress }) {
  return (
    <div className="meter">
      <strong>{data.percent === null ? 'No active work' : data.percent + '% complete'}</strong> ·{' '}
      {data.completed} of {data.total - data.cancelled} tasks
      <progress aria-label="Task completion" value={data.percent ?? 0} max={100} />
      <small>
        {data.ready} ready · {data.active} in progress · {data.blocked} blocked · {data.review} awaiting
        review · {data.cancelled} cancelled
      </small>
    </div>
  )
}
export function Activity({
  data,
  open,
  more,
}: {
  data: Board
  open: (id: string) => void
  more: (before?: number) => void
}) {
  return (
    <section>
      <h3>Activity and review history</h3>
      {!data.activity.length && <p>No entries yet.</p>}
      {data.activity.map((row) => (
        <div className="event" key={row.seq}>
          <small>
            #{row.seq} · {new Date(row.at).toLocaleString()}
          </small>
          {!data.detail && (
            <button type="button" className="quiet" onClick={() => open(row.id)}>
              {data.cards.find((x) => x.id === row.id)?.title}
            </button>
          )}
          <b>{row.label}</b>
          {row.proof && (
            <p>
              {row.seq === data.detail?.evidence ? 'Current' : 'Earlier'} · Owner-reported, unverified
              <br />
              {row.proof.summary}
            </p>
          )}
          {row.decision && (
            <p>
              {row.decision.independent ? 'Independent review reported' : 'Owner decision'} ·{' '}
              {row.decision.reviewer} (supplied label)
              <br />
              {row.decision.baseline || 'No baseline'} → {row.decision.candidate || 'No candidate'}
              <br />
              {row.decision.summary}
              <br />
              Severity · {row.decision.severity} {row.decision.findings}
              <br />
              {row.decision.corrections}
            </p>
          )}
        </div>
      ))}
      <div className="kbar">
        <button type="button" onClick={() => more()}>
          Latest
        </button>
        {data.activity.length === 20 && (
          <button type="button" onClick={() => more(data.activity.at(-1)?.seq)}>
            Older entries
          </button>
        )}
      </div>
    </section>
  )
}
function Notes({ item, save, revision }: { item: WorkItem; save: Save; revision: number }) {
  const [message, show] = useState('')
  const [hits, set] = useState<KnowledgeHit[]>([])
  const [busy, wait] = useState(false)
  async function find(query?: string) {
    wait(true)
    set([])
    show('')
    try {
      if (query === undefined) {
        await request(ack, 'tasks', { action: 'verify', project: item.project, id: item.id, revision })
        show('Current at last check. Select again in Skills before sharing.')
      } else {
        const { vault } = await request(knowledgeResult, 'knowledge', { action: 'status' })
        if (!vault) throw Error()
        const result = await request(knowledgeResult, 'knowledge', {
          action: 'search',
          project: item.project,
          token: vault.token,
          query,
          archive: false,
          offset: 0,
        })
        set(result.hits ?? [])
        show('Only eligible results can be linked.')
      }
    } catch {
      show('Stale or unavailable. Check Knowledge and select a current source.')
    } finally {
      wait(false)
    }
  }
  return (
    <fieldset disabled={busy}>
      <h3>Knowledge reference</h3>
      {item.note && (
        <>
          <p>
            Unverified until checked · {item.note.id.slice(0, 12)} · revision{' '}
            {item.note.revision.slice(0, 12)}
          </p>
          <button type="button" onClick={() => void find()}>
            Check freshness
          </button>
        </>
      )}
      {!locked(item.status) && !item.archived && (
        <>
          <form
            className="kbar"
            onSubmit={(e) => {
              e.preventDefault()
              void find(value(new FormData(e.currentTarget), 'query'))
            }}
          >
            <input aria-label="Note search" name="query" maxLength={128} />
            <button type="submit">Find notes</button>
            {item.note && (
              <button type="button" onClick={() => save({ type: 'link', id: item.id, note: null })}>
                Unlink
              </button>
            )}
          </form>
          {hits.map((h) => (
            <button
              type="button"
              key={h.id}
              disabled={!eligible(h)}
              onClick={() =>
                save({ type: 'link', id: item.id, note: { id: h.id, revision: h.revision } })
              }
            >
              Link {h.title} · {h.provenance} · {h.warning}
            </button>
          ))}
        </>
      )}
      <p role="status">{busy ? 'Checking…' : message}</p>
    </fieldset>
  )
}
function Review({ id, save }: { id: string; save: Save }) {
  const [error, show] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget),
          get = (k: string) => value(data, k)
        const result = decision.safeParse({
          reviewer: get('reviewer'),
          independent: data.has('independent'),
          outcome: get('outcome'),
          summary: get('summary'),
          candidate: get('candidate'),
          baseline: get('baseline'),
          findings: get('findings'),
          severity: get('severity'),
          corrections: get('corrections'),
        })
        if (!result.success)
          return show(
            'Supply a reviewer and at least 10 characters of reasoning. Acceptance requires no open corrections and severity None. Other outcomes need corrections of at least 5 characters.',
          )
        save({ type: 'review', id, value: result.data })
      }}
    >
      <h3>Record review</h3>
      <p>Confirm the evidence and requirements yourself. Reviewer identities are supplied labels.</p>
      <div className="twins">
        <label>
          Reviewer
          <input name="reviewer" required minLength={2} maxLength={80} />
        </label>
        <label>
          Outcome
          <select name="outcome" required>
            <option value="">Choose decision</option>
            <option>Request changes</option>
            <option>Reject</option>
            <option>Accept</option>
          </select>
        </label>
        <label>
          Accepted baseline
          <input name="baseline" maxLength={100} />
        </label>
        <label>
          Candidate revision
          <input name="candidate" maxLength={100} />
        </label>
        <label>
          Finding IDs
          <input name="findings" maxLength={180} />
        </label>
        <label>
          Severity
          <select name="severity">
            <option>None</option>
            <option>Low</option>
            <option>Medium</option>
            <option>High</option>
            <option>Critical</option>
          </select>
        </label>
      </div>
      <label>
        Review summary
        <textarea name="summary" required minLength={10} maxLength={1500} />
      </label>
      <label>
        Required corrections
        <textarea name="corrections" maxLength={1000} />
      </label>
      <label>
        <input type="checkbox" name="independent" /> Independent review reported by owner
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary">
        Record decision
      </button>
    </form>
  )
}
export function WorkDetail({
  data,
  item,
  library,
  scope,
  save,
  open,
  edit,
  more,
}: {
  data: Board
  item: WorkItem
  library: SkillResponse
  scope: string
  save: Save
  open: (id: string) => void
  edit: () => void
  more: (before?: number) => void
}) {
  const [error, show] = useState('')
  const { id, status, fields: f } = item
  const lookup = (id: string) => data.cards.find((x) => x.id === id)
  const card = lookup(id)!
  const editable = !locked(status) && !item.archived
  const children = data.cards.filter((x) => x.milestone === id)
  const ref = f.kind === 'task' ? f.recipe : null
  const all = library.library ?? []
  const recipe = ref && all.find((x) => sameRef(x, ref))
  const enabled = recipe && !recipe.archived && !plan(recipe, all).some((x) => x.archived)
  const href = '#/skills/' + (data.project ?? 'personal') + '/'
  const review = data.activity.find((r) => r.decision)?.decision
  const details =
    f.kind === 'task'
      ? [
          'Milestone · ' + (f.milestone ? lookup(f.milestone)?.title : 'None'),
          'Recipient · ' + f.assignment + ' ' + f.owner,
          'Required tests · ' + (f.tests || 'Unspecified'),
          'Dependencies · ' +
            (f.dependencies.map((x) => lookup(x)?.title + ' (' + lookup(x)?.status + ')').join(', ') ||
              'None'),
          'Recipe · ' + (ref ? ref.id + ' v' + ref.version : 'None'),
        ]
      : []
  const action = finished(status)
    ? 'Decision recorded. Reopen before making changes.'
    : status === 'Awaiting review'
      ? 'Review the evidence below and record a decision.'
      : card.blockers.length
        ? 'Resolve the dependencies first.'
        : card.progress && card.progress.percent !== 100
          ? 'Complete remaining work before recording milestone evidence.'
          : status === 'Delivered'
            ? 'Move to review for a separate acceptance decision.'
            : status === 'Cancelled'
              ? 'Reopen or archive this record.'
              : 'Check each criterion and record evidence before review.'
  return (
    <article className="paper">
      <div className="kbar">
        <small className="overline">
          {scope} · {card.status}
          {item.independent ? ' · Independent acceptance reported' : ''}
          {item.archived ? ' · Archived' : ''}
        </small>
        {editable && (
          <button type="button" onClick={edit}>
            Edit {f.kind}
          </button>
        )}
      </div>
      <h2>{card.title}</h2>
      <p>{f.description}</p>
      {f.kind === 'task' && (
        <>
          <b>
            {f.priority} priority · {f.assignment} {f.owner}
          </b>
          <p>{details.slice(0, 4).join('\n')}</p>
          {ref && (
            <p>
              {details[4]} ·{' '}
              {enabled ? (
                <a href={href + ref.id + '/' + ref.version}>Open {recipe?.spec.name}</a>
              ) : (
                'Archived or unavailable'
              )}
            </p>
          )}
          {f.runId && (
            <p>
              Preparation · {f.runId} ·{' '}
              {library.history?.find((r) => r.runId === f.runId)?.state ?? 'Outside recent history'}
            </p>
          )}
        </>
      )}
      {f.due && <p>Due {f.due}</p>}
      {card.progress && (
        <>
          <Meter data={card.progress} />
          <h3>Task breakdown</h3>
          {!children.length && <p>No work defined.</p>}
          {children.map((c) => (
            <button key={c.id} type="button" className="rowLink" onClick={() => open(c.id)}>
              {c.title} · {c.status}
              {c.archived ? ' · Archived' : ''}
            </button>
          ))}
        </>
      )}
      <p className="next">{action}</p>
      <div className="kbar">
        {!item.archived &&
          moves(item).map((s) => (
            <button key={s} type="button" onClick={() => save({ type: 'move', id, status: s })}>
              {locked(status) && s !== 'Awaiting review' ? 'Reopen · ' : 'Move to '}
              {s}
            </button>
          ))}
        {(finished(status) || status === 'Cancelled') && (
          <button type="button" onClick={() => save({ type: 'archive', id, value: !item.archived })}>
            {item.archived ? 'Restore' : 'Archive'}
          </button>
        )}
      </div>
      <h3>
        Acceptance criteria · {card.done}/{card.total}
      </h3>
      {f.criteria.map((x, i) => (
        <label key={x}>
          <input
            type="checkbox"
            disabled={!editable}
            checked={item.checks[i]}
            onChange={(e) => save({ type: 'check', id, index: i, done: e.target.checked })}
          />{' '}
          {x}
        </label>
      ))}
      {editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const d = new FormData(e.currentTarget)
            const result = proof.safeParse({
              category: value(d, 'category'),
              summary: value(d, 'summary'),
            })
            if (!result.success)
              return show(
                'Provide a meaningful summary or a hexadecimal commit reference of 7–64 characters.',
              )
            save({ type: 'evidence', id, value: result.data })
          }}
        >
          <h3>Owner-reported evidence</h3>
          <p>Stored locally as an unverified claim. Omit secrets.</p>
          <label>
            Evidence category
            <select name="category">
              {evidenceKinds.options.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Evidence summary
            <textarea required minLength={7} maxLength={2000} name="summary" />
          </label>
          {error && <p role="alert">{error}</p>}
          <button type="submit">Record evidence</button>
        </form>
      )}
      {status === 'Awaiting review' && <Review id={id} save={save} />}
      <Notes item={item} save={save} revision={data.revision} />
      <details>
        <summary>Preview task handoff</summary>
        <p>
          Local planning text only. Review before transferring. Select current knowledge separately in
          Skills.
        </p>
        <pre>
          {[
            scope,
            card.title,
            card.status,
            f.description,
            ...details,
            ...f.criteria.map((x, i) => (item.checks[i] ? '[x] ' : '[ ] ') + x),
            review
              ? 'Reported review on this page · ' +
                review.summary +
                ' ' +
                review.findings +
                ' ' +
                review.corrections
              : 'Check review history for findings.',
          ].join('\n')}
        </pre>
        <a href={href + 'SKILL-07/1'}>Prepare provider handoff in Skills</a>
      </details>
      <Activity data={data} open={open} more={more} />
    </article>
  )
}
