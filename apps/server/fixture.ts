import { once } from 'node:events'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Registry, unknown } from '@jarvis/providers'
import { application } from './index.ts'

export async function portNumber() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}

export const navigation = {
  'sec-fetch-site': 'none',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
}
export async function setup(t: TestContext, listen = false) {
  const port = await portNumber()
  const events: string[] = []
  const registry = new Registry(async () => unknown())
  const server = application({
    port,
    registry,
    file: ':memory:',
    assets: new Map([['/', { type: 'text/html', content: 'test' }]]),
    log: (e) => events.push(e),
  })
  t.after(() => server.app.close())
  if (listen) await server.start()
  const { app, session } = server
  const home = await app.inject({ url: '/', headers: { host: session.host, ...navigation } })
  const cookie = String(home.headers['set-cookie']).split(';')[0] ?? ''
  const headers = { host: session.host, origin: session.origin, cookie, 'x-jarvis': '1' }
  function api(path: string, payload?: object, override: Record<string, string> = {}) {
    return app.inject({
      url: '/api/' + path,
      headers: { ...headers, ...override },
      payload,
      method: payload ? (path === 'settings' ? 'PATCH' : 'POST') : 'GET',
    })
  }
  async function create() {
    const response = await api('conversations', { provider: 'mock', requestId: randomUUID() })
    return 'conversations/' + response.json().id
  }
  return { ...server, headers, api, create, events, home }
}
