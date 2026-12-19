import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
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

/** Split text around every case-insensitive hit of query; hits get <mark>. */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  const parts: { str: string; hit: boolean }[] = []
  let pos = 0
  while (pos <= lower.length) {
    const idx = lower.indexOf(q, pos)
    if (idx === -1) {
      parts.push({ str: text.slice(pos), hit: false })
      break
    }
    if (idx > pos) parts.push({ str: text.slice(pos, idx), hit: false })
    parts.push({ str: text.slice(idx, idx + q.length), hit: true })
    pos = idx + q.length
  }
  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-sm bg-accent/40 px-0 text-inherit">
            {p.str}
          </mark>
        ) : (
          <span key={i}>{p.str}</span>
        ),
      )}
    </>
  )
}

function FeedItem({ m, query }: { m: FeedMessage; query: string }) {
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
        <Highlight text={shown} query={query} />
        {long && (
          <button className="ml-1 text-xs text-accent" onClick={() => setOpen(!open)}>
            {open ? '收起' : '展开'}
          </button>
        )}
      </div>
    </div>
  )
}

const msgKey = (m: FeedMessage, i: number) => `${m.account}-${m.chat_id}-${m.msg_id ?? i}-${m.ts}`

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
  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<FeedMessage[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchHours, setSearchHours] = useState(72)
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

  // debounced FTS search — 300ms after the last keystroke; empty query exits
  // search mode and returns to the live stream
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    setSearching(true)
    const timer = setTimeout(() => {
      rpc<{ messages: FeedMessage[] }>('messages_search', {
        query: q,
        hours: searchHours,
        limit: 200,
      })
        .then((r) => setSearchResults(r.messages))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false))
    }, 300)
    return () => clearTimeout(timer)
  }, [query, searchHours])

  const filtered = useMemo(() => {
    const src = searchResults ?? messages
    return src
      .filter((m) => (selected.size === 0 || selected.has(m.chat_title)))
      .filter((m) => !alertsOnly || m.alert)
      .slice(0, retention)
  }, [messages, searchResults, selected, alertsOnly, retention])

  // virtual scroll: only the visible window + overscan lands in the DOM —
  // 2000 rows of data stay under 50 rendered nodes regardless of scroll depth
  const virtualizer = useVirtualizer({
    count: paused ? 0 : filtered.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 72,
    overscan: 8,
    getItemKey: (i) => msgKey(filtered[i], i),
  })

  useEffect(() => {
    virtualizer.measure()
  }, [filtered.length, virtualizer])

  function toggleChat(t: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t)
      else next.add(t)
      return next
    })
  }

  const inSearch = query.trim().length > 0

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

      {/* search row */}
      <div className="flex items-center gap-2 border-b border-ink-700/50 py-2">
        <input
          className="input h-8 flex-1 text-sm"
          placeholder="全文搜索消息（中文按子串匹配，≥3 字走 FTS）…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {inSearch && (
          <>
            <select
              className="input h-8 w-24 text-xs"
              value={searchHours}
              onChange={(e) => setSearchHours(Number(e.target.value))}
            >
              <option value={24}>近 24h</option>
              <option value={72}>近 3 天</option>
              <option value={168}>近 7 天</option>
              <option value={720}>近 30 天</option>
            </select>
            <button className="btn-ghost px-2 text-xs" onClick={() => setQuery('')}>
              清除
            </button>
          </>
        )}
      </div>

      {/* stream — virtualized */}
      <div ref={listRef} className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
        {inSearch && (
          <div className="mb-2 text-xs text-zinc-500">
            {searching ? '搜索中…' : `命中 ${filtered.length} 条`}
          </div>
        )}
        {filtered.length > 0 && !paused ? (
          <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
            {virtualizer.getVirtualItems().map((vi) => {
              const m = filtered[vi.index]
              return (
                <div
                  key={vi.key}
                  data-index={vi.index}
                  ref={virtualizer.measureElement}
                  className="absolute left-0 top-0 w-full pb-2"
                  style={{ transform: `translateY(${vi.start}px)` }}
                >
                  <FeedItem m={m} query={inSearch ? query.trim() : ''} />
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-zinc-600">
            {inSearch ? (searching ? '搜索中…' : '无匹配消息') : '暂无消息 — 等巡扫或实时推送'}
          </div>
        )}
      </div>
    </div>
  )
}
