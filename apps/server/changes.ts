import { createHmac, randomBytes } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { privateText, type Result, type PanelRequest } from '@jarvis/contracts'
import { Stop, type GitSession } from './repository.ts'
import { safeName } from './structure.ts'

type Change = Result<'changes'>['rows'][number]
const secret = randomBytes(32)
function kind(code: string): Change['index'] {
  switch (code) {
    case ' ':
      return null
    case 'M':
      return 'modified'
    case 'D':
      return 'deleted'
    case 'A':
      return 'added'
    default:
      return 'unsupported'
  }
}
export function parseStatus(raw: string) {
  const lines = raw.split('\0')
  if (lines.pop() !== '') throw new Stop('failed')
  return lines.map((line) => {
    const xy = line.slice(0, 2)
    if (line.length < 4 || line[2] !== ' ' || !(/^[ MADTU]{2}$/.test(xy) || xy === '??') || xy === '  ')
      throw new Stop('failed')
    const name = line.slice(3)
    const conflict = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(xy)
    const index = xy === '??' ? null : conflict ? 'conflict' : kind(xy.charAt(0))
    const worktree = xy === '??' ? 'untracked' : conflict ? 'conflict' : kind(xy.charAt(1))
    return { name, index, worktree } as const
  })
}

async function stamp(root: string, name: string) {
  const segments = name.split('/')
  if (segments.length > 20 || !segments.every(safeName)) return
  let path = root
  const ids = []
  for (const part of segments) {
    path = join(path, part)
    const info = await lstat(path, { bigint: true }).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (!info) return ids.join('/') + '/missing'
    if (info.isSymbolicLink() || relative(path, await realpath(path)) !== '') return
    const leaf = path === join(root, name)
    if (leaf ? !info.isFile() || info.nlink !== 1n || info.size > 2n ** 21n : !info.isDirectory()) return
    ids.push(
      [
        info.dev,
        info.ino,
        info.birthtimeNs,
        ...(leaf ? [info.ctimeNs, info.mtimeNs, info.size] : []),
      ].join(':'),
    )
  }
  return ids.join('/')
}

function selectable(value: Change['index']) {
  return value === 'added' || value === 'modified' || value === 'deleted'
}
async function changes(s: GitSession, scope: string) {
  const raw = await s.run('status')
  const status = parseStatus(raw)
  const snapshot = createHmac('sha256', secret)
    .update(scope)
    .update(s.commit ?? 'unborn')
    .update(s.branch ?? '')
    .update(s.index ?? '')
    .update(raw)
    .digest()
  const rows: Change[] = []
  const stamps = new Map<string, string>()
  const deadline = Date.now() + 1600
  for (const row of status.slice(0, 100)) {
    if (Date.now() > deadline) throw new Stop('timeout')
    if (row.name.length > 512 || privateText(row.name)) {
      rows.push({ name: 'Name withheld', index: row.index, worktree: row.worktree, selection: null })
      continue
    }
    const id =
      selectable(row.index) || selectable(row.worktree) ? await stamp(s.root, row.name) : undefined
    const selection = id
      ? createHmac('sha256', snapshot)
          .update(JSON.stringify([row.name, id]))
          .digest('hex')
      : null
    if (id && selection) stamps.set(selection, id)
    rows.push({ ...row, selection })
  }
  return { list: { view: 'changes' as const, rows, truncated: status.length > rows.length }, stamps }
}

export async function changePanel(
  s: GitSession,
  scope: string,
  req: PanelRequest,
): Promise<Result<'changes'> | Result<'diff'> | Result<'notice'>> {
  const { list, stamps } = await changes(s, scope)
  if (req.view !== 'diff') return list
  const { side } = req
  const row = list.rows.find((r) => r.selection === req.selection)
  if (!row) return { view: 'notice', reason: 'stale' }
  if (!selectable(side === 'staged' ? row.index : row.worktree)) throw new Stop('restricted')
  const name = row.name
  const before = stamps.get(req.selection)
  if (!before) throw new Stop('restricted')
  const verifyFile = async () => {
    if (before !== (await stamp(s.root, name))) throw new Stop('unavailable')
  }
  const patch = await s.run(side, name, verifyFile)
  await verifyFile()
  if (!patch) return { view: 'notice', reason: 'stale' }
  if (/^(?:new file mode|deleted file mode|old mode|new mode) (?:120000|160000)/m.test(patch))
    throw new Stop('restricted')
  const binary = /^Binary files .* differ$/m.test(patch) || patch.includes('\0')
  const lines: string[] = []
  let bytes = 0,
    truncated = false
  if (!binary) {
    for (const line of patch.replace(/\n$/, '').split('\n')) {
      // Preserve indentation. Never interpret terminal escape or direction controls.
      const text = line.replaceAll('\t', '    ').replace(/[\p{Cc}\p{Cf}]/gu, '�')
      const display = privateText(text) ? text.slice(0, 1) + '[Sensitive line withheld]' : text
      bytes += Buffer.byteLength(display) + 1
      if (lines.length >= 240 || display.length > 4096 || bytes > 65536) {
        truncated = true
        break
      }
      lines.push(display)
    }
  }
  return { view: 'diff', name, side, binary, lines, truncated }
}
