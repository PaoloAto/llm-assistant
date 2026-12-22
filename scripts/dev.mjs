import { spawn } from 'node:child_process'

const log = (event) => console.log(JSON.stringify({ event, time: new Date().toISOString() }))
let hint = 'Install Node.js 24.11 or newer and run pnpm install.'
let server
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  try {
    await server?.app.close()
  } catch {
    log('shutdown.failed')
    process.exitCode = 1
  }
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
function open(url) {
  if (process.env.JARVIS_NO_OPEN === '1') return
  const [cmd, args] =
    process.platform === 'win32'
      ? ['explorer.exe', [url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  const failed = () => log('browser.openManually')
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', windowsHide: true, detached: true })
    child.once('error', failed)
    child.unref()
  } catch {
    failed()
  }
}

async function start() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 24 || (major === 24 && minor < 11)) throw Error()
  hint = 'Use pnpm dev without arguments and set JARVIS_PORT to a port from 1024 to 65535.'
  const port = Number(process.env.JARVIS_PORT ?? 4317)
  if (process.argv.length !== 2 || !Number.isInteger(port) || port < 1024 || port > 65535) throw Error()
  hint = 'Run pnpm install in the repository root.'
  const [{ application }, { storage }, { frontend }] = await Promise.all([
    import('../apps/server/index.ts'),
    import('../packages/database/index.ts'),
    import('./frontend.ts'),
  ])
  log('startup')
  hint = 'Website build failed. Run pnpm build to diagnose.'
  const assets = await frontend()
  if (stopping) return
  hint =
    'Cannot open storage. Close other instances, check permissions and preserve the database for recovery.'
  server = application({ port, assets, file: storage(), log })
  hint = 'Cannot start local server. Check the port or set JARVIS_PORT.'
  await server.start()
  if (stopping) return
  const url = server.session.origin + '/'
  console.log('Open JARVIS in your browser at ' + url)
  open(url)
}
start().catch(async (error) => {
  if (!stopping) {
    console.error(
      error?.code === 'EADDRINUSE' ? 'Port in use. Stop the other server or set JARVIS_PORT.' : hint,
    )
    process.exitCode = 1
    await stop()
  }
})
