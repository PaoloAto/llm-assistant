import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname, basename, resolve, delimiter, isAbsolute, relative, sep } from 'node:path'
import { lstat, open, mkdir, mkdtemp, rm, writeFile, opendir, realpath } from 'node:fs/promises'
import { inspection, privateText, remote, Problem, type Inspection } from '@jarvis/contracts'
import { directory, verify, type Location } from './workspace.ts'

type Failure = Exclude<Inspection['state'], 'clean' | 'dirty'>
class Stop extends Error {
  declare message: Failure
  constructor(reason: Failure) {
    super(reason)
  }
}
const windows = process.platform === 'win32'
const commands = {
  status: [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--no-renames',
    '--ignore-submodules=all',
  ],
  subject: ['log', '-1', '--no-show-signature', '--format=%s', 'HEAD', '--'],
} as const

async function executable() {
  // Resolve before spawning. Never search the workspace or use a shell shim.
  for (const root of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(root) || /^[\\/]{2}/.test(root)) continue
    const path = join(root, windows ? 'git.exe' : 'git')
    if (!(await lstat(path).catch(() => null))?.isFile()) continue
    // Prefer the actual Git for Windows binary over its forwarding launcher.
    if (windows && /^(cmd|bin)$/i.test(basename(root))) {
      const binary = join(root, '../mingw64/bin/git.exe')
      if ((await lstat(binary).catch(() => null))?.isFile()) return binary
    }
    return path
  }
  throw new Stop('no-git')
}

export async function git(
  command: keyof typeof commands,
  scratch: string,
  root: string,
  objects: string,
  limits = { timeout: 2600, bytes: 512 * 1024 },
) {
  const file = await executable()
  const env = {
    SystemRoot: process.env.SystemRoot,
    PATH: dirname(file),
    HOME: scratch,
    XDG_CONFIG_HOME: scratch,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(scratch, 'empty'),
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_DIR: scratch,
    GIT_WORK_TREE: root,
    GIT_OBJECT_DIRECTORY: objects,
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  }
  return new Promise<string>((accept, reject) => {
    const child = spawn(file, ['--no-pager', ...commands[command]], {
      cwd: scratch,
      env,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let failure: Failure | undefined
    const chunks: Buffer[] = []
    let bytes = 0
    function stop(reason: Failure) {
      failure ??= reason
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop('timeout'), limits.timeout)
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > limits.bytes) stop('too-large')
      else chunks.push(chunk)
    })
    child.stdout.on('error', () => stop('failed'))
    child.on('error', () => {
      failure ??= 'failed'
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (failure || code !== 0) reject(new Stop(failure ?? 'failed'))
      else accept(Buffer.concat(chunks).toString())
    })
  })
}

async function stat(path: string) {
  return lstat(path).catch((e) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })
}
// Read only fixed metadata and validated branch refs. Refuse links, pipes and oversized files.
async function read(root: string, name: string, max = 65536) {
  const file = join(root, name)
  if (dirname(file) !== root) {
    let parent = root
    for (const part of name.split('/').slice(0, -1)) {
      parent = join(parent, part)
      const info = await stat(parent)
      if (!info) return
      if (!info.isDirectory()) throw new Stop('restricted')
    }
  }
  const info = await stat(file)
  if (!info) return
  if (!info.isFile() || info.nlink !== 1) throw new Stop('restricted')
  if (info.size > max) throw new Stop('too-large')
  const handle = await open(file, 'r')
  try {
    const data = Buffer.alloc(info.size)
    if ((await handle.read(data)).bytesRead !== info.size) throw new Stop('failed')
    return data
  } finally {
    await handle.close()
  }
}

async function metadata(root: string, registered: Location[]) {
  const marker = join(root, '.git')
  const info = await stat(marker)
  if (!info) throw new Stop('folder')
  if (info.isDirectory()) return { control: marker, common: marker }
  // A linked worktree can only refer to another explicitly registered repository.
  const target = (await read(root, '.git', 4096))?.toString().trim()
  if (!target?.startsWith('gitdir: ')) throw new Stop('restricted')
  const control = resolve(root, target.slice(8))
  const owner = registered.find((p) => join(p.path, '.git', 'worktrees', basename(control)) === control)
  if (!owner) throw new Stop('restricted')
  await verify(owner)
  await directory(control)
  const common = join(owner.path, '.git')
  const back = (await read(control, 'gitdir', 4096))?.toString().trim()
  if (
    !back ||
    resolve(control, back) !== marker ||
    (await read(control, 'commondir'))?.toString().trim() !== '../..'
  )
    throw new Stop('restricted')
  return { control, common }
}

async function head(control: string, common: string) {
  const value = (await read(control, 'HEAD', 1024))?.toString().trim()
  if (!value) throw new Stop('failed')
  let branch: string | null = null
  let commit: string | null = value
  if (value.startsWith('ref: refs/heads/')) {
    const ref = value.slice(5)
    branch = ref.slice(11)
    if (
      !branch ||
      branch.length > 256 ||
      privateText(branch) ||
      /[\\:~^?*[\s]|(^|\/)\.|\.\.|\/$|\/\//.test(branch)
    )
      throw new Stop('restricted')
    commit = (await read(common, ref, 1024))?.toString().trim() ?? null
    if (!commit) {
      const packed = (await read(common, 'packed-refs', 2 ** 20))?.toString()
      commit =
        packed
          ?.split(/\r?\n/)
          .find((line) => line.slice(41) === ref)
          ?.slice(0, 40) ?? null
    }
  }
  if (commit !== null && !/^[\da-f]{40}$/.test(commit)) throw new Stop('restricted')
  return { branch, commit }
}

export function coordinates(config: string) {
  let active = false
  for (const line of config.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) active = /^\s*\[remote\s+"origin"\]\s*$/i.test(line)
    const raw = active && line.match(/^\s*url\s*=\s*(\S+)\s*$/i)?.[1]
    if (!raw) continue
    try {
      const url = new URL(raw.replace(/^(?:[\w.-]+@)?([\w.-]+):([^/].*)$/, 'ssh://$1/$2'))
      if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return null
      return remote.safeParse('https://' + url.host + url.pathname).data ?? null
    } catch {
      return null
    }
  }
  return null
}

// Do not load repository config, includes, filters, fsmonitor, hooks or remotes.
// Git sees a disposable index and HEAD. Only local object data is shared.
async function checkObjects(objects: string) {
  if (!(await stat(objects))?.isDirectory()) throw new Stop('restricted')
  let count = 0
  const deadline = Date.now() + 1500
  function bound() {
    if (++count > 50000) throw new Stop('too-large')
    if (Date.now() > deadline) throw new Stop('timeout')
  }
  for await (const group of await opendir(objects)) {
    bound()
    if (!/^(?:info|pack|[0-9a-f]{2})$/.test(group.name)) continue
    if (!group.isDirectory()) throw new Stop('restricted')
    for await (const entry of await opendir(join(objects, group.name))) {
      bound()
      if (!entry.isFile() || /alternates/i.test(entry.name)) throw new Stop('restricted')
    }
  }
}

export async function inspect(location: Location, registered: Location[]): Promise<Inspection> {
  const refreshedAt = new Date().toISOString()
  try {
    await verify(location)
    const root = location.path
    const { common, control } = await metadata(root, registered)
    const objects = join(common, 'objects')
    await checkObjects(objects)
    const { commit, branch } = await head(control, common)
    const config = (await read(common, 'config', 256 * 1024))?.toString() ?? ''
    const index = await read(control, 'index', 16 * 1024 * 1024)
    const temp = await realpath(tmpdir())
    for (const allowed of registered) {
      const rel = relative(allowed.path, temp)
      if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw new Stop('restricted')
    }
    const scratch = await mkdtemp(join(temp, 'jarvis-git-'))
    try {
      await mkdir(join(scratch, 'refs'))
      await writeFile(join(scratch, 'HEAD'), (commit ?? 'ref: refs/heads/unborn') + '\n')
      if (index) await writeFile(join(scratch, 'index'), index)
      const output = await git('status', scratch, root, objects)
      const title = commit ? (await git('subject', scratch, root, objects)).trim() : ''
      let staged = 0,
        modified = 0,
        untracked = 0
      for (const row of output.split('\0')) {
        if (!row) continue
        if (row.startsWith('?? ')) untracked++
        else {
          if (row[0] !== ' ') staged++
          if (row[1] !== ' ') modified++
        }
      }
      await verify(location)
      const summary = title && !privateText(title) ? Array.from(title).slice(0, 120).join('') : null
      return inspection.parse({
        state: output ? 'dirty' : 'clean',
        root,
        branch,
        commit,
        summary,
        remote: coordinates(config),
        staged,
        modified,
        untracked,
        refreshedAt,
      })
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 2 })
    }
  } catch (e) {
    return {
      state: e instanceof Stop ? e.message : e instanceof Problem ? 'unavailable' : 'failed',
      refreshedAt,
    }
  }
}
