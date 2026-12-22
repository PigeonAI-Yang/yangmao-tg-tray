import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { convertFileSrc } from '@tauri-apps/api/core'
import { rpc } from '../rpc'
import type { AccountStat, FeedMessage } from '../types'
import SFTile, { type TileColor } from './ui/SFTile'
import {
  GlyphBubble,
  GlyphCheck,
  GlyphChevronDown,
  GlyphCloseSmall,
  GlyphCopy,
  GlyphPause,
  GlyphPlay,
  GlyphTrash,
} from './ui/glyphs'
import EmptyGuide from './ui/EmptyGuide'

const CHAT_TILES: TileColor[] = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'indigo', 'red']

function chatTileColor(title: string): TileColor {
  let h = 0
  for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 997
  return CHAT_TILES[h % CHAT_TILES.length]
}

function fmt(ts: string) {
  return (ts || '').replace('T', ' ').slice(5, 16)
}

/* ts arrives as "YYYY-MM-DD HH:mm:ss" (CST wall clock). WebKit cannot parse
   the space-separated form, so build a local Date field by field. */
function parseTs(ts: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(ts || '')
  if (!m) return null
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0))
}

function dayKeyOf(ts: string): string {
  const d = parseTs(ts)
  return d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : ''
}

function dayLabel(ts: string, now: Date): string {
  const d = parseTs(ts)
  if (!d) return '更早'
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (diff === 0) return '今天'
  if (diff === 1) return '昨天'
  const md = `${d.getMonth() + 1}月${d.getDate()}日`
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}年${md}`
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
  useEffect(() => {
    if (!zoom) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoom(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom])
  return (
    <>
      <img
        src={src}
        alt=""
        loading="lazy"
        onClick={() => setZoom(true)}
        className="mt-1.5 cursor-zoom-in rounded-md border object-cover"
        style={{ borderColor: 'rgba(255,255,255,0.08)', maxHeight: 200 }}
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

function FeedItem({ m, query, fresh }: { m: FeedMessage; query: string; fresh?: boolean }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const long = m.text.length > 90
  const shown = open || !long ? m.text : m.text.slice(0, 90) + '…'

  async function copyText() {
    try {
      await navigator.clipboard.writeText(m.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      /* clipboard unavailable — no feedback, same as report export */
    }
  }

  return (
    <div className={`feed-row group relative flex gap-2.5 px-4 py-2.5 ${fresh ? 'fresh' : ''}`}>
      {m.alert ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-[2.5px]"
          style={{ background: '#FF453A' }}
        />
      ) : null}
      <span className="mt-0.5 shrink-0">
        <SFTile color={chatTileColor(m.chat_title || '?')} size={18}>
          <GlyphBubble />
        </SFTile>
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={`min-w-0 truncate text-[13px] ${
              m.alert ? 'font-semibold text-mac-redtext' : 'font-medium text-label-primary'
            }`}
          >
            {m.chat_title || '未知群'}
          </span>
          <span className={`shrink-0 text-[12px] ${m.alert ? 'text-mac-redtext/80' : 'text-label-secondary'}`}>
            {m.sender || '匿名'}
          </span>
          {m.alert ? (
            <span className="shrink-0 text-[10px] font-medium tracking-wide text-mac-redtext">告警</span>
          ) : null}
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-label-tertiary">
            {fmt(m.ts)}
          </span>
        </div>

        <div className="mt-0.5 whitespace-pre-wrap text-[13px] leading-[1.55] text-label-primary/75">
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
          <div className="mt-0.5 text-[10px] text-label-tertiary">
            {m.media_type === 'photo' ? '[图片下载失败]' : `[${m.media_type}]`}
          </div>
        ) : null}
      </div>

      <button
        onClick={copyText}
        title={copied ? '已复制' : '复制正文'}
        aria-label="复制正文"
        className="focus-mac invisible absolute right-3 top-1/2 z-10 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-label-tertiary opacity-0 transition-all duration-150 group-hover:visible group-hover:opacity-100 hover:bg-white/10 hover:text-label-primary focus-visible:visible focus-visible:opacity-100"
        style={{ background: 'rgba(38,38,46,0.85)', boxShadow: '0 0 0 0.5px rgba(255,255,255,0.08)' }}
      >
        <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          {copied ? <GlyphCheck /> : <GlyphCopy />}
        </svg>
      </button>
    </div>
  )
}

const msgKey = (m: FeedMessage, i: number) => `${m.account}-${m.chat_id}-${m.msg_id ?? i}-${m.ts}`

/** Chat multi-select dropdown — replaces the old capsule row. */
function ChatFilter({
  chats,
  counts,
  selected,
  onToggle,
}: {
  chats: string[]
  counts: Map<string, number>
  selected: Set<string>
  onToggle: (t: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label =
    selected.size === 0 ? '全部群组' : selected.size === 1 ? [...selected][0] : `${selected.size} 个群组`

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        className="focus-mac flex h-7 max-w-[180px] items-center gap-1 rounded-md px-2 text-[12px] text-label-secondary transition-colors duration-150 hover:bg-white/[0.07] hover:text-label-primary"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="按群筛选"
      >
        <span className="truncate">{label}</span>
        <svg
          width="9" height="9" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"
          className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        >
          <GlyphChevronDown />
        </svg>
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="vibrancy absolute left-0 top-full z-30 mt-1 max-h-64 w-56 overflow-y-auto rounded-lg border py-1"
          style={{
            background: 'rgba(38,38,46,0.92)',
            borderColor: 'rgba(255,255,255,0.1)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.06)',
            animation: 'mac-pop 160ms cubic-bezier(0.34,1.4,0.44,1) backwards',
          }}
        >
          {chats.length === 0 && (
            <div className="px-3 py-2 text-[12px] text-label-tertiary">暂无群组</div>
          )}
          {chats.map((t) => {
            const on = selected.has(t)
            return (
              <button
                key={t}
                role="option"
                aria-selected={on}
                onClick={() => onToggle(t)}
                className="focus-mac flex w-full items-center gap-2 px-3 py-[5px] text-left text-[12.5px] text-label-primary transition-colors duration-100 hover:bg-white/[0.07]"
              >
                <span
                  className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[4px] transition-colors duration-100 ${
                    on ? 'bg-mac-blue' : 'shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)]'
                  }`}
                >
                  {on && (
                    <svg width="8" height="8" viewBox="0 0 20 20" fill="#fff" aria-hidden="true">
                      <GlyphCheck />
                    </svg>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{t}</span>
                <span className="shrink-0 text-[10.5px] tabular-nums text-label-tertiary">
                  {counts.get(t) ?? 0}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function FeedTab({
  messages,
  onClear,
  retention,
  stats,
}: {
  messages: FeedMessage[]
  onClear: () => void
  retention: number
  stats: AccountStat[]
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
  const searchRef = useRef<HTMLInputElement>(null)
  // keys of messages already on screen; keys appended after mount get the
  // fresh fade+rise once, everything else renders instantly
  const seenRef = useRef<Set<string> | null>(null)
  const freshKeysRef = useRef<Set<string>>(new Set())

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

  // mark keys that arrive after the first render as fresh; the set is
  // populated in render so the animation applies on the same paint
  const freshKeys = useMemo(() => {
    if (!searchResults) {
      const seen = seenRef.current
      const fresh = freshKeysRef.current
      if (!seen) {
        const s = new Set<string>()
        for (let i = 0; i < messages.length; i++) s.add(msgKey(messages[i], i))
        seenRef.current = s
        fresh.clear()
      } else {
        for (let i = 0; i < messages.length; i++) {
          const k = msgKey(messages[i], i)
          if (!seen.has(k)) {
            fresh.add(k)
            seen.add(k)
          }
        }
      }
    }
    return freshKeysRef.current
  }, [messages, searchResults])

  // per-chat message counts over the loaded stream — drives the filter menu
  const chatCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of messages) {
      if (!m.chat_title) continue
      map.set(m.chat_title, (map.get(m.chat_title) ?? 0) + 1)
    }
    return map
  }, [messages])

  // day grouping for the sticky section header — filtered is ts-desc, so the
  // first row of each key is that day's newest message
  const dayInfo = useMemo(() => {
    const now = new Date()
    const labels = new Map<string, string>()
    const counts = new Map<string, number>()
    for (const m of filtered) {
      const k = dayKeyOf(m.ts)
      if (!labels.has(k)) labels.set(k, dayLabel(m.ts, now))
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return { labels, counts }
  }, [filtered])

  // "today" stats line — same local-day rule as the group headers
  const todayStats = useMemo(() => {
    const now = new Date()
    const tk = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
    let n = 0
    let alerts = 0
    const chatsToday = new Set<string>()
    for (const m of messages) {
      if (dayKeyOf(m.ts) !== tk) continue
      n += 1
      if (m.alert) alerts += 1
      if (m.chat_title) chatsToday.add(m.chat_title)
    }
    return { n, alerts, chats: chatsToday.size }
  }, [messages])

  const onlineCount = useMemo(() => stats.filter((s) => s.light === 'green').length, [stats])

  // expose focus() so the Cmd+F shortcut in App can reach the search field
  useEffect(() => {
    const el = searchRef.current
    if (!el) return
    ;(window as unknown as { __focusFeedSearch?: () => void }).__focusFeedSearch = () => el.focus()
    return () => {
      delete (window as unknown as { __focusFeedSearch?: () => void }).__focusFeedSearch
    }
  }, [])

  // virtual scroll: only the visible window + overscan lands in the DOM —
  // 2000 rows of data stay under 50 rendered nodes regardless of scroll depth
  const virtualizer = useVirtualizer({
    count: paused ? 0 : filtered.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 76,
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
  const virtualItems = virtualizer.getVirtualItems()
  const firstVi = virtualItems[0]
  // pinned day header: hangs centered over the topmost visible row, clamped to
  // the panel so it never floats mid-list or slides off the bottom
  const HEADER_H = 30
  const firstKey = firstVi ? dayKeyOf(filtered[firstVi.index].ts) : ''
  const headerLabel = firstVi ? dayInfo.labels.get(firstKey) ?? '' : ''
  const headerCount = firstVi ? dayInfo.counts.get(firstKey) ?? 0 : 0
  const headerTop = firstVi
    ? Math.max(0, Math.min(firstVi.start - HEADER_H / 2, virtualizer.getTotalSize() - HEADER_H))
    : 0

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* toolbar — one macOS toolbar row: stats · chat filter · search · toggles */}
      <div className="flex items-center gap-1.5 border-b pb-2.5 hairline">
        <span className="hidden shrink-0 text-[11.5px] tabular-nums text-label-tertiary min-[620px]:inline">
          今日 {todayStats.n} 条
          {todayStats.alerts > 0 ? ` · ${todayStats.alerts} 告警` : ''} · {onlineCount} 账号在线
        </span>
        <ChatFilter chats={chats} counts={chatCounts} selected={selected} onToggle={toggleChat} />

        <div className="relative min-w-0 flex-1">
          <svg
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-label-tertiary"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4.5 4.5" />
          </svg>
          <input
            id="feed-search"
            ref={searchRef}
            className="input focus-mac h-7 w-full rounded-full pl-8 pr-7 text-[12.5px]"
            placeholder="搜索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {inSearch && (
            <button
              className="focus-mac absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full text-label-tertiary transition-colors hover:bg-white/10 hover:text-label-primary"
              onClick={() => setQuery('')}
              title="清除搜索"
              aria-label="清除搜索"
            >
              <svg width="8" height="8" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <GlyphCloseSmall />
              </svg>
            </button>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-[12px] text-label-secondary hover:text-label-primary">
            <input
              type="checkbox"
              checked={alertsOnly}
              onChange={(e) => setAlertsOnly(e.target.checked)}
              className="mac-check"
            />
            只看告警
          </label>
          {inSearch && (
            <select
              className="input h-7 w-[86px] rounded-md px-2 text-[11.5px]"
              value={searchHours}
              onChange={(e) => setSearchHours(Number(e.target.value))}
              title="搜索时间范围"
            >
              <option value={24}>24 小时</option>
              <option value={72}>3 天</option>
              <option value={168}>7 天</option>
              <option value={720}>30 天</option>
            </select>
          )}
          <button
            className="focus-mac grid h-7 w-7 place-items-center rounded-md text-label-secondary transition-colors duration-150 hover:bg-white/[0.08] hover:text-label-primary"
            onClick={() => setPaused(!paused)}
            title={paused ? '继续' : '暂停'}
            aria-label={paused ? '继续' : '暂停'}
          >
            <svg width="10" height="10" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              {paused ? <GlyphPlay /> : <GlyphPause />}
            </svg>
          </button>
          <button
            className="focus-mac grid h-7 w-7 place-items-center rounded-md text-label-secondary transition-colors duration-150 hover:bg-white/[0.08] hover:text-mac-redtext"
            onClick={onClear}
            title="清空消息流"
            aria-label="清空消息流"
          >
            <svg width="11" height="11" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <GlyphTrash />
            </svg>
          </button>
        </div>
      </div>

      {/* stream — one continuous list surface, virtualized */}
      <div ref={listRef} className="feed-scroll min-h-0 flex-1 overflow-y-auto pb-1 pt-2">
        {inSearch && (
          <div className="mb-2 px-4 text-[11.5px] text-label-tertiary">
            {searching ? '搜索中…' : `命中 ${filtered.length} 条`}
          </div>
        )}
        {filtered.length > 0 && !paused ? (
          <div
            className="feed-panel relative"
            style={{
              height: `${virtualizer.getTotalSize()}px`,
            }}
          >
            {/* pinned day header — sits over the topmost visible row */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 z-10 flex h-[30px] items-center gap-2 px-4"
              style={{
                top: headerTop,
                background: 'rgba(29,29,34,0.82)',
                backdropFilter: 'blur(20px) saturate(1.8)',
                WebkitBackdropFilter: 'blur(20px) saturate(1.8)',
              }}
            >
              <span className="text-[11.5px] font-semibold text-label-secondary">{headerLabel}</span>
              <span className="text-[10.5px] tabular-nums text-label-tertiary">{headerCount} 条</span>
            </div>
            {virtualItems.map((vi) => {
              const m = filtered[vi.index]
              return (
                <div
                  key={vi.key}
                  data-index={vi.index}
                  ref={virtualizer.measureElement}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${vi.start}px)` }}
                >
                  <FeedItem m={m} query={inSearch ? query.trim() : ''} fresh={freshKeys.has(msgKey(m, vi.index))} />
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            {inSearch ? (
              <EmptyGuide
                title={searching ? '搜索中…' : '无匹配消息'}
                hint="换个关键词或放宽时间窗"
              />
            ) : selected.size === 0 && !alertsOnly ? (
              <EmptyGuide
                title={paused ? '已暂停' : '暂无消息'}
                steps={['添加账号并扫码登录', '在账号详情勾选要盯的群', '设置巡扫间隔，等下一轮入库']}
              />
            ) : (
              <EmptyGuide title="没有符合条件的消息" hint="调整群筛选或关闭「只看告警」" />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
