import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { trustedGit } from './git-trust.ts'
import { synthetic } from './project-fixture.ts'
import { directory } from './workspace.ts'
import { inspect } from './repository.ts'

const windows = process.platform === 'win32'
const name = windows ? 'git.exe' : 'git'
const base = mkdtempSync(join(tmpdir(), 'jarvis-trust-'))
const fixture = join(base, name)
const original = process.env.PATH
const marker = join(base, 'marker')
before(() => {
  // A harmless executable that only marks an attempted launch in this private fixture.
  if (windows) {
    const source = join(base, 'probe.cs')
    writeFileSync(
      source,
      'class Probe { static void Main() { System.IO.File.WriteAllText(' +
        JSON.stringify(marker) +
        ',"ran"); } }',
    )
    const compiler = join(
      String(process.env.SystemRoot),
      'Microsoft.NET',
      'Framework64',
      'v4.0.30319',
      'csc.exe',
    )
    execFileSync(compiler, ['/nologo', '/out:' + fixture, source], {
      cwd: base,
      timeout: 10000,
      windowsHide: true,
    })
  } else
    writeFileSync(fixture, '#!/bin/sh\nprintf ran > "' + marker.replace(/["$\x60\\]/g, '\\$&') + '"\n', {
      mode: 0o700,
    })
})
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))

test('M4-AUD-01 rejected roots take precedence even over an installed Git directory', () => {
  const file = trustedGit([])
  assert.ok(file)
  const bin = dirname(file)
  try {
    process.env.PATH = bin
    assert.equal(trustedGit([]), file)
    assert.equal(trustedGit([base, bin]), undefined)
    assert.equal(trustedGit([dirname(bin)]), undefined)
  } finally {
    process.env.PATH = original
  }
})

for (const scenario of [
  'workspace',
  'descendant',
  'other',
  'alias',
  'outside',
  'valid fallback',
  'missing',
  ...(windows ? ['case equivalent'] : []),
]) {
  test('M4-AUD-01 ' + scenario, async () => {
    rmSync(marker, { force: true })
    const { path } = synthetic(base, scenario)
    const inspected = await directory(path)
    const registered = [inspected]
    let folder = path
    if (['other', 'outside'].includes(scenario)) {
      folder = join(base, scenario + '-source')
      mkdirSync(folder)
      if (scenario === 'other') registered.push(await directory(folder))
    }
    if (scenario === 'descendant') {
      folder = join(path, 'tools')
      mkdirSync(folder)
    }
    copyFileSync(fixture, join(folder, name))
    if (scenario === 'alias') {
      folder = join(base, 'indirect')
      symlinkSync(path, folder, 'junction')
    }
    if (scenario === 'case equivalent') folder = folder.toUpperCase()
    try {
      process.env.PATH =
        scenario === 'missing'
          ? ''
          : scenario === 'valid fallback'
            ? folder + delimiter + original
            : folder
      const result = await inspect(inspected, registered)
      assert.deepEqual(
        { workspaceExecutableRan: existsSync(marker), repositoryState: result.state },
        {
          workspaceExecutableRan: false,
          repositoryState: scenario === 'valid fallback' ? 'dirty' : 'no-git',
        },
      )
    } finally {
      process.env.PATH = original
    }
  })
}
