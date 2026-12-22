import { build } from 'vite'
import { extname } from 'node:path'
import type { Assets } from '../apps/server/index.ts'

export async function frontend() {
  const bundle = await build({
    root: 'apps/web',
    logLevel: 'silent',
    configFile: false,
    envFile: false,
    publicDir: false,
    build: { write: false, assetsInlineLimit: 0 },
  })
  const assets: Assets = new Map()
  const types = new Map([
    ['.html', 'text/html'],
    ['.js', 'text/javascript'],
    ['.css', 'text/css'],
    ['.woff2', 'font/woff2'],
    ['.svg', 'image/svg+xml'],
  ])
  for (const output of Array.isArray(bundle) ? bundle : [bundle]) {
    if (!('output' in output)) throw Error()
    for (const file of output.output) {
      const type = types.get(extname(file.fileName))
      if (!type) throw Error()
      const content = file.type === 'asset' ? file.source : file.code
      assets.set(file.fileName === 'index.html' ? '/' : '/' + file.fileName, {
        type,
        content: typeof content === 'string' ? content : Buffer.from(content),
      })
    }
  }
  if (!assets.has('/')) throw Error()
  return assets
}
