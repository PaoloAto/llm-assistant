import { constants } from 'node:fs'
import { access, lstat, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, normalize, parse, sep } from 'node:path'
import { Problem, privateText } from '@jarvis/contracts'

const windows = process.platform === 'win32'
export function localPath(value: string) {
  if (
    !isAbsolute(value) ||
    value.length > 1024 ||
    privateText(value) ||
    /^[\\/]{2}/.test(value) ||
    (windows && (!/^[a-z]:[\\/]/i.test(value) || /[<>:"|?*]/.test(value.slice(2))))
  )
    throw new Problem('INVALID_PATH')
  const parts = value.split(windows ? /[\\/]/ : /\//)
  if (
    parts.some(
      (p) =>
        p === '.' ||
        p === '..' ||
        (windows && (/[ .]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))),
    )
  )
    throw new Problem('INVALID_PATH')
  const path = normalize(value)
  if (path === parse(path).root) throw new Problem('INVALID_PATH')
  return path
}

// A path is a user choice, not a permanent capability. Do not follow reparse
// points, including a substituted parent, even when their target is accessible.
export async function directory(value: string) {
  const path = localPath(value)
  try {
    let cursor = parse(path).root
    for (const part of path.slice(cursor.length).split(sep).filter(Boolean)) {
      cursor = join(cursor, part)
      const entry = await lstat(cursor)
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Problem('INVALID_PATH')
    }
    const canonical = localPath(await realpath(path))
    if (windows ? canonical.toLowerCase() !== cursor.toLowerCase() : canonical !== cursor)
      throw new Problem('INVALID_PATH')
    const info = await lstat(canonical, { bigint: true })
    if (!info.isDirectory() || !info.ino) throw new Problem('INVALID_PATH')
    await access(canonical, constants.R_OK | constants.X_OK)
    await (await opendir(canonical)).close()
    return { path: canonical, identity: [info.dev, info.ino, info.birthtimeNs].join(':') }
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem('PATH_UNAVAILABLE')
  }
}
export type Location = Awaited<ReturnType<typeof directory>>
export async function verify(location: Location) {
  const current = await directory(location.path)
  if (current.path !== location.path || current.identity !== location.identity)
    throw new Problem('PATH_UNAVAILABLE')
}
