import type { Account, AccountStat } from '../types'
import TrafficLights from './TrafficLights'
import SFTile, { type TileColor } from './ui/SFTile'
import { GlyphPerson, GlyphPlus } from './ui/glyphs'

const TILE_COLORS: TileColor[] = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'indigo', 'red']

function tileColor(name: string): TileColor {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 997
  return TILE_COLORS[h % TILE_COLORS.length]
}

const LIGHT_STYLE: Record<AccountStat['light'], { cls: string; label: string }> = {
  green: { cls: 'bg-mac-green shadow-[0_0_6px_rgba(48,209,88,0.7)]', label: '实时推送在线' },
  yellow: { cls: 'bg-mac-orange', label: '轮询模式（定时巡扫）' },
  red: { cls: 'bg-mac-red', label: '监听器错误' },
}

export default function Sidebar({
  accounts,
  stats,
  selected,
  onSelect,
  onAdd,
}: {
  accounts: Account[]
  stats: AccountStat[]
  selected: number | null
  onSelect: (id: number) => void
  onAdd: () => void
}) {
  const statOf = (a: Account) => {
    const key = a.username ?? a.phone ?? String(a.user_id)
    return stats.find((s) => s.user_id === a.user_id || s.account === key) ?? null
  }

  return (
    <aside
      className="vibrancy flex w-56 shrink-0 flex-col border-r hairline"
      style={{ background: 'rgba(38,38,46,0.58)' }}
    >
      {/* traffic-light zone; strip to the right of the lights is the drag region */}
      <div className="flex h-[52px] shrink-0 items-center" data-tauri-drag-region>
        <TrafficLights />
      </div>

      <div className="label px-4 pb-1.5 pt-1">账号</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {accounts.map((a) => {
          const on = selected === a.user_id
          const st = statOf(a)
          const light = st ? LIGHT_STYLE[st.light] : null
          return (
            <button
              key={a.user_id}
              onClick={() => onSelect(a.user_id)}
              className={`focus-mac mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left transition-colors duration-150 ease-mac-out ${
                on ? 'bg-mac-selectblue' : 'hover:bg-white/[0.06]'
              }`}
            >
              <span className="relative">
                <SFTile color={tileColor(a.display_name)} size={30}>
                  <GlyphPerson />
                </SFTile>
                <span
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ${
                    light ? light.cls : a.last_msg_at ? 'bg-mac-green' : 'bg-[#6e6e78]'
                  }`}
                  style={{ ['--tw-ring-color' as string]: on ? '#0065D0' : 'rgba(38,38,46,0.9)' }}
                  title={
                    light
                      ? `${light.label}${st?.listener_error ? ` — ${st.listener_error}` : ''}`
                      : '状态加载中'
                  }
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className={`truncate text-[13px] font-medium ${on ? 'text-white' : 'text-label-primary'}`}>
                  {a.display_name}
                </div>
                <div className={`truncate text-[11px] ${on ? 'text-white/90' : 'text-label-tertiary'}`}>
                  {a.ident}
                </div>
                {st && (
                  <div className={`mt-0.5 flex items-center gap-1.5 text-[10px] ${on ? 'text-white/70' : 'text-label-tertiary'}`}>
                    <span>盯 {st.watch_count} 群</span>
                    <span>1h {st.msgs_1h} 条</span>
                  </div>
                )}
              </div>
              {(a.new_today ?? 0) > 0 && (
                <span
                  className={`shrink-0 rounded-full px-1.5 py-px text-[11px] font-semibold ${
                    on ? 'bg-white/25 text-white/90' : 'bg-mac-blue/25 text-mac-bluebright'
                  }`}
                >
                  +{a.new_today}
                </span>
              )}
            </button>
          )
        })}
        {accounts.length === 0 && (
          <div className="px-2.5 py-3 text-[12px] leading-relaxed text-label-tertiary">
            还没有账号
          </div>
        )}
      </div>

      <div className="border-t hairline p-2.5">
        <button onClick={onAdd} className="btn btn-primary focus-mac w-full">
          <svg width="11" height="11" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <GlyphPlus />
          </svg>
          添加账号
        </button>
      </div>
    </aside>
  )
}
