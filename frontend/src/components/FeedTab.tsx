import { useEffect, useMemo, useRef, useState } from 'react'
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

function FeedItem({ m }: { m: FeedMessage }) {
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
        {shown}
        {long && (
          <button
            className="focus-mac ml-1 rounded text-[12px] text-mac-bluebright transition-colors hover:underline"
            onClick={() => setOpen(!open)}
          >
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

      {/* stream */}
      <div ref={listRef} className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {!paused &&
          filtered.map((m, i) => (
            <FeedItem key={`${m.account}-${m.chat_id}-${m.msg_id ?? i}-${m.ts}`} m={m} />
          ))}
        {filtered.length === 0 && (
          <div className="flex h-full items-center justify-center">
            <div className="rise-in text-center">
              <svg width="48" height="48" viewBox="0 0 20 20" className="mx-auto text-[#55555f]" fill="currentColor" aria-hidden="true">
                <path d="M10 2.5c-4.7 0-8.5 3.2-8.5 7.1 0 2.3 1.3 4.3 3.3 5.6-.1 1.2-.7 2.4-1.7 3.3 1.9-.2 3.5-.9 4.6-1.9.7.1 1.5.2 2.3.2 4.7 0 8.5-3.2 8.5-7.2s-3.8-7.1-8.5-7.1z" />
              </svg>
              <div className="mt-3 text-[15px] font-semibold text-label-primary">暂无消息</div>
              <div className="mt-1 text-[13px] text-label-secondary">等巡扫或实时推送</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
