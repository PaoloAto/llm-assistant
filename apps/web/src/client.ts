import { useEffect, useRef, useState } from 'react'
import * as c from '@jarvis/contracts'

export async function request<T>(schema: c.Schema<T>, path: string, body?: unknown, snapshot = false) {
  const response = await fetch('/api/' + path, {
    headers: {
      'x-jarvis': '1',
      ...(snapshot ? { 'x-jarvis-snapshot': '1' } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    method: body
      ? path === 'settings' || /^projects\/[a-f0-9-]{36}$/.test(path)
        ? 'PATCH'
        : 'POST'
      : 'GET',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(
      path === 'skills' || path === 'tasks' ? 30000 : path === 'knowledge' ? 22000 : 8000,
    ),
  })
  const data = await response.json()
  if (!response.ok) throw new c.Problem(c.fault.parse(data).error)
  return schema.parse(data)
}

export function explain(error: unknown) {
  if (error instanceof c.Problem) {
    switch (error.message) {
      case 'ACCESS_DENIED':
        return 'Session expired. Reload this page to reconnect.'
      case 'BUSY':
        return 'Already in progress. Check the latest state and try again shortly.'
      case 'DUPLICATE':
        return 'Already received. Check your conversation before sending again.'
      case 'NOT_FOUND':
        return 'Conversation unavailable. Open a conversation from the list.'
      case 'INVALID_INPUT':
        return 'Check your input and try again.'
      case 'STALE_PROJECT':
        return 'Projects changed. Check the current workspace and try again.'
      case 'INVALID_PATH':
        return 'Use the full local directory path without shortcuts, links or junctions.'
      case 'PATH_UNAVAILABLE':
        return 'Folder unavailable. Check its location and read permissions.'
    }
  }
  return 'Unable to confirm the result. Reload and check the saved history before retrying.'
}
export interface Snapshot {
  catalog?: c.Catalog
  status: { app: 'running'; storage: 'connected'; schema: number }
  providers: c.Providers
  list: c.Summary[]
  settings: c.Settings
  history: c.History | null
}

// Apply only contiguous chunks for the latest running assistant message.
// Missing offsets or unknown associations require an authoritative snapshot.
export function appendDelta(h: c.History, frame: Extract<c.Change, { type: 'message.delta' }>) {
  const last = h.messages.at(-1)
  if (
    !last ||
    last.id !== frame.messageId ||
    last.conversationId !== frame.conversationId ||
    last.turnId !== frame.turnId ||
    last.state !== 'running' ||
    last.role !== 'assistant'
  )
    return null
  if (frame.offset < last.content.length && last.content.startsWith(frame.text, frame.offset)) return h
  if (frame.offset !== last.content.length) return null
  return {
    ...h,
    messages: [...h.messages.slice(0, -1), { ...last, content: last.content + frame.text }],
  }
}

// Subscribe first, then read committed state. Coalesce invalidations while a read is in flight.
// Never replay a command. Duplicate frames can only cause an extra read.
export function useWorkspace(key: string | null) {
  const [data, setData] = useState<Snapshot>()
  const revision = useRef(-1)
  function projectsSaved(catalog: c.Catalog) {
    if (catalog.revision < revision.current) return
    revision.current = catalog.revision
    setData(
      (old) =>
        old &&
        (old.catalog?.activeProjectId === catalog.activeProjectId
          ? { ...old, catalog }
          : { ...old, catalog, list: [], history: null }),
    )
  }
  // A new route renders before the previous subscription effect is cleaned up.
  // null is a valid workspace subscription. undefined means disconnected.
  const [subscribed, setSubscribed] = useState<string | null>()
  const lastSave = useRef<c.Settings | null>(null)
  function settingsSaved(settings: c.Settings) {
    lastSave.current = settings
    setData((old) => (old ? { ...old, settings } : old))
  }
  const [problem, setProblem] = useState('')
  useEffect(() => {
    let disposed = false
    let socket: WebSocket | undefined
    let retry: number | undefined
    let generation = 0
    function connect() {
      const attempt = ++generation
      let reading = false
      let full = false
      let dirty = false
      let ready = false
      let snapshot: c.History | null = null
      const current = () => !disposed && attempt === generation
      async function sync(all: boolean) {
        dirty = true
        full ||= all
        if (reading) return
        reading = true
        try {
          while (dirty && current()) {
            const everything = full
            const saveAtStart = lastSave.current
            dirty = false
            full = false
            const [history, base] = await Promise.all([
              key
                ? request(c.history.nullable(), 'conversations/' + key, undefined, true).catch(
                    (error) => {
                      if (error instanceof c.Problem && error.message === 'NOT_FOUND') return null
                      throw error
                    },
                  )
                : null,
              everything
                ? Promise.all([
                    request(c.status, 'system/status'),
                    request(c.providers, 'providers'),
                    request(c.list, 'conversations'),
                    request(c.settings, 'settings'),
                    request(c.catalog, 'projects'),
                  ])
                : null,
            ])
            if (!current()) return
            if (base) {
              const [status, providers, list, fetched, catalog] = base
              if (
                catalog.revision < revision.current ||
                list.some((row) => row.projectId !== catalog.activeProjectId)
              ) {
                full = dirty = true
                continue
              }
              revision.current = catalog.revision
              snapshot = history?.conversation.projectId === catalog.activeProjectId ? history : null
              if (key && !snapshot && location.hash === '#/conversations/' + key)
                location.replace('#/conversations')
              // A successful PATCH can overtake this snapshot's settings GET.
              const settings = lastSave.current === saveAtStart ? fetched : (lastSave.current ?? fetched)
              setData({ status, providers, list, settings, history: snapshot, catalog })
            } else {
              snapshot = history
              setData((old) =>
                old && history?.conversation.projectId === old.catalog?.activeProjectId
                  ? { ...old, history }
                  : old,
              )
            }
            setProblem('')
            setSubscribed(ready ? key : undefined)
          }
        } catch (error) {
          if (current()) {
            snapshot = null
            setSubscribed(undefined)
            setProblem(explain(error))
          }
        } finally {
          reading = false
        }
      }
      const ws = new WebSocket('ws://' + location.host + '/events')
      socket = ws
      ws.onopen = () =>
        ws.send(JSON.stringify(c.subscribe.parse({ type: 'subscribe', conversationId: key })))
      ws.onmessage = ({ data }) => {
        if (!current()) return
        try {
          const change = c.event.parse(JSON.parse(data))
          if (change.type === 'tasks.changed') {
            window.dispatchEvent(new Event('workchange'))
            return
          }
          if (change.type === 'projects.changed') {
            revision.current = Math.max(revision.current, change.revision)
            snapshot = null
          }
          if (change.type === 'subscribed') {
            if (change.conversationId !== key) throw Error()
            ready = true
          }
          if ('turnId' in change && change.conversationId !== key) return
          if (change.type === 'message.delta' && !reading && snapshot) {
            const history = appendDelta(snapshot, change)
            if (history) {
              snapshot = history
              setData((old) =>
                old && history.conversation.projectId === old.catalog?.activeProjectId
                  ? { ...old, history }
                  : old,
              )
              return
            }
          }
          void sync(change.type !== 'message.delta')
        } catch {
          ws.close(4000)
        }
      }
      ws.onclose = () => {
        if (!current()) return
        generation++
        setSubscribed(undefined)
        setProblem('Connection lost. Reconnecting… Reload if the server restarted.')
        retry = window.setTimeout(connect, 2500)
      }
    }
    setSubscribed(undefined)
    setProblem('')
    connect()
    return () => {
      disposed = true
      clearTimeout(retry)
      socket?.close()
    }
  }, [key])
  return { data, connected: subscribed === key, problem, settingsSaved, projectsSaved }
}
