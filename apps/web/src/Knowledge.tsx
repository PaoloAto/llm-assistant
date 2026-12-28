import { useEffect, useState, useRef } from 'react'
import { BookOpen, RefreshCw, Plus, Search } from 'lucide-react'
import {
  eligible,
  knowledgeResult,
  outlines,
  type Catalog,
  type KnowledgeHit,
  type KnowledgeResult,
} from '@jarvis/contracts'
import { request, explain } from './client.ts'
import { Stamp } from './ui.tsx'

function scopeNotice(hit: KnowledgeHit, detail = false) {
  switch (hit.provenance) {
    case 'foreign-project':
      return detail
        ? 'Scope mismatch. This note declares a different project. Review its project property in Obsidian before adding it to context.'
        : 'Scope mismatch'
    case 'foreign-personal':
      return detail
        ? 'Scope mismatch. This note declares Personal in a project folder. Review its project property in Obsidian before adding it to context.'
        : 'Scope mismatch'
    case 'unsupported':
      return detail
        ? 'Unsupported metadata. Review the properties in Obsidian before adding this note to context.'
        : 'Unsupported metadata'
    case 'undeclared':
      return 'No declared scope'
    default:
      return ''
  }
}
const call = (body: object) => request(knowledgeResult, 'knowledge', body)
const bodyOf = (s: string) => s.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
const categories = Object.keys(outlines).map((k) => <option key={k}>{k}</option>)
function Preview({ text }: { text: string }) {
  const blocks = text.split(/\r?\n(?=#{1,3} )/).slice(0, 500)
  if (blocks.length >= 500) return <pre>{text}</pre>
  return (
    <div className="reading">
      {blocks.map((block, i) => {
        const [first, ...rest] = block.split(/\r?\n/)
        return /^#{1,3} /.test(first || '') ? (
          <section key={String(i) + first}>
            <h3>{first?.replace(/^#+ /, '')}</h3>
            {rest.join('\n')}
          </section>
        ) : (
          <p key={String(i) + first}>{block}</p>
        )
      })}
    </div>
  )
}
function download(markdown: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }))
  link.download = 'jarvis-context.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function Knowledge({ catalog, disabled }: { catalog: Catalog; disabled: boolean }) {
  const [vault, setVault] = useState<KnowledgeResult['vault']>()
  const [path, setPath] = useState('')
  const [project, setProject] = useState<string | null>(
    () => catalog.projects.find((p) => p.id === location.hash.split('/')[2])?.id ?? null,
  )
  const [index, setIndex] = useState<KnowledgeResult>()
  const [note, setNote] = useState<KnowledgeResult['note']>()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [archive, setArchive] = useState(false)
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState(false)
  const [content, setContent] = useState('')
  const [title, setTitle] = useState('')
  const [tags, setTags] = useState('')
  const [template, setTemplate] = useState<keyof typeof outlines>('Note')
  const [sources, setSources] = useState<KnowledgeHit[]>([])
  const [purpose, setPurpose] = useState('')
  const [packet, setPacket] = useState<KnowledgeResult['packet']>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [contextError, setContextError] = useState('')
  const reader = useRef<HTMLHeadingElement>(null)
  const scope = { token: vault?.token, project }
  const chosen = catalog.projects.find((p) => p.id === project)
  const unavailable = project && (!chosen || chosen.archived)
  const selected = sources.some((s) => s.id === note?.id)
  function clear() {
    setSources([])
    setPacket(undefined)
    setPurpose('')
  }
  async function run(task: () => Promise<void>) {
    setBusy(true)
    setError('')
    setContextError('')
    try {
      await task()
    } catch (e) {
      setIndex(undefined)
      setPacket(undefined)
      if (!editing) setNote(undefined)
      const message = e instanceof Error ? e.message : ''
      setError(
        message === 'NOTE_CONFLICT'
          ? 'Note changed or unavailable. Review the current file before retrying.'
          : message === 'VAULT_LIMIT'
            ? 'Size or scan limit reached. Reduce the selection or folder size.'
            : message === 'VAULT_CONFLICT'
              ? 'Vault conflict. Reload or choose a folder without an existing JARVIS namespace.'
              : explain(e),
      )
    } finally {
      setBusy(false)
    }
  }
  async function list(token = vault?.token, p = project, start = 0, reset = false) {
    setPacket(undefined)
    setIndex(
      await call({
        action: 'search',
        token,
        project: p,
        query: reset ? '' : query,
        offset: start,
        archive: reset ? false : archive,
        category: reset ? undefined : category || undefined,
      }),
    )
    setOffset(start)
  }
  async function attach(body: object) {
    const next = (await call(body)).vault
    setVault(next)
    setPath('')
    setIndex(undefined)
    setNote(undefined)
    clear()
    if (next) {
      const p = next.writable ? project : null
      setProject(p)
      await list(next.token, p, 0, true)
    }
  }
  const initialRead = useRef(() => run(() => attach({ action: 'status' })))
  useEffect(() => {
    void initialRead.current()
  }, [])
  function focus() {
    requestAnimationFrame(() => reader.current?.focus())
  }
  function open(id: string) {
    void run(async () => {
      setNote((await call({ ...scope, action: 'open', id })).note)
      setRaw(false)
      setPacket(undefined)
      focus()
    })
  }
  function browse() {
    setEditing(false)
    setNote(undefined)
    void run(() => list())
  }
  function save() {
    void run(async () => {
      const saved = await call(
        note
          ? { ...scope, action: 'save', id: note.id, revision: note.revision, content }
          : { ...scope, action: 'create', title, category: template, tags, content },
      )
      setEditing(false)
      setNote(saved.note)
      setRaw(false)
      setSources(sources.filter((s) => s.id !== note?.id))
      await list()
      focus()
    })
  }
  function context(exporting = false) {
    void run(async () => {
      setPacket(undefined)
      try {
        const result = await call({
          ...scope,
          purpose,
          notes: sources.map(({ id, revision }) => ({ id, revision })),
          ...(exporting
            ? { action: 'export', at: packet?.at, seal: packet?.seal }
            : { action: 'preview' }),
        })
        if (result.packet && exporting) download(result.packet.markdown)
        setPacket(result.packet)
      } catch (e) {
        const code = e instanceof Error ? e.message : ''
        const reason =
          code === 'STALE_CONTEXT'
            ? 'Repository evidence changed or could not be confirmed.'
            : code === 'INELIGIBLE_SOURCE'
              ? 'A source has conflicting or unsupported properties. Remove it before previewing again.'
              : code === 'NOTE_CONFLICT'
                ? 'A source changed or is missing. Remove it and select the current revision.'
                : code === 'VAULT_LIMIT'
                  ? 'Reduce the selection to fit the size limit.'
                  : code === 'VAULT_CONFLICT'
                    ? 'The vault connection changed. Reload the workspace.'
                    : explain(e)
        setContextError(
          (exporting ? 'Preview expired. ' : 'Context unavailable. ') +
            reason +
            ' Review the sources and preview again before exporting.',
        )
      }
    })
  }
  return (
    <div className="knowledge">
      <div className="kbar">
        <h1>
          <BookOpen /> Knowledge
        </h1>
        <a className="quiet" href={'#/skills/' + (project ?? 'personal')}>
          Skills
        </a>
        <span role="status">
          {busy
            ? 'Working…'
            : vault === undefined
              ? 'Checking vault'
              : !vault
                ? 'Disconnected'
                : !index
                  ? 'Index unavailable'
                  : index.count + ' indexed · ' + index.skipped + ' skipped'}
        </span>
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || disabled}>
        {vault === null && (
          <div className="ksetup">
            <h2>Connect a local folder</h2>
            <p>
              Choose an existing directory on the local system drive. Open it in Obsidian to work with
              the same Markdown files.
            </p>
            <label>
              Vault directory
              <input
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="Full local path"
              />
            </label>
            <h3>Managed vault</h3>
            <p>
              Create JARVIS/Personal and JARVIS/Projects, with one folder per project ID. Only JARVIS
              notes here can be edited. Reconnect the last managed folder the same way.
            </p>
            <button
              type="button"
              className="primary"
              disabled={!path}
              onClick={() => void run(() => attach({ action: 'connect', path, mode: 'initialize' }))}
            >
              Initialize or reconnect
            </button>
            <h3>Existing vault</h3>
            <p>
              Read only Markdown files directly in this directory as personal notes. Subfolders stay
              private.
            </p>
            <button
              type="button"
              disabled={!path}
              onClick={() => void run(() => attach({ action: 'connect', path, mode: 'external' }))}
            >
              Connect read-only
            </button>
          </div>
        )}
        {vault && (
          <>
            <div className="kbar">
              <select
                aria-label="Knowledge folder"
                disabled={editing || !vault.writable}
                value={project || ''}
                onChange={(e) => {
                  const p = e.target.value || null
                  setProject(p)
                  clear()
                  setNote(undefined)
                  setIndex(undefined)
                  setQuery('')
                  setArchive(false)
                  setCategory('')
                  void run(() => list(vault.token, p, 0, true))
                }}
              >
                <option value="">Personal{!vault.writable ? ' · Read only' : ''}</option>
                {catalog.projects.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.archived}>
                    {p.name}
                    {p.archived ? ' · Archived' : ''}
                  </option>
                ))}
              </select>
              <button type="button" disabled={editing} onClick={browse}>
                <RefreshCw />
                Rebuild index
              </button>
              <button
                type="button"
                className="quiet"
                disabled={editing}
                onClick={() => void run(() => attach({ action: 'disconnect', token: vault.token }))}
              >
                Disconnect
              </button>
            </div>
            {unavailable ? (
              <p role="alert">Project archived or unavailable. Markdown remains in the vault.</p>
            ) : (
              <>
                <div className={'kgrid ' + (note || editing ? 'kopen' : '')}>
                  <fieldset disabled={editing} className="klibrary">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        browse()
                      }}
                    >
                      <div className="kbar">
                        <input
                          aria-label="Search notes"
                          placeholder="Search notes"
                          maxLength={128}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        <button type="submit" aria-label="Search">
                          <Search />
                        </button>
                      </div>
                      <select
                        aria-label="Filter category"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      >
                        <option value="">All categories</option>
                        {categories}
                      </select>
                      <label>
                        <input
                          type="checkbox"
                          checked={archive}
                          onChange={(e) => setArchive(e.target.checked)}
                        />{' '}
                        Archived only
                      </label>
                    </form>
                    {vault.writable && (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          setNote(undefined)
                          setTitle('')
                          setTags('')
                          setContent('')
                          setTemplate('Note')
                          setEditing(true)
                          setPacket(undefined)
                          focus()
                        }}
                      >
                        <Plus />
                        New note
                      </button>
                    )}
                    <h3>
                      {query ? 'Results' : 'Recent notes'} · {index?.total ?? '—'}
                    </h3>
                    {index?.total === 0 && <p>No matching notes.</p>}
                    {index?.hits?.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className="krow"
                        aria-pressed={note?.id === h.id}
                        onClick={() => open(h.id)}
                      >
                        <strong>{h.title}</strong>
                        <small>
                          {h.category} · <Stamp iso={new Date(h.updated).toISOString()} />
                        </small>
                        {scopeNotice(h) && <b className={eligible(h) ? '' : 'warn'}>{scopeNotice(h)}</b>}
                        <span>{h.excerpt}</span>
                      </button>
                    ))}
                    <div className="kbar">
                      {offset > 0 && (
                        <button
                          type="button"
                          onClick={() => void run(() => list(vault.token, project, offset - 50))}
                        >
                          Previous
                        </button>
                      )}
                      {(index?.total || 0) > offset + 50 && (
                        <button
                          type="button"
                          onClick={() => void run(() => list(vault.token, project, offset + 50))}
                        >
                          Next
                        </button>
                      )}
                    </div>
                  </fieldset>
                  <article>
                    <h2 ref={reader} tabIndex={-1}>
                      {note?.title || (editing ? 'New note' : 'Select a note')}
                    </h2>
                    {editing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          save()
                        }}
                      >
                        {!note && (
                          <>
                            <label>
                              Title
                              <input
                                required
                                maxLength={120}
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                              />
                            </label>
                            <label>
                              Template
                              <select
                                value={template}
                                onChange={(e) => {
                                  const key = e.target.value as keyof typeof outlines
                                  if (
                                    content &&
                                    !window.confirm('Replace the draft with this template?')
                                  )
                                    return
                                  setTemplate(key)
                                  setContent(outlines[key].map((s) => '## ' + s + '\n\n').join(''))
                                }}
                              >
                                {categories}
                              </select>
                            </label>
                            <label>
                              Tags
                              <input
                                maxLength={200}
                                value={tags}
                                onChange={(e) => setTags(e.target.value)}
                              />
                            </label>
                          </>
                        )}
                        <label>
                          Markdown
                          <textarea
                            rows={14}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                          />
                        </label>
                        <div className="kbar">
                          <button className="primary" type="submit">
                            Save note
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm('Discard draft and reload?')) {
                                setEditing(false)
                                if (note) open(note.id)
                              }
                            }}
                          >
                            Discard draft
                          </button>
                        </div>
                        <h3>Preview</h3>
                        <Preview text={content} />
                      </form>
                    ) : note ? (
                      <>
                        <p>
                          {note.category} · {note.tags} · {note.archived ? 'Archived' : note.warning}
                        </p>
                        {scopeNotice(note) && (
                          <p role="status" className={eligible(note) ? '' : 'warn'}>
                            {scopeNotice(note, true)}
                          </p>
                        )}
                        <div className="kbar">
                          <button type="button" onClick={browse}>
                            Back to list
                          </button>
                          <button type="button" onClick={() => open(note.id)}>
                            Reload
                          </button>
                          <button type="button" onClick={() => setRaw(!raw)}>
                            {raw ? 'Preview' : 'Raw Markdown'}
                          </button>
                          {note.editable && !note.archived && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditing(true)
                                setContent(bodyOf(note.content))
                                setPacket(undefined)
                              }}
                            >
                              Edit
                            </button>
                          )}
                          {!note.archived && (
                            <button
                              type="button"
                              className="primary"
                              onClick={() => {
                                setPacket(undefined)
                                setSources(
                                  selected
                                    ? sources.filter((s) => s.id !== note.id)
                                    : [...sources, note],
                                )
                              }}
                              disabled={!selected && (!eligible(note) || sources.length >= 20)}
                            >
                              {selected ? 'Remove from context' : 'Add to context'}
                            </button>
                          )}
                        </div>
                        {raw ? (
                          <pre>{note.content}</pre>
                        ) : (
                          <Preview
                            text={
                              note.warning === 'Unsupported properties'
                                ? note.content
                                : bodyOf(note.content)
                            }
                          />
                        )}
                        <details>
                          <summary>Source and revision</summary>
                          <p>
                            Folder · {chosen?.name || 'Personal'} · {note.origin} · Unverified
                          </p>
                          <p>Commit {note.commit || 'unavailable'}</p>
                          <code>{note.revision}</code>
                          {note.editable && !note.archived && (
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    'Set archived to true for “' +
                                      note.title +
                                      '”? This excludes it from active results and context.',
                                  )
                                )
                                  void run(async () => {
                                    await call({
                                      ...scope,
                                      action: 'archive',
                                      confirm: true,
                                      id: note.id,
                                      revision: note.revision,
                                    })
                                    clear()
                                    setNote(undefined)
                                    await list()
                                  })
                              }}
                            >
                              Archive note
                            </button>
                          )}
                        </details>
                        {(['links', 'backlinks'] as const).map((k) => (
                          <div className="kbar" key={k}>
                            <h3>{k === 'links' ? 'Links' : 'Backlinks'}</h3>
                            {!note[k].length && 'None'}
                            {note[k].map((r) => (
                              <button type="button" key={r.id} onClick={() => open(r.id)}>
                                {r.title}
                              </button>
                            ))}
                          </div>
                        ))}
                        {!!note.unresolved.length && (
                          <p>Missing or ambiguous · {note.unresolved.join(', ')}</p>
                        )}
                      </>
                    ) : (
                      <p>
                        Read a note here, then choose which sources to include in a handoff. Nothing is
                        sent to a provider.
                      </p>
                    )}
                  </article>
                </div>
                {!!sources.length && !editing && (
                  <section className="kcontext">
                    <h2>
                      Context · {chosen?.name || 'Personal'} · {sources.length}/20
                    </h2>
                    {sources.map((s) => (
                      <div key={s.id} className="kbar">
                        <strong>{s.title}</strong>
                        {s.warning} {scopeNotice(s)}
                        <button
                          type="button"
                          onClick={() => {
                            setSources(sources.filter((x) => x !== s))
                            setPacket(undefined)
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <label>
                      Purpose
                      <input
                        maxLength={300}
                        value={purpose}
                        onChange={(e) => {
                          setPurpose(e.target.value)
                          setPacket(undefined)
                        }}
                      />
                    </label>
                    <div className="kbar">
                      <button type="button" disabled={!purpose.trim()} onClick={() => context()}>
                        Preview context
                      </button>
                      <button type="button" onClick={clear}>
                        Clear selection
                      </button>
                    </div>
                    {contextError && <p role="alert">{contextError}</p>}
                    {packet && (
                      <>
                        <pre>{packet.markdown}</pre>
                        <button type="button" className="primary" onClick={() => context(true)}>
                          Export Markdown · {packet.bytes} bytes
                        </button>
                      </>
                    )}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
    </div>
  )
}
