import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname, basename, resolve } from 'node:path'
import { inside, trustedGit } from './git-trust.ts'
import { lstat, open, mkdir, mkdtemp, rm, writeFile, opendir, realpath } from 'node:fs/promises'
import { inspection, privateText, remote, Problem, type Inspection } from '@jarvis/contracts'
import { directory, verify, type Location } from './workspace.ts'

type Failure = Exclude<Inspection['state'], 'clean' | 'dirty'>
export class Stop extends Error {
  declare message: Failure
  constructor(reason: Failure) {
    super(reason)
  }
}
const diff = [
  'diff',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--ignore-submodules=all',
  '--unified=3',
]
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
  history: ['log', '-21', '-z', '--no-show-signature', '--format=%H%x00%ct%x00%P%x00%s', 'HEAD', '--'],
  branches: [
    'for-each-ref',
    '--count=61',
    '--format=%(objectname)%00%(committerdate:unix)%00%(refname)',
    'refs/heads/',
  ],
  staged: [...diff, '--cached', '--'],
  working: [...diff, '--'],
} as const

export async function git(
  command: keyof typeof commands,
  scratch: string,
  root: string,
  objects: string,
  limits = { timeout: 2600, bytes: 512 * 1024 },
  exclusions: string[] = [],
  literal?: string,
  signal?: AbortSignal,
) {
  if (!Object.hasOwn(commands, command) || (command === 'staged' || command === 'working') !== !!literal)
    throw new Stop('restricted')
  if (
    literal &&
    (/[\\:\0]/.test(literal) || literal.split('/').some((p) => !p || p === '.' || p === '..'))
  )
    throw new Stop('restricted')
  if (signal?.aborted) throw new Stop('unavailable')
  const file = trustedGit([root, scratch, ...exclusions])
  if (!file) throw new Stop('no-git')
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
    GIT_LITERAL_PATHSPECS: '1',
    LC_ALL: 'C',
  }
  return new Promise<string>((accept, reject) => {
    const child = spawn(file, ['--no-pager', ...commands[command], ...(literal ? [literal] : [])], {
      cwd: scratch,
      env,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let failure: Failure | undefined
    const chunks: Buffer[] = []
    let bytes = 0
    function stop(reason: Failure) {
      failure ??= reason
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop('timeout'), limits.timeout)
    const abort = () => stop('unavailable')
    signal?.addEventListener('abort', abort, { once: true })
    // Treat diagnostics such as inaccessible paths or missing objects as uncertainty.
    child.stderr.on('data', () => stop('failed'))
    child.stderr.on('error', () => stop('failed'))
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
      signal?.removeEventListener('abort', abort)
      if (failure || code !== 0) reject(new Stop(failure ?? 'failed'))
      else {
        try {
          accept(
            new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)),
          )
        } catch {
          reject(new Stop('restricted'))
        }
      }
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
export async function read(root: string, name: string, max = 65536) {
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
    const opened = await handle.stat()
    if (
      opened.dev !== info.dev ||
      opened.ino !== info.ino ||
      opened.size !== info.size ||
      !opened.isFile()
    )
      throw new Stop('restricted')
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

export function validName(name: string) {
  return (
    name.length <= 256 &&
    !privateText(name) &&
    !/[\\:~^?*[\s\uFFFD]|\.\.|@\{/.test(name) &&
    name
      .split('/')
      .every(
        (p) =>
          p &&
          !p.startsWith('.') &&
          !p.endsWith('.') &&
          !p.endsWith('.lock') &&
          !(process.platform === 'win32' && /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)),
      )
  )
}
export async function packedHeads(common: string) {
  const heads = new Map<string, string>()
  const packed = await read(common, 'packed-refs', 2 ** 20)
  for (const line of packed?.toString().split(/\r?\n/) ?? []) {
    if (!line || line.startsWith('#') || /^\^[a-f0-9]{40}$/.test(line)) continue
    const pair = /^([0-9a-f]{40}) refs\/(.+)$/.exec(line)
    if (!pair) throw new Stop('restricted')
    if (pair[2]?.startsWith('heads/')) {
      const name = pair[2].slice(6)
      if (!validName(name) || heads.has(name)) throw new Stop('restricted')
      heads.set(name, String(pair[1]))
      if (heads.size > 1500) throw new Stop('too-large')
    }
  }
  return heads
}
async function head(control: string, common: string) {
  const value = (await read(control, 'HEAD', 1024))?.toString().trim()
  if (!value) throw new Stop('failed')
  let branch: string | null = null
  let commit: string | null = value
  if (value.startsWith('ref: refs/heads/')) {
    const ref = value.slice(5)
    branch = ref.slice(11)
    if (!validName(branch)) throw new Stop('restricted')
    commit =
      (await read(common, ref, 1024))?.toString().trim() ??
      (await packedHeads(common)).get(branch) ??
      null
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
    if (!/^(?:info|pack|[0-9a-f]{2})$/i.test(group.name)) continue
    if (!group.isDirectory()) throw new Stop('restricted')
    for await (const entry of await opendir(join(objects, group.name))) {
      bound()
      if (!entry.isFile() || /alternates/i.test(entry.name)) throw new Stop('restricted')
    }
  }
}

export type GitSession = {
  common: string
  control: string
  root: string
  scratch: string
  commit: string | null
  branch: string | null
  config: string
  index?: Buffer
  run: (
    command: keyof typeof commands,
    literal?: string,
    verifyFile?: () => Promise<void>,
  ) => Promise<string>
}
export type Guard = { excluded: string[]; current: () => boolean; signal?: AbortSignal }
export async function withRepository<T>(
  location: Location,
  registered: Location[],
  guard: Guard,
  view: (session: GitSession) => Promise<T>,
): Promise<T> {
  const excluded = guard.excluded
  await verify(location)
  const root = location.path
  const { common, control } = await metadata(root, registered)
  if (!(await stat(join(common, 'refs')))?.isDirectory()) throw new Stop('restricted')
  const controlRoot = await directory(control)
  const objects = join(common, 'objects')
  await checkObjects(objects)
  const { commit, branch } = await head(control, common)
  const config = (await read(common, 'config', 256 * 1024))?.toString() ?? ''
  // Only inert local ignore data. Never follow includes or core.excludesFile.
  const exclude = await read(common, 'info/exclude')
  if (exclude?.includes(0) || config.includes('\0')) throw new Stop('restricted')
  if (
    /^[ \t]*(?:objectformat|refstorage|sparsecheckout|sparsecheckoutcone|partialclone|worktreeconfig|splitindex)\s*=/im.test(
      config,
    ) ||
    (await stat(join(common, 'reftable'))) ||
    (await stat(join(control, 'config.worktree')))
  )
    throw new Stop('restricted')
  const index = await read(control, 'index', 16 * 1024 * 1024)
  const temp = await realpath(tmpdir())
  if ([root, ...excluded].some((path) => inside(path, temp))) throw new Stop('restricted')
  const scratch = await mkdtemp(join(temp, 'jarvis-git-'))
  try {
    await mkdir(join(scratch, 'refs'))
    if (exclude) {
      await mkdir(join(scratch, 'info'))
      await writeFile(join(scratch, 'info', 'exclude'), exclude)
    }
    await writeFile(join(scratch, 'HEAD'), (commit ?? 'ref: refs/heads/unborn') + '\n')
    if (index) await writeFile(join(scratch, 'index'), index)
    async function revalidate() {
      if (!guard.current()) throw new Stop('unavailable')
      await verify(location)
      const current = await metadata(root, registered)
      if (current.control !== control || current.common !== common) throw new Stop('unavailable')
      await verify(controlRoot)
      const fresh = await read(control, 'index', 16 * 1024 * 1024)
      if (index ? !fresh?.equals(index) : fresh !== undefined) throw new Stop('unavailable')
    }
    const result = await view({
      common,
      control,
      scratch,
      root,
      commit,
      branch,
      config,
      index,
      run: async (command, literal, verifyFile) => {
        await revalidate()
        await verifyFile?.()
        if (!guard.current()) throw new Stop('unavailable')
        return git(command, scratch, root, objects, undefined, excluded, literal, guard.signal)
      },
    })
    await revalidate()
    if (!guard.current() || guard.signal?.aborted) throw new Stop('unavailable')
    const latest = await head(control, common)
    if (latest.commit !== commit || latest.branch !== branch) throw new Stop('unavailable')
    return result
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 2 })
  }
}

export async function inspect(
  location: Location,
  registered: Location[],
  guard: Guard = { excluded: registered.map((p) => p.path), current: () => true },
): Promise<Inspection> {
  const refreshedAt = new Date().toISOString()
  try {
    return await withRepository(
      location,
      registered,
      guard,
      async ({ run, root, commit, branch, config }) => {
        const output = await run('status')
        const title = commit ? (await run('subject')).trim() : ''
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
      },
    )
  } catch (e) {
    return {
      state: e instanceof Stop ? e.message : e instanceof Problem ? 'unavailable' : 'failed',
      refreshedAt,
    }
  }
}
