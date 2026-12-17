import type { Account } from '../types'

function Avatar({ name }: { name: string }) {
  const initial = (name || '?').slice(0, 1).toUpperCase()
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white/90"
      style={{ background: `hsl(${hue} 45% 42%)` }}
    >
      {initial}
    </div>
  )
}

export default function Sidebar({
  accounts,
  selected,
  onSelect,
  onAdd,
}: {
  accounts: Account[]
  selected: number | null
  onSelect: (id: number) => void
  onAdd: () => void
}) {
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-ink-700/60 bg-ink-900">
      <div className="label px-4 pb-1 pt-4">账号</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {accounts.map((a) => (
          <button
            key={a.user_id}
            onClick={() => onSelect(a.user_id)}
            className={`mt-1 flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
              selected === a.user_id ? 'bg-ink-700/70' : 'hover:bg-ink-800'
            }`}
          >
            <Avatar name={a.display_name} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-zinc-100">{a.display_name}</div>
              <div className="truncate text-xs text-zinc-500">{a.ident}</div>
            </div>
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${a.last_msg_at ? 'bg-ok' : 'bg-zinc-600'}`}
              title={a.last_msg_at ? '有消息记录' : '暂无消息'}
            />
          </button>
        ))}
      </div>
      <div className="border-t border-ink-700/60 p-2">
        <button onClick={onAdd} className="btn-primary w-full">
          + 添加账号
        </button>
      </div>
    </aside>
  )
}
