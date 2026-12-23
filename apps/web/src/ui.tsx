import { memo } from 'react'
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  LoaderCircle,
  MessageSquareText,
  Plus,
} from 'lucide-react'
import type { Summary } from '@jarvis/contracts'

export const href = (id: string) => '#/conversations/' + id
const format = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
export function Stamp({ iso }: { iso: string }) {
  return <time dateTime={iso}>{format.format(new Date(iso))}</time>
}

export function Start({
  disabled,
  create,
  compact = false,
}: {
  disabled: boolean
  create: () => void
  compact?: boolean
}) {
  return (
    <button
      className={compact ? 'quiet' : 'primary'}
      type="button"
      disabled={disabled}
      onClick={create}
      aria-label="New conversation"
    >
      <Plus />
      {compact ? 'New' : 'New conversation'}
    </button>
  )
}

const symbols = {
  empty: MessageSquareText,
  completed: CircleCheck,
  cancelled: CircleMinus,
  failed: CircleAlert,
  interrupted: CircleAlert,
  running: LoaderCircle,
}
export function State({ value }: { value: Summary['status'] }) {
  const Icon = symbols[value]
  return (
    <span className={'state ' + (value === 'empty' ? 'fresh' : value)}>
      <Icon />
      <span>{value}</span>
    </span>
  )
}

export const Threads = memo(function Threads({
  rows,
  selected,
  recent = false,
}: {
  rows: Summary[]
  selected: string | null
  recent?: boolean
}) {
  if (!rows.length)
    return (
      <div className="empty">
        <MessageSquareText />
        <h3>No conversations yet</h3>
        <p>Start a conversation to save it here.</p>
      </div>
    )
  return (
    <div className="threadList">
      {rows.map((row) => (
        <a
          key={row.id}
          href={href(row.id)}
          className="entry"
          aria-current={row.id === selected ? 'true' : undefined}
        >
          {recent && (
            <span className="icon">
              <MessageSquareText />
            </span>
          )}
          <span className="info">
            <b title={row.title} dir="auto">
              {row.title}
            </b>
            <small>
              <Stamp iso={row.updatedAt} />
              {!recent && ' · ' + row.status}
            </small>
          </span>
          {recent && (
            <>
              <State value={row.status} />
              <ChevronRight />
            </>
          )}
        </a>
      ))}
    </div>
  )
})

export type Activity =
  | 'starting'
  | 'connecting'
  | 'disconnected'
  | 'ready'
  | 'idle'
  | 'streaming'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'error'
const rings = Array.from({ length: 64 }, (_, i) => {
  const angle = (i * 360) / 64
  return (
    <ellipse
      key={angle}
      rx="60"
      ry="28"
      transform={`rotate(${angle}) translate(5 0) rotate(${Math.sin((i * Math.PI) / 16) * 17})`}
      opacity={0.25 + 0.12 * Math.cos(i / 4)}
    />
  )
})
const ticks = Array.from({ length: 80 }, (_, i) => {
  const angle = i * 4.5
  return (
    <path
      key={angle}
      transform={`rotate(${angle})`}
      d={i % 10 === 0 ? 'M0 74v6' : 'M0 74v2'}
      opacity=".64"
    />
  )
})

export const Core = memo(function Core({ state }: { state: Activity }) {
  return (
    <svg className="orbit" data-state={state} viewBox="-98 -86 196 172" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth=".85">
        <g className="rings">{rings}</g>
        {ticks}
      </g>
      <circle r="19" stroke="currentColor" opacity=".55" />
      <path stroke="currentColor" strokeWidth="2.8" d="M-8 -6H6V5L0 9 -6 5V1" />
    </svg>
  )
})
