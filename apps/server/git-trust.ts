import { closeSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const windows = process.platform === 'win32'
const same = (a: string, b: string) => relative(a, b) === ''
export function inside(root: string, path: string) {
  const delta = relative(root, path)
  return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep)
}

// PATH can narrow or order this list, never extend it. Do not probe arbitrary
// PATH entries (including a workspace, a network share or a package shim).
function installations() {
  if (!windows)
    return ['/usr/bin', '/bin', '/usr/local/bin', '/usr/local/git/bin'].map((dir) => ({
      dir,
      binaries: [dir],
    }))
  const bases = [
    process.env.ProgramW6432,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
  ]
  return bases.flatMap((base) => {
    if (!base || !/^[a-z]:[\\/]/i.test(base)) return []
    const home = join(base, 'Git')
    const binaries = ['mingw64', 'clangarm64', 'mingw32'].map((name) => join(home, name, 'bin'))
    return ['cmd', 'bin', ...binaries.map((path) => relative(home, path))].map((name) => ({
      dir: join(home, name),
      binaries,
    }))
  })
}

export function trustedGit(rejected: string[]) {
  const outside = (path: string) => !rejected.some((root) => inside(root, path))
  const targets = installations()
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(entry) || /^[\\/]{2}/.test(entry)) continue
    const install = targets.find((t) => same(t.dir, resolve(entry)))
    if (!install || !outside(install.dir)) continue
    for (const folder of install.binaries) {
      if (!outside(folder)) continue
      try {
        // Accept Linux's standard merged /usr alias. On Windows resolve
        // cmd/bin forwarding launchers to the native Git for Windows image.
        const dir = realpathSync.native(folder)
        if (!outside(dir) || (!same(dir, folder) && !(folder === '/bin' && dir === '/usr/bin'))) continue
        const path = join(dir, windows ? 'git.exe' : 'git')
        const before = lstatSync(path, { bigint: true })
        if (!before.isFile() || !outside(path) || !same(path, realpathSync.native(path))) continue
        if (!windows) {
          const attrs = statSync(dirname(path))
          if (
            attrs.uid !== 0 ||
            attrs.mode & 0o022 ||
            before.uid !== 0n ||
            before.mode & 0o022n ||
            !(before.mode & 0o111n)
          )
            continue
        }
        const header = Buffer.alloc(4)
        const fd = openSync(path, 'r')
        try {
          readSync(fd, header, 0, 4, 0)
        } finally {
          closeSync(fd)
        }
        if (
          windows
            ? header.toString('ascii', 0, 2) !== 'MZ'
            : !header.equals(Buffer.from([127, 69, 76, 70]))
        )
          continue
        const after = lstatSync(path, { bigint: true })
        if (
          after.isFile() &&
          before.dev === after.dev &&
          before.ino === after.ino &&
          before.ctimeNs === after.ctimeNs &&
          same(realpathSync.native(path), path)
        )
          return path
      } catch {
        // Missing or redirected installations convey no trust.
      }
    }
  }
}
