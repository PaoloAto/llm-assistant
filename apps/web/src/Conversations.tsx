import { memo, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  History as HistoryIcon,
  LockKeyhole,
  MessagesSquare,
  Square,
} from 'lucide-react'
import type { History } from '@jarvis/contracts'
import type { Snapshot } from './client.ts'
import type { Actions } from './App.tsx'
import { Core, Stamp, Start, State, Threads, type Activity } from './ui.tsx'

type Props = {
  data: Snapshot
  selected: string | null
  connected: boolean
  disabled: boolean
  actions: Actions
  error: string
}
export function Conversations({ data, selected, connected, disabled, actions, error }: Props) {
  const history = data.history?.conversation.id === selected ? data.history : null
  const drafts = useRef(new Map<string, string>())
  return (
    <div className={'chat ' + (selected ? 'selected' : 'choosing')}>
      <section className="threads" aria-label="Conversation history">
        {!selected && <h1>Conversations</h1>}
        <Start disabled={disabled} create={actions.create} />
        <h2 className="overline">Recent conversations</h2>
        <Threads rows={data.list} selected={selected} />
      </section>
      <section className="dialogue" aria-label="Conversation">
        <div className="between mobileActions">
          <a className="quiet" href="#/conversations">
            <HistoryIcon />
            History
          </a>
          <Start disabled={disabled} create={actions.create} compact />
        </div>
        {history ? (
          <Chat
            key={history.conversation.id}
            {...{ history, actions, disabled, error, connected, drafts }}
            enter={data.settings.enterToSend}
          />
        ) : (
          <div className="empty" role="status">
            {selected ? <Core state={error ? 'error' : 'connecting'} /> : <MessagesSquare />}
            <h2>
              {selected
                ? error
                  ? 'Conversation unavailable'
                  : 'Opening conversation…'
                : 'Choose a conversation'}
            </h2>
            {!selected && <p>Start a new conversation or open a saved one.</p>}
          </div>
        )}
      </section>
    </div>
  )
}

type Message = History['messages'][number]
const Entry = memo(function Entry({ message: m }: { message: Message }) {
  const [copied, feedback] = useState('')
  const assistant = m.role === 'assistant'
  async function copy() {
    try {
      await navigator.clipboard.writeText(m.content)
      feedback('Copied')
    } catch {
      feedback('Copy unavailable. Select the text instead.')
    }
  }
  return (
    <article className={m.role}>
      <div className="between">
        <h2>{assistant ? 'Mock · Simulated' : 'You'}</h2>
        <Stamp iso={m.createdAt} />
      </div>
      <p dir="auto">{m.content || (m.state === 'running' ? 'Waiting…' : 'No output')}</p>
      {assistant && (
        <>
          <div className="line tools">
            <State value={m.state} />
            {m.content && m.state !== 'running' && (
              <button type="button" className="quiet" onClick={copy}>
                <Copy />
                Copy
              </button>
            )}
            <small role="status">{copied}</small>
          </div>
          {m.state === 'failed' && (
            <small className="failure">Failed · Send another message to try again.</small>
          )}
          {m.state === 'interrupted' && (
            <small className="warn">The server stopped. Send another message to continue.</small>
          )}
        </>
      )}
    </article>
  )
})

const Transcript = memo(function Transcript({ messages }: { messages: Message[] }) {
  const log = useRef<HTMLElement>(null)
  const follow = useRef(true)
  const [behind, setBehind] = useState(false)
  useLayoutEffect(() => {
    const el = log.current
    if (!el) return
    const resize = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = log.current
    if (el && messages.length && follow.current) el.scrollTop = el.scrollHeight
  }, [messages])
  return (
    <div className="transcript">
      <section
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the scrollable transcript needs keyboard access and focus from Latest
        tabIndex={0}
        className="history"
        aria-label="Message history"
        ref={log}
        onKeyDown={(e) => {
          // A native smooth jump can be interrupted by the next streaming layout.
          if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
          if (e.key !== 'Home' && e.key !== 'End') return
          e.preventDefault()
          const el = e.currentTarget
          follow.current = e.key === 'End' || el.scrollHeight <= el.clientHeight
          el.scrollTop = follow.current ? el.scrollHeight : 0
          setBehind(!follow.current)
        }}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 42
          setBehind(!follow.current)
        }}
      >
        {messages.length === 0 && (
          <div className="empty">
            <MessagesSquare />
            <h2>Test the local stream</h2>
            <p>Send a message for a simulated reply. Type /fail to test recovery.</p>
          </div>
        )}
        {messages.map((m) => (
          <Entry message={m} key={m.id} />
        ))}
      </section>
      {behind && (
        <button
          type="button"
          className="latest"
          onClick={() => {
            if (log.current) {
              log.current.scrollTop = log.current.scrollHeight
              log.current.focus()
            }
          }}
        >
          <ArrowDown />
          Latest
        </button>
      )}
    </div>
  )
})

type ChatProps = Pick<Props, 'actions' | 'disabled' | 'connected' | 'error'> & {
  history: History
  enter: boolean
  drafts: { current: Map<string, string> }
}
function activity(
  connected: boolean,
  error: string,
  turn: History['turns'][number] | undefined,
  stopping?: string,
): Activity {
  if (!connected) return error ? 'disconnected' : 'connecting'
  if (error) return 'error'
  if (turn?.status === 'running') return stopping === turn.id ? 'cancelling' : 'streaming'
  if (turn?.status === 'failed' || turn?.status === 'interrupted') return 'error'
  return turn?.status ?? 'idle'
}
function Chat({ history, actions, disabled, error, connected, enter, drafts }: ChatProps) {
  const { id, title } = history.conversation
  const [text, setText] = useState(() => drafts.current.get(id) ?? '')
  const [stopping, setStopping] = useState<string>()
  const editor = useRef<HTMLTextAreaElement>(null)
  const turn = history.turns.at(-1)
  const active = turn?.status === 'running'
  const state = activity(connected, error, turn, stopping)
  useLayoutEffect(() => {
    if (
      !window.matchMedia('(pointer: coarse)').matches &&
      document.activeElement === document.getElementById('main')
    )
      editor.current?.focus({ preventScroll: true })
  }, [])
  function submit() {
    if (active || disabled || !text.trim()) return
    editor.current?.focus({ preventScroll: true })
    actions.send(text, () => {
      if (drafts.current.get(id) === text) drafts.current.delete(id)
      setText((previous) => (previous === text ? '' : previous))
    })
  }
  return (
    <>
      <header className="subject">
        <h1 title={title} dir="auto">
          {title}
        </h1>
        <div className="line">
          <Core state={state} />
          <b>Mock simulation</b>
          <span role="status">
            {state === 'error' && turn?.status === 'interrupted' ? 'interrupted' : state}
          </span>
        </div>
      </header>
      <Transcript messages={history.messages} />
      <div className="write">
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <textarea
            ref={editor}
            rows={2}
            name="message"
            autoComplete="off"
            maxLength={4000}
            placeholder="Message Mock…"
            aria-label="Message"
            aria-describedby="send-hint"
            value={text}
            readOnly={disabled && connected}
            onChange={(e) => {
              const next = e.target.value
              setText(next)
              if (next) drafts.current.set(id, next)
              else drafts.current.delete(id)
            }}
            onKeyDown={(e) => {
              if (enter && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!e.repeat) submit()
              }
            }}
          />
          <div className="between">
            <small id="send-hint">
              {enter ? 'Shift + Enter for a new line' : 'Enter for a new line'}
            </small>
            {active ? (
              <button
                type="button"
                key="cancel"
                disabled={disabled}
                onClick={() => {
                  setStopping(turn.id)
                  actions.cancel(turn.id)
                  editor.current?.focus()
                }}
              >
                <Square />
                Stop
              </button>
            ) : (
              <button type="submit" key="send" className="primary" disabled={disabled || !text.trim()}>
                Send
                <ArrowUp />
              </button>
            )}
          </div>
        </form>
        <small className="line foot">
          <LockKeyhole />
          Local simulation only · Native execution blocked
        </small>
      </div>
    </>
  )
}
