import { randomBytes } from 'node:crypto'
import type { IncomingHttpHeaders, Server } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { event, subscribe, type Change } from '@jarvis/contracts'

export class Session {
  readonly host: string
  readonly origin: string
  private cookie: string
  constructor(port: number) {
    this.host = '127.0.0.1:' + port
    this.origin = 'http://' + this.host
    this.cookie = 'jarvis_' + port + '=' + randomBytes(32).toString('hex')
  }
  valid(headers: IncomingHttpHeaders) {
    return (
      headers.host === this.host &&
      (!headers.origin || headers.origin === this.origin) &&
      (!headers['sec-fetch-site'] || ['none', 'same-origin'].includes(headers['sec-fetch-site']))
    )
  }
  bootstrap(headers: IncomingHttpHeaders) {
    return this.valid(headers) &&
      headers['sec-fetch-mode'] === 'navigate' &&
      headers['sec-fetch-dest'] === 'document' &&
      ['none', 'same-origin'].includes(headers['sec-fetch-site'] ?? '')
      ? this.cookie + '; Path=/; HttpOnly; SameSite=Strict'
      : undefined
  }
  authenticated(headers: IncomingHttpHeaders, mutation: boolean) {
    return (
      this.valid(headers) &&
      (!mutation || headers.origin === this.origin) &&
      headers.cookie?.split(/;\s*/).includes(this.cookie) === true
    )
  }
}
export type Log = (name: string) => void

export function gateway(server: Server, session: Session, log: Log, visible: (key: string) => boolean) {
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false })
  const clients = new Map<WebSocket, string | null>()
  const alive = new Set<WebSocket>()
  let closed = false
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (
      closed ||
      req.url !== '/events' ||
      req.method !== 'GET' ||
      clients.size >= 16 ||
      !session.authenticated(req.headers, true)
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    ws.handleUpgrade(req, socket, head, (client) => {
      log('socket.open')
      clients.set(client, null)
      alive.add(client)
      client.on('pong', () => alive.add(client))
      client.on('error', () => client.terminate())
      client.on('close', () => {
        clients.delete(client)
        alive.delete(client)
        log('socket.close')
      })
      client.on('message', (bytes, binary) => {
        try {
          if (binary || client.bufferedAmount > 65536) throw new Error()
          const { conversationId } = subscribe.parse(JSON.parse(bytes.toString()))
          clients.set(client, conversationId && visible(conversationId) ? conversationId : null)
          client.send(JSON.stringify(event.parse({ type: 'subscribed', conversationId })))
        } catch {
          client.close(1008, 'Invalid subscription')
        }
      })
    })
  })
  const beat = setInterval(() => {
    for (const client of clients.keys()) {
      if (!alive.delete(client)) client.terminate()
      else if (client.readyState === WebSocket.OPEN) client.ping()
    }
  }, 20000)
  return {
    publish(value: Change) {
      const change = event.parse(value)
      const data = JSON.stringify(change)
      if (change.type !== 'message.delta') log(change.type)
      if ('conversationId' in change && change.conversationId && !visible(change.conversationId)) return
      for (const [client, conversationId] of clients) {
        if (client.readyState !== WebSocket.OPEN) continue
        if ('turnId' in change && change.conversationId !== conversationId) continue
        if (client.bufferedAmount > 65536) client.terminate()
        else client.send(data)
      }
    },
    close() {
      closed = true
      clearInterval(beat)
      for (const client of clients.keys()) client.terminate()
      return new Promise<void>((resolve) => ws.close(() => resolve()))
    },
    count: () => clients.size,
  }
}
