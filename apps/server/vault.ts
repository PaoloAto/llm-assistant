import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath, mkdir, rename, unlink, link, statfs } from 'node:fs/promises'
import { join, sep, parse } from 'node:path'
import { tmpdir } from 'node:os'
import { Problem, type Registration, id } from '@jarvis/contracts'
import { directory, verify, localPath, type Location } from './workspace.ts'
import { safeName } from './structure.ts'

export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const conflict = () => new Problem('NOTE_CONFLICT')
export const limit = () => new Problem('VAULT_LIMIT')
const windows = process.platform === 'win32'
const privatePart = (name: string) =>
  name.startsWith('.') ||
  !safeName(name) ||
  /^(plugins|appdata|credentials|system volume information|windows|programdata)$/i.test(name)
async function local(path: string) {
  const normalized = localPath(path)
  const prefix = normalized.startsWith(tmpdir() + sep) ? tmpdir() + sep : parse(normalized).root
  if (normalized.slice(prefix.length).split(sep).filter(Boolean).some(privatePart))
    throw new Problem('INVALID_PATH')
  if (windows && parse(normalized).root.toUpperCase() !== parse(process.execPath).root.toUpperCase())
    throw new Problem('INVALID_PATH')
  const root = await directory(normalized)
  if (!windows) {
    const fs = await statfs(root.path)
    if (
      process.platform !== 'linux' ||
      ![0xef53, 0x1021994, 0x794c7630, 0x58465342, 0x9123683e].includes(fs.type >>> 0)
    )
      throw new Problem('INVALID_PATH')
  }
  return root
}
export async function connect(path: string, initialize: boolean, previous: Registration | null) {
  const root = await local(path)
  const result: Registration = { root, managed: null, connected: true, token: randomUUID() }
  if (!initialize) return result
  const managed = join(root.path, 'JARVIS')
  if (previous?.managed && previous.root.path === root.path) {
    await validate(previous)
    result.managed = previous.managed
  } else {
    await verify(root)
    try {
      await mkdir(managed, { mode: 0o700 })
    } catch {
      throw new Problem('VAULT_CONFLICT')
    }
    result.managed = await directory(managed)
    for (const part of ['Personal', 'Projects']) {
      await validate(result)
      await mkdir(join(managed, part), { mode: 0o700 })
    }
  }
  await validate(result)
  return result
}
export async function validate(v: Registration) {
  if ((await local(v.root.path)).identity !== v.root.identity) throw new Problem('PATH_UNAVAILABLE')
  if (v.managed) {
    if (v.managed.path !== join(v.root.path, 'JARVIS')) throw new Problem('INVALID_PATH')
    await verify(v.managed)
  }
}
export async function folder(v: Registration, project: string | null, create = false) {
  await validate(v)
  if (!v.managed) {
    if (project || create) throw new Problem('ACCESS_DENIED')
    return v.root
  }
  if (!project) return directory(join(v.managed.path, 'Personal'))
  const parent = await directory(join(v.managed.path, 'Projects'))
  const path = join(parent.path, id.parse(project))
  try {
    await lstat(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    if (!create) return null
    await verify(parent)
    await mkdir(path, { mode: 0o700 })
  }
  return directory(path)
}

export type FileNote = { name: string; content: string; revision: string; updated: number }
export async function readNote(dir: Location, name: string): Promise<FileNote> {
  if (privatePart(name) || !/\.md$/i.test(name) || /[\\/]/.test(name)) throw conflict()
  const path = join(dir.path, name)
  const before = await lstat(path, { bigint: true })
  if (
    !before.isFile() ||
    before.nlink !== 1n ||
    !before.ino ||
    before.size > 16384n ||
    (await realpath(path)) !== path
  )
    throw conflict()
  const file = await open(
    path,
    constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
  )
  try {
    const same = async () => {
      const now = await file.stat({ bigint: true })
      if (
        !now.isFile() ||
        now.nlink !== 1n ||
        now.dev !== before.dev ||
        now.ino !== before.ino ||
        now.ctimeNs !== before.ctimeNs ||
        now.size !== before.size
      )
        throw conflict()
    }
    await same()
    const data = Buffer.alloc(Number(before.size))
    let offset = 0
    while (offset < data.length) {
      const n = (await file.read(data, offset, data.length - offset, offset)).bytesRead
      if (!n) throw conflict()
      offset += n
    }
    await same()
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
    if (content.includes('\0')) throw conflict()
    return {
      name,
      content,
      revision: hash([before.dev, before.ino, before.birthtimeNs, content].join(':')),
      updated: Number(before.mtimeMs),
    }
  } finally {
    await file.close()
  }
}
export async function scan(dir: Location, check: () => void) {
  const files: FileNote[] = []
  let skipped = 0,
    entries = 0,
    size = 0
  const start = performance.now()
  await verify(dir)
  for await (const entry of await opendir(dir.path)) {
    check()
    if (++entries > 2000 || performance.now() - start > 10000) throw limit()
    if (!/\.md$/i.test(entry.name)) continue
    if (files.length >= 1500) throw limit()
    try {
      const file = await readNote(dir, entry.name)
      files.push(file)
      size += Buffer.byteLength(file.content)
    } catch {
      skipped++
    }
    if (size > 8388608) throw limit()
  }
  await verify(dir)
  check()
  return { files, skipped }
}

export async function writeNote(
  dir: Location,
  content: string,
  guard: () => Promise<void>,
  old?: FileNote,
) {
  if (Buffer.byteLength(content) > 16384) throw limit()
  const name = old?.name ?? randomUUID() + '.md'
  const temp = join(dir.path, '.' + randomUUID() + '.tmp')
  const target = join(dir.path, name)
  await guard()
  await verify(dir)
  const handle = await open(temp, 'wx', 0o600)
  const identity = await handle.stat({ bigint: true })
  const checkTemp = async () => {
    await verify(dir)
    const s = await lstat(temp, { bigint: true })
    if (!s.isFile() || s.ino !== identity.ino || s.dev !== identity.dev) throw conflict()
    return s
  }
  let moved = false
  try {
    try {
      await handle.writeFile(content)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await guard()
    if ((await checkTemp()).nlink !== 1n) throw conflict()
    if (old) {
      if ((await readNote(dir, name)).revision !== old.revision) throw conflict()
      await verify(dir)
      await rename(temp, target)
      moved = true
    } else {
      // Publish complete bytes without replacing an existing filename.
      await link(temp, target)
    }
  } finally {
    if (!moved) {
      await checkTemp()
      await unlink(temp)
    }
  }
  await verify(dir)
  return readNote(dir, name)
}
