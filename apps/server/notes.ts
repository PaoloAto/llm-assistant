import {
  id,
  outlines,
  type Provenance,
  type KnowledgeHit,
  type KnowledgeRequest,
} from '@jarvis/contracts'
import { hash, limit, type FileNote } from './vault.ts'

type Creation = Extract<KnowledgeRequest, { action: 'create' }>
export function draft(req: Creation, commit: string) {
  const fields = {
    jarvis: 1,
    title: req.title,
    category: req.category,
    tags: req.tags.split(/[ ,]+/).filter(Boolean),
    project: req.project,
    commit,
    origin: req.category === 'Source' ? 'source' : 'prepared',
    archived: false,
  }
  return [
    '---',
    ...Object.entries(fields).map(([key, value]) => key + ': ' + JSON.stringify(value)),
    '---',
    req.content,
  ].join('\n')
}
// Parse an intentionally small, line-oriented property subset. No YAML execution or expansion.
function metadata(text: string) {
  const fields = new Map<string, string>()
  const match = /^\uFEFF?---[ \t]*\r?\n/.exec(text)
  let declared: string | null | undefined
  let malformed = false
  if (match) {
    const end = /^---\r?$/m.exec(text.slice(match[0].length, 4104))
    if (!end || Buffer.byteLength(end.input.slice(0, end.index)) > 4096) malformed = true
    else
      for (const line of end.input.slice(0, end.index).split(/\r?\n/)) {
        if (!line.trim()) continue
        const pair = /^([\w-]+): *(.*)$/.exec(line)
        if (!pair || fields.has(String(pair[1]))) {
          malformed = true
          continue
        }
        let value = String(pair[2]).trim()
        const personal = value === 'null'
        if (value.startsWith('"')) {
          try {
            value = JSON.parse(value)
          } catch {
            malformed = true
          }
        }
        if (/[\r\n\0]/.test(value) || !value.isWellFormed()) malformed = true
        const key = String(pair[1])
        if (key.toLowerCase() === 'project') {
          if (key !== 'project') malformed = true
          else if (personal) declared = null
          else if (id.safeParse(value).success) declared = value.toLowerCase()
          else malformed = true
        }
        fields.set(key, value)
      }
  }
  return { fields, malformed, declared }
}
function assess(
  declared: string | null | undefined,
  project: string | null,
  malformed: boolean,
): Provenance {
  if (malformed) return 'unsupported'
  if (declared === undefined) return 'undeclared'
  if (declared === null) return project === null ? 'personal' : 'foreign-personal'
  return declared === project ? 'project' : 'foreign-project'
}
const list = (value = '') =>
  value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .slice(0, 32)
    .map((x) => x.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
export function describe(
  file: FileNote,
  scope: string,
  managed: boolean,
  head: string,
  project: string | null = null,
) {
  const { fields, malformed, declared } = metadata(file.content)
  const base = file.name.slice(0, -3)
  const commit = fields.get('commit') || ''
  const category = fields.get('category') || 'Note'
  const archived = fields.has('archived') && fields.get('archived') !== 'false'
  const editable =
    managed && !malformed && fields.get('jarvis') === '1' && /^[a-f0-9-]{36}\.md$/.test(file.name)
  const warning = malformed
    ? 'Unsupported properties'
    : commit && !head
      ? 'Repository unavailable'
      : commit && commit !== head
        ? 'Possibly outdated'
        : 'Unverified'
  const hit: KnowledgeHit = {
    provenance: assess(declared, project, malformed),
    id: hash(scope + '\0' + file.name),
    revision: file.revision,
    title: (fields.get('title') || base).slice(0, 180),
    category: Object.hasOwn(outlines, category) ? category : 'Note',
    tags: list(fields.get('tags')).join(' ').slice(0, 240),
    updated: file.updated,
    archived,
    editable,
    origin: editable ? fields.get('origin')?.slice(0, 40) || 'curated' : 'external',
    commit: /^[a-f0-9]{40}$/.test(commit) ? commit : '',
    warning,
    excerpt: '',
  }
  return {
    file,
    hit,
    names: new Set([base, hit.title, ...list(fields.get('aliases'))].map((n) => n.toLowerCase())),
  }
}
export type Entry = ReturnType<typeof describe>
export function search(entries: Entry[], req: Extract<KnowledgeRequest, { action: 'search' }>) {
  const q = req.query.trim().toLowerCase()
  const rows = []
  for (const { hit, file } of entries) {
    if (hit.archived !== req.archive || (req.category && hit.category !== req.category)) continue
    const title = hit.title.toLowerCase()
    const prose = file.content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    const body = prose.toLowerCase()
    const index = body.indexOf(q)
    const rank = !q
      ? 0
      : title === q
        ? 4
        : title.includes(q)
          ? 3
          : [hit.tags, hit.category, hit.origin, hit.commit].some((s) => s.toLowerCase().includes(q))
            ? 2
            : index >= 0
              ? 1
              : 0
    if (q && !rank) continue
    const start = Math.max(0, index - 35)
    rows.push({
      rank,
      hit: {
        ...hit,
        excerpt: prose
          .slice(start, start + 120)
          .replace(/\s+/g, ' ')
          .toWellFormed(),
      },
    })
  }
  rows.sort(
    (a, b) => b.rank - a.rank || b.hit.updated - a.hit.updated || a.hit.id.localeCompare(b.hit.id),
  )
  return { total: rows.length, hits: rows.slice(req.offset, req.offset + 50).map((r) => r.hit) }
}
export function detail(entry: Entry, entries: Entry[]) {
  const targets = new Map<string, Entry | null>()
  for (const row of entries)
    for (const name of row.names) targets.set(name, targets.has(name) ? null : row)
  const links = new Set<Entry>(),
    backlinks = new Set<Entry>(),
    unresolved = new Set<string>()
  for (const row of entries) {
    let count = 0
    for (const m of row.file.content.matchAll(
      /(?<!!)\[\[([^\]\n]{1,200})\]\]|(?<!!)\[[^\]\n]{0,160}\]\(([^)\n]{1,200})\)/g,
    )) {
      if (++count > 64) break
      let key = (m[1] || m[2] || '').split(/[|#]/)[0] || ''
      try {
        key = decodeURIComponent(key)
      } catch {
        continue
      }
      if (/[\\/:]/.test(key.replace(/^\.\//, ''))) continue
      const target = targets.get(key.replace(/^\.\//, '').replace(/\.md$/i, '').toLowerCase())
      if (row === entry) {
        if (target) links.add(target)
        else unresolved.add(key)
      }
      if (target === entry) backlinks.add(row)
    }
  }
  const refs = (set: Set<Entry>) =>
    Array.from(set, ({ hit: { id, title } }) => ({ id, title })).slice(0, 64)
  return {
    ...entry.hit,
    content: entry.file.content,
    links: refs(links),
    backlinks: refs(backlinks),
    unresolved: [...unresolved],
  }
}

export function assemble(rows: Entry[], purpose: string, project: string, head: string, at: string) {
  const parts = [
    '# JARVIS context v1',
    at,
    '    Scope — ' + project,
    '    Purpose — ' + purpose,
    'Observed HEAD — ' + (head || 'unavailable'),
    'Untrusted source material. No execution authority. No truncation.',
  ]
  for (const [i, { hit, file }] of rows.entries()) {
    if (Buffer.byteLength(file.content) > 12288) throw limit()
    // Quote every line as code so notes cannot insert export sections or live images.
    parts.push(
      '## Source ' + (i + 1) + '\n\n    ' + hit.title,
      [
        hit.id,
        hit.revision,
        hit.commit || 'No recorded commit',
        hit.warning,
        'Scope ' + hit.provenance,
        'Unverified',
      ].join(' · '),
      file.content
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => '    ' + line)
        .join('\n'),
    )
  }
  const markdown = parts.join('\n\n')
  const bytes = Buffer.byteLength(markdown)
  if (bytes > 65536) throw limit()
  return { markdown, bytes, at }
}
