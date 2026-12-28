import Fastify from 'fastify'
import { Registry } from '@jarvis/providers'
import { Store, version } from '@jarvis/database'
import { Conversations } from '@jarvis/core'
import * as c from '@jarvis/contracts'
import { gateway, Session, type Log } from './gateway.ts'
import { directory } from './workspace.ts'
import { Inspections } from './inspection.ts'
import { Knowledge } from './knowledge.ts'
import { Skills } from './skills.ts'

export type Assets = Map<string, { content: string | Uint8Array; type: string }>
function input<T>(schema: c.Schema<T>, body: unknown) {
  const result = schema.safeParse(body)
  if (!result.success) throw new c.Problem('INVALID_INPUT')
  return result.data
}
const codes = {
  INVALID_WORK: 409,
  STALE_WORK: 409,
  DEPENDENCY_CYCLE: 409,
  NEEDS_PROOF: 409,
  WORK_LIMIT: 422,
  INVALID_RUN: 409,
  PREPARATION_LIMIT: 422,
  STALE_CONTEXT: 409,
  INELIGIBLE_SOURCE: 409,
  VAULT_CONFLICT: 409,
  NOTE_CONFLICT: 409,
  VAULT_LIMIT: 422,
  INVALID_INPUT: 400,
  ACCESS_DENIED: 403,
  BUSY: 409,
  DUPLICATE: 409,
  NOT_FOUND: 404,
  INTERNAL: 500,
  UNAVAILABLE: 503,
  INVALID_PATH: 400,
  PATH_UNAVAILABLE: 422,
  STALE_PROJECT: 409,
}
export function application(options: {
  port: number
  file: string
  assets: Assets
  registry?: Registry
  log?: Log
}) {
  const { port, file, assets, registry = new Registry(), log = () => {} } = options
  const session = new Session(port)
  const app = Fastify({
    logger: false,
    bodyLimit: 24576,
    requestTimeout: 10000,
    connectionTimeout: 15000,
    forceCloseConnections: true,
    exposeHeadRoutes: false,
  })
  const db = new Store(file)
  log(db.migrated ? 'storage.migrated' : 'storage.restored')
  const sockets = gateway(app.server, session, log, (key) => db.get(key).projectId === db.active())
  let healthy = true
  const service = new Conversations(db, registry, sockets.publish, () => {
    healthy = false
    log('storage.failure')
    sockets.publish({ type: 'providers.changed' })
  })
  const refresh = () => registry.refresh(() => sockets.publish({ type: 'providers.changed' }))
  app.setErrorHandler((e, _req, reply) => {
    const status = (e as { statusCode?: number }).statusCode
    const error =
      e instanceof c.Problem
        ? e.message
        : status && status >= 400 && status < 500
          ? 'INVALID_INPUT'
          : 'INTERNAL'
    log(error)
    reply.code(codes[error]).send(c.fault.parse({ error }))
  })
  app.setNotFoundHandler(() => {
    throw new c.Problem('NOT_FOUND')
  })
  app.addHook('onRequest', async (req, reply) => {
    const headers = req.headers
    reply.headers({
      'content-security-policy':
        "default-src 'self'; font-src 'self' data:; img-src 'self' data:; connect-src 'self' ws://" +
        session.host +
        "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      'x-frame-options': 'DENY',
    })
    if (!session.valid(headers)) throw new c.Problem('ACCESS_DENIED')
    if (req.url.includes('?')) throw new c.Problem('INVALID_INPUT')
    input(c.empty, req.query)
    const read = req.method === 'GET'
    if (read && req.url === '/api/health') return
    if (read && req.url === '/') {
      const cookie = session.bootstrap(headers)
      if (!cookie) throw new c.Problem('ACCESS_DENIED')
      reply.header('set-cookie', cookie)
      return
    }
    if (!session.authenticated(headers, !read)) throw new c.Problem('ACCESS_DENIED')
    if (read && assets.has(req.url)) return
    if (headers['x-jarvis'] !== '1') throw new c.Problem('ACCESS_DENIED')
    if (!read && headers['content-type']?.split(';')[0] !== 'application/json')
      throw new c.Problem('INVALID_INPUT')
    if (!healthy) throw new c.Problem('UNAVAILABLE')
  })
  for (const [path, item] of assets) {
    app.get(path, async (_req, reply) => {
      reply.type(item.type)
      if (path !== '/') return reply.send(item.content)
      // Render only enum/boolean attributes before first paint. Keep the no-inline CSP.
      const { theme, reducedMotion } = db.settings()
      return reply.send(
        Buffer.from(item.content)
          .toString()
          .replace(
            '<html lang="en"',
            `<html lang="en" data-theme="${theme}" data-reduced="${reducedMotion}"`,
          ),
      )
    })
  }
  app.get('/api/health', async () => ({ ok: healthy }))
  app.get('/api/system/status', async () => {
    db.settings()
    return c.status.parse({ app: 'running', storage: 'connected', schema: version })
  })
  app.get('/api/providers', async () => registry.list())
  app.post('/api/providers/codex/diagnostics', async (req) => {
    input(c.empty, req.body)
    void refresh()
    return registry.list()
  })
  app.get('/api/settings', async () => db.settings())
  app.patch('/api/settings', async (req) => db.save(input(c.preferences, req.body)))
  const inspections = new Inspections(db)
  const knowledge = new Knowledge(db, inspections)
  const skills = new Skills(db, knowledge, inspections)
  app.post('/api/tasks', async (req, reply) => {
    const body = input(c.workRequest, req.body)
    if (body.project) {
      const project = db.project(body.project)
      if (project.record.archived && body.action !== 'read') throw new c.Problem('STALE_PROJECT')
    }
    if (body.action === 'read') return db.work.read(body)
    if (body.action === 'verify' || (body.op.type === 'link' && body.op.note)) {
      const note =
        body.action === 'verify'
          ? db.work.read({ action: 'read', project: body.project, id: body.id }).detail?.note
          : body.op.type === 'link'
            ? body.op.note
            : null
      const vault = db.vault()
      if (!vault?.connected || !note) throw new c.Problem('STALE_CONTEXT')
      const abort = new AbortController()
      reply.raw.once('close', () => abort.abort())
      await knowledge.run(
        {
          action: 'preview',
          purpose: 'Validate task link',
          project: body.project,
          token: vault.token,
          notes: [note],
        },
        abort.signal,
      )
      if (abort.signal.aborted) throw new c.Problem('UNAVAILABLE')
      if (body.action === 'verify') {
        if (body.revision !== db.work.revision(body.project ?? 'personal'))
          throw new c.Problem('STALE_WORK')
        return { id: body.id }
      }
    }
    const result = db.work.change(body)
    sockets.publish({ type: 'tasks.changed' })
    return result
  })
  app.post('/api/skills', async (req, reply) => {
    const abort = new AbortController()
    reply.raw.once('close', () => abort.abort())
    return c.skillResponse.parse(await skills.run(input(c.skillRequest, req.body), abort.signal))
  })
  app.post('/api/knowledge', async (req, reply) => {
    const abort = new AbortController()
    reply.raw.once('close', () => abort.abort())
    return c.knowledgeResult.parse(
      await knowledge.run(input(c.knowledgeRequest, req.body), abort.signal),
    )
  })
  function changed(catalog: c.Catalog) {
    inspections.invalidate()
    sockets.publish({ type: 'projects.changed', revision: catalog.revision })
    return catalog
  }
  app.get('/api/projects', async () => db.catalog())
  app.get('/api/projects/:id', async (req) => db.project(input(c.params, req.params).id).record)
  app.post('/api/projects', async (req) => {
    const { fields, revision } = input(c.register, req.body)
    const { path, identity } = await directory(fields.path)
    return changed(db.register({ ...fields, path }, identity, revision))
  })
  app.post('/api/projects/active', async (req) => {
    const { projectId, revision } = input(c.selectProject, req.body)
    return changed(db.select(projectId, revision))
  })
  app.patch('/api/projects/:id', async (req) => {
    const key = input(c.params, req.params).id
    const data = input(c.updateProject, req.body)
    db.project(key)
    if (!('fields' in data)) return changed(db.update(key, data))
    const { path, identity } = await directory(data.fields.path)
    return changed(db.update(key, { ...data, fields: { ...data.fields, path } }, identity))
  })
  app.post('/api/projects/:id/remove', async (req) => {
    const { revision } = input(c.removal, req.body)
    return changed(db.remove(input(c.params, req.params).id, revision))
  })
  app.post('/api/projects/:id/inspect', async (req, reply) => {
    const abort = new AbortController()
    reply.raw.once('close', () => abort.abort())
    return inspections.read(
      input(c.params, req.params).id,
      input(c.panelRequest, req.body),
      abort.signal,
    )
  })
  app.get('/api/projects/:id/repository', async (req, reply) => {
    const key = input(c.params, req.params).id
    // A preview may arrive just after a removal or archive. This branch
    // performs no filesystem operation and returns no prior metadata.
    if (
      req.headers['x-jarvis-snapshot'] === '1' &&
      !db.catalog().projects.some((p) => p.id === key && !p.archived)
    )
      return { state: 'unavailable', refreshedAt: new Date().toISOString() }
    const abort = new AbortController()
    reply.raw.once('close', () => abort.abort())
    return inspections.read(key, undefined, abort.signal)
  })
  function scoped(params: unknown) {
    const key = input(c.params, params).id
    if (db.get(key).projectId !== db.active()) throw new c.Problem('NOT_FOUND')
    return key
  }
  app.get('/api/conversations', async () => db.list(db.active()))
  app.post('/api/conversations', async (req) => service.create(input(c.create, req.body)))
  app.get('/api/conversations/:id', async (req) => {
    // A subscription read can race a workspace change in another tab. Return
    // an empty snapshot, never the conversation in the previous scope.
    if (req.headers['x-jarvis-snapshot'] === '1') {
      const key = input(c.params, req.params).id
      return db.get(key).projectId === db.active() ? db.history(key) : null
    }
    return db.history(scoped(req.params))
  })
  app.post('/api/conversations/:id/messages', async (req) =>
    service.send(scoped(req.params), input(c.send, req.body)),
  )
  app.post('/api/conversations/:id/cancel', async (req) =>
    service.cancel(scoped(req.params), input(c.cancel, req.body)),
  )
  app.addHook('preClose', async () => {
    healthy = false
    await Promise.all([skills.close(), knowledge.close(), inspections.close()])
    await sockets.close()
  })
  app.addHook('onClose', async () => {
    try {
      await Promise.all([service.close(), registry.close()])
    } finally {
      db.close()
      log('shutdown')
    }
  })
  return {
    app,
    sockets,
    session,
    async start() {
      await app.listen({ host: '127.0.0.1', port })
      log('listening')
      void refresh()
    },
  }
}
