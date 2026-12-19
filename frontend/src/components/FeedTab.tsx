import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { convertFileSrc } from '@tauri-apps/api/core'
import { rpc } from '../rpc'
import type { FeedMessage } from '../types'
import SFTile, { type TileColor } from './ui/SFTile'
import { GlyphBubble, GlyphExclaim, GlyphPause, GlyphPlay, GlyphTrash } from './ui/glyphs'

const CHAT_TILES: TileColor[] = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'indigo', 'red']

function chatTileColor(title: string): TileColor {
  let h = 0
  for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 997
  return CHAT_TILES[h % CHAT_TILES.length]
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
          <mark key={i} className="rounded-sm bg-mac-yellow/60 px-0 text-inherit">
            {p.str}
          </mark>
        ) : (
          <span key={i}>{p.str}</span>
        ),
      )}
    </>
  )
}

function MediaThumb({ path }: { path: string }) {
  const [zoom, setZoom] = useState(false)
  const src = convertFileSrc(path)
  return (
    <>
      <img
        src={src}
        alt=""
        loading="lazy"
        onClick={() => setZoom(true)}
        className="mt-1.5 cursor-zoom-in rounded border border-ink-700/50 object-cover"
        style={{ maxHeight: 200 }}
        onError={(e) => {
          // file deleted or unreadable — a broken-image icon is noise, hide it
          ;(e.target as HTMLImageElement).style.display = 'none'
        }}
      />
      {zoom && (
        <div
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80"
          onClick={() => setZoom(false)}
        >
          <img src={src} alt="" className="max-h-[92vh] max-w-[92vw] rounded object-contain" />
        </div>
      )}
    </>
  )
}

function FeedItem({ m, query }: { m: FeedMessage; query: string }) {
  const [open, setOpen] = useState(false)
  const long = m.text.length > 90
  const shown = open || !long ? m.text : m.text.slice(0, 90) + '…'
  return (
    <div className="card card-hoverable rise-in relative overflow-hidden px-3 py-2.5">
      {m.alert ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ background: '#FF453A' }}
        />
      ) : null}
      <div className="flex items-center gap-2 text-[12px]">
        <span className="flex min-w-0 items-center gap-1.5">
          <SFTile color={chatTileColor(m.chat_title || '?')} size={18}>
            <GlyphBubble />
          </SFTile>
          <span className="truncate font-medium text-label-primary">{m.chat_title || '未知群'}</span>
        </span>
        <span className="shrink-0 text-label-secondary">{m.sender || '匿名'}</span>
        {m.alert ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-mac-red/15 px-1.5 py-px text-[10px] font-semibold text-mac-redtext">
            <svg width="8" height="8" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <GlyphExclaim />
            </svg>
            告警
          </span>
        ) : null}
        <span className="ml-auto shrink-0 font-mono text-[11px] text-label-tertiary">{fmt(m.ts)}</span>
      </div>
      <div className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed text-label-primary/85">
        <Highlight text={shown} query={query} />
        {long && (
          <button
            className="focus-mac ml-1 rounded text-[12px] text-mac-bluebright transition-colors hover:underline"
            onClick={() => setOpen(!open)}
          >
            {open ? '收起' : '展开'}
          </button>
        )}
      </div>
      {m.media_path ? <MediaThumb path={m.media_path} /> : null}
      {!m.media_path && m.media_type ? (
        <div className="mt-0.5 text-[10px] text-zinc-600">
          {m.media_type === 'photo' ? '[图片下载失败]' : `[${m.media_type}]`}
        </div>
      ) : null}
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
      {/* filter row — capsule toggles */}
      <div className="flex flex-wrap items-center gap-1.5 border-b pb-3 hairline">
        {chats.slice(0, 12).map((t) => {
          const on = selected.has(t)
          return (
            <button
              key={t}
              onClick={() => toggleChat(t)}
              className={`focus-mac flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] transition-all duration-150 ease-mac-out ${
                on ? 'font-medium text-white' : 'text-label-secondary hover:bg-white/[0.07] hover:text-label-primary'
              }`}
              style={
                on
                  ? { background: '#0065D0', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2)' }
                  : { background: 'rgba(120,120,128,0.14)' }
              }
            >
              {t}
            </button>
          )
        })}
        {chats.length > 12 && <span className="text-[11px] text-label-tertiary">+{chats.length - 12}</span>}
        <div className="ml-auto flex items-center gap-2">
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-[12px] text-label-secondary hover:text-label-primary">
            <input
              type="checkbox"
              checked={alertsOnly}
              onChange={(e) => setAlertsOnly(e.target.checked)}
              className="mac-check"
            />
            只看告警
          </label>
          <button
            className={`btn focus-mac px-2.5 py-1 text-[12px] ${paused ? 'opacity-70' : ''}`}
            onClick={() => setPaused(!paused)}
          >
            <svg width="9" height="9" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              {paused ? <GlyphPlay /> : <GlyphPause />}
            </svg>
            {paused ? '继续' : '暂停'}
          </button>
          <button className="btn-ghost focus-mac text-[12px]" onClick={onClear} title="清空消息流">
            <svg width="10" height="10" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <GlyphTrash />
            </svg>
            清空
          </button>
        </div>
      </div>

      {/* search row */}
      <div className="flex items-center gap-2 border-b py-2 hairline">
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
          <div className="mb-2 text-[12px] text-label-tertiary">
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
          <div className="flex h-full items-center justify-center">
            <div className="rise-in text-center">
              <svg width="48" height="48" viewBox="0 0 20 20" className="mx-auto text-[#55555f]" fill="currentColor" aria-hidden="true">
                <path d="M10 2.5c-4.7 0-8.5 3.2-8.5 7.1 0 2.3 1.3 4.3 3.3 5.6-.1 1.2-.7 2.4-1.7 3.3 1.9-.2 3.5-.9 4.6-1.9.7.1 1.5.2 2.3.2 4.7 0 8.5-3.2 8.5-7.2s-3.8-7.1-8.5-7.1z" />
              </svg>
              <div className="mt-3 text-[15px] font-semibold text-label-primary">
                {inSearch ? (searching ? '搜索中…' : '无匹配消息') : '暂无消息'}
              </div>
              <div className="mt-1 text-[13px] text-label-secondary">
                {inSearch ? '换个关键词或放宽时间窗' : '等巡扫或实时推送'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
