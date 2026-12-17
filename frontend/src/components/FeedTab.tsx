import { useEffect, useMemo, useRef, useState } from 'react'
import { rpc } from '../rpc'
import type { FeedMessage } from '../types'

const CHAT_COLORS = ['#5b8dd9', '#4ec98e', '#e8b450', '#e86a6a', '#b48ce8', '#5fd4d4', '#e88fb4', '#a8c256']

function chatColor(title: string) {
  let h = 0
  for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 997
  return CHAT_COLORS[h % CHAT_COLORS.length]
}

function fmt(ts: string) {
  return (ts || '').replace('T', ' ').slice(5, 16)
}

function FeedItem({ m }: { m: FeedMessage }) {
  const [open, setOpen] = useState(false)
  const long = m.text.length > 90
  const shown = open || !long ? m.text : m.text.slice(0, 90) + '…'
  return (
    <div
      className={`rounded-lg border border-ink-700/50 bg-ink-850 px-3 py-2 ${
        m.alert ? 'border-l-4 border-l-bad' : ''
      }`}
    >
      <div className="flex items-center gap-2 text-xs">
        <span
          className="rounded px-1.5 py-0.5 font-medium text-ink-950"
          style={{ background: chatColor(m.chat_title || '?') }}
        >
          {m.chat_title || '未知群'}
        </span>
        <span className="text-zinc-300">{m.sender || '匿名'}</span>
        <span className="ml-auto font-mono text-zinc-600">{fmt(m.ts)}</span>
        {m.alert ? <span className="rounded bg-bad/20 px-1.5 py-0.5 text-[10px] font-semibold text-bad">告警</span> : null}
      </div>
      <div className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
        {shown}
        {long && (
          <button className="ml-1 text-xs text-accent" onClick={() => setOpen(!open)}>
            {open ? '收起' : '展开'}
          </button>
        )}
      </div>
    </div>
  )
}

export default function FeedTab({
  messages,
  onClear,
  retention,
}: {
  messages: FeedMessage[]
  onClear: () => void
  retention: number
}) {
  const [chats, setChats] = useState<string[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [alertsOnly, setAlertsOnly] = useState(false)
  const [paused, setPaused] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  // discover chat names from loaded history + stream
  useEffect(() => {
    const names = new Set<string>()
    for (const m of messages) if (m.chat_title) names.add(m.chat_title)
    rpc<{ chat_titles: string[] }>('messages_recent', { hours: 24, limit: 50 })
      .then((r) => {
        const all = new Set([...names, ...r.chat_titles])
        setChats([...all].sort())
      })
      .catch(() => setChats([...names].sort()))
  }, [messages.length])

  const filtered = useMemo(() => {
    return messages
      .filter((m) => (selected.size === 0 || selected.has(m.chat_title)))
      .filter((m) => !alertsOnly || m.alert)
      .slice(0, retention)
  }, [messages, selected, alertsOnly, retention])

  function toggleChat(t: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t)
      else next.add(t)
      return next
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* filter row */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-ink-700/50 pb-3">
        {chats.slice(0, 12).map((t) => (
          <button
            key={t}
            onClick={() => toggleChat(t)}
            className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
              selected.has(t)
                ? 'border-accent bg-accent/20 text-accent-bright'
                : 'border-ink-600 text-zinc-400 hover:border-ink-600 hover:text-zinc-200'
            }`}
          >
            {t}
          </button>
        ))}
        {chats.length > 12 && <span className="text-xs text-zinc-600">+{chats.length - 12}</span>}
        <div className="ml-auto flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={alertsOnly}
              onChange={(e) => setAlertsOnly(e.target.checked)}
              className="accent-bad"
            />
            只看告警
          </label>
          <button className={`btn text-xs ${paused ? 'opacity-60' : ''}`} onClick={() => setPaused(!paused)}>
            {paused ? '▶ 继续' : '⏸ 暂停'}
          </button>
          <button className="btn-ghost text-xs" onClick={onClear}>清空</button>
        </div>
      </div>

      {/* stream */}
      <div ref={listRef} className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {!paused &&
          filtered.map((m, i) => <FeedItem key={`${m.account}-${m.chat_id}-${m.msg_id ?? i}-${m.ts}`} m={m} />)}
        {filtered.length === 0 && (
          <div className="flex h-full items-center justify-center text-sm text-zinc-600">
            暂无消息 — 等巡扫或实时推送
          </div>
        )}
      </div>
    </div>
  )
}
