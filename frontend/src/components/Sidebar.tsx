import type { Account } from '../types'
import TrafficLights from './TrafficLights'
import SFTile, { type TileColor } from './ui/SFTile'
import { GlyphPerson, GlyphPlus } from './ui/glyphs'

const TILE_COLORS: TileColor[] = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'indigo', 'red']

function tileColor(name: string): TileColor {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 997
  return TILE_COLORS[h % TILE_COLORS.length]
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
                    a.last_msg_at ? 'bg-mac-green' : 'bg-[#6e6e78]'
                  }`}
                  style={{ ['--tw-ring-color' as string]: on ? '#0065D0' : 'rgba(38,38,46,0.9)' }}
                  title={a.last_msg_at ? '有消息记录' : '暂无消息'}
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className={`truncate text-[13px] font-medium ${on ? 'text-white' : 'text-label-primary'}`}>
                  {a.display_name}
                </div>
                <div className={`truncate text-[11px] ${on ? 'text-white/90' : 'text-label-tertiary'}`}>
                  {a.ident}
                </div>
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
