import { lstat, opendir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { privateText, type Result } from '@jarvis/contracts'
import { read, Stop, validName, packedHeads, type GitSession } from './repository.ts'

const validOid = /^[a-f0-9]{40}$/
function timestamp(raw: string | undefined) {
  if (!raw || !/^\d{1,12}$/.test(raw)) throw new Stop('restricted')
  return new Date(Number(raw) * 1000).toISOString()
}

export async function history(session: GitSession): Promise<Result<'history'>> {
  if (!session.commit) return { view: 'history', rows: [], truncated: false }
  const raw = await session.run('history')
  const parts = raw.split('\0')
  if (parts.pop() !== '' || !parts.length || parts.length % 4 !== 0 || parts.length > 84)
    throw new Stop('failed')
  const rows: Result<'history'>['rows'] = []
  for (let i = 0; i < Math.min(80, parts.length); i += 4) {
    const oid = parts[i]
    const parents = parts[i + 2]?.split(' ').filter(Boolean) ?? []
    if (!oid || !validOid.test(oid) || parents.length > 16 || parents.some((p) => !validOid.test(p)))
      throw new Stop('restricted')
    const title = parts[i + 3]?.trim()
    rows.push({
      oid,
      parents,
      time: timestamp(parts[i + 1]),
      subject: title && !privateText(title) ? Array.from(title).slice(0, 200).join('') : null,
    })
  }
  if (rows[0]?.oid !== session.commit) throw new Stop('failed')
  return { view: 'history', rows, truncated: parts.length > 80 }
}

// A loose head supersedes the same packed head. Only validated branch names
// and OIDs enter the temporary packed-refs file. Never copy ref directories.
async function heads(common: string) {
  const refs = await packedHeads(common)
  function put(name: string, oid: string) {
    if (!validName(name) || !validOid.test(oid)) throw new Stop('restricted')
    refs.set(name, oid)
    if (refs.size > 1500) throw new Stop('too-large')
  }
  let visited = 0
  const deadline = Date.now() + 1200
  async function walk(prefix: string, depth: number): Promise<void> {
    if (depth > 10) throw new Stop('too-large')
    const path = join(common, prefix)
    const info = await lstat(path).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!info) {
      if (depth === 0) throw new Stop('restricted')
      return
    }
    if (!info.isDirectory()) throw new Stop('restricted')
    if (!depth) return walk('refs/heads', 1)
    for await (const entry of await opendir(path)) {
      if (++visited > 1500) throw new Stop('too-large')
      if (Date.now() > deadline) throw new Stop('timeout')
      if (!validName(entry.name)) throw new Stop('restricted')
      const key = prefix + '/' + entry.name
      if (entry.isDirectory()) await walk(key, depth + 1)
      else if (entry.isFile())
        put(key.slice(11), (await read(common, key, 1024))?.toString().trim() ?? '')
      else throw new Stop('restricted')
    }
  }
  await walk('refs', 0)
  return refs
}

export async function branches(s: GitSession): Promise<Result<'branches'>> {
  const refs = await heads(s.common)
  const records = [...refs].sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  const subset = records.slice(0, 60)
  if (s.branch && s.commit && !subset.some(([name]) => name === s.branch))
    subset.splice(59, 1, [s.branch, s.commit])
  const packed = subset.map(([name, oid]) => oid + ' refs/heads/' + name + '\n').join('')
  await writeFile(join(s.scratch, 'packed-refs'), packed)
  const lines = packed ? (await s.run('branches')).trimEnd().split('\n') : []
  if (lines.length !== subset.length) throw new Stop('restricted')
  const rows = lines.map((line) => {
    const [oid, raw, ref] = line.split('\0')
    const name = ref?.slice(11)
    if (!name || !oid || !ref?.startsWith('refs/heads/') || refs.get(name) !== oid)
      throw new Stop('restricted')
    return { oid, name, current: name === s.branch, time: timestamp(raw) }
  })
  rows.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name))
  return { view: 'branches', rows, truncated: refs.size > 60, head: s.branch, tip: s.commit }
}
