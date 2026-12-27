import { randomBytes } from 'node:crypto'
import { lstat, opendir, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { privateText, type Result } from '@jarvis/contracts'
import { Stop } from './repository.ts'
import { directory, verify, type Location } from './workspace.ts'

const excluded = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  '.cache',
  '.venv',
  'venv',
  'target',
  'coverage',
  'vendor',
  '.next',
  'out',
  '__pycache__',
  '.idea',
  '.vscode',
  '.artifacts',
  '.ssh',
  '.aws',
  '.codex',
  '.gnupg',
  '.config',
  '.docker',
  '.yarn',
  '__snapshots__',
])
const sensitive =
  /^(?:\.env.*|\.npmrc|\.netrc|\.pypirc|\.gitconfig|id_(rsa|dsa|ed25519|ecdsa).*|\.htpasswd|auth\.json|.*(?:credential|secret|password|token|private[-_]?key).*|.*\.(?:key|pem|der|crt|cer|pfx|p12|kdbx|jks|db|sqlite3?|db3)(?:-.*)?)$/i
export function safeName(name: string) {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    name.isWellFormed() &&
    !/[/\\:\uFFFD]|[. ]$/.test(name) &&
    !privateText(name) &&
    !excluded.has(name.toLowerCase()) &&
    !sensitive.test(name) &&
    !/^(?:git~\d+|\.git~\d+|con|nul|aux|prn|(?:com|lpt)\d)(?:\.|$)/i.test(name)
  )
}
const hints = new Map(
  Object.entries({
    'package.json': 'Node.js',
    'tsconfig.json': 'TypeScript',
    'Cargo.toml': 'Rust',
    'pyproject.toml': 'Python',
    'requirements.txt': 'Python',
    'go.mod': 'Go',
    'pom.xml': 'Java',
    Dockerfile: 'Docker',
    'CMakeLists.txt': 'CMake',
    'pnpm-workspace.yaml': 'pnpm',
    'vite.config.ts': 'Vite',
  }),
)
type Tree = { scope: string; expires: number; remaining: number; paths: Map<string, Location[]> }
export class Structure {
  private trees = new Set<Tree>()
  clear() {
    this.trees.clear()
  }
  async expand(
    root: Location,
    scope: string,
    signal: AbortSignal,
    folder?: string,
  ): Promise<Result<'structure'>> {
    const start = Date.now()
    for (const old of this.trees) if (start >= old.expires) this.trees.delete(old)
    let tree: Tree | undefined
    if (folder) tree = [...this.trees].find((t) => t.scope === scope && t.paths.has(folder))
    else {
      tree = { scope, expires: start + 300000, remaining: 320, paths: new Map() }
      if (this.trees.size >= 16) this.trees.delete([...this.trees][0] as Tree)
      this.trees.add(tree)
    }
    if (!tree || !this.trees.has(tree)) throw new Stop('unavailable')
    const chain = folder ? tree.paths.get(folder) : [root]
    if (!chain || chain.length > 5) throw new Stop('restricted')
    for (const item of chain) await verify(item)
    const path = chain.at(-1)?.path
    if (!path) throw new Stop('restricted')
    const rows: Result<'structure'>['rows'] = []
    let omitted = false,
      truncated = false,
      seen = 0,
      bytes = 0
    for await (const ent of await opendir(path)) {
      if (Date.now() - start > 1600 || signal.aborted) throw new Stop('timeout')
      if (++seen > 240 || rows.length >= 80 || !tree.remaining || bytes > 32000) {
        truncated = true
        break
      }
      if (!safeName(ent.name) || ent.isSymbolicLink() || (!ent.isFile() && !ent.isDirectory())) {
        omitted = true
        continue
      }
      const file = join(path, ent.name)
      const info = await lstat(file)
      if (
        info.isSymbolicLink() ||
        relative(file, await realpath(file)) !== '' ||
        (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))
      ) {
        omitted = true
        continue
      }
      let next: string | null = null
      if (info.isDirectory() && chain.length < 5) {
        const child = await directory(file)
        next = randomBytes(32).toString('hex')
        tree.paths.set(next, [...chain, child])
      }
      const row = {
        name: ent.name,
        type: info.isDirectory() ? ('directory' as const) : ('file' as const),
        folder: next,
        hint: info.isFile() ? (hints.get(ent.name) ?? null) : null,
      }
      if (!tree.remaining) {
        truncated = true
        break
      }
      rows.push(row)
      tree.remaining--
      bytes += Buffer.byteLength(JSON.stringify(row))
    }
    for (const item of chain) await verify(item)
    if (!this.trees.has(tree) || signal.aborted) throw new Stop('unavailable')
    rows.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
    return { view: 'structure', rows, truncated, omitted }
  }
}
