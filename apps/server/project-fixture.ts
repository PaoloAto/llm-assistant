import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Only for throwaway directories owned by the test harness.
export function synthetic(base: string, name: string, empty = false) {
  const path = join(base, name)
  mkdirSync(path)
  const run = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'core.hooksPath=' + join(base, 'no-hooks'),
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      {
        cwd: path,
        windowsHide: true,
        timeout: 5000,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          HOME: base,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: join(base, 'no-config'),
          GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z',
          GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z',
        },
      },
    ).trim()
  run('init', '-q', '-b', 'main')
  const file = join(path, 'sample.txt')
  if (!empty) {
    writeFileSync(file, 'fixture\n')
    run('add', 'sample.txt')
    run('commit', '-qm', 'Create the local workspace')
  }
  return { path, file, run }
}
