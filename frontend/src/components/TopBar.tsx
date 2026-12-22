import { GlyphDoc, GlyphGear, GlyphSweep } from './ui/glyphs'

function ToolbarIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      {children}
    </svg>
  )
}

export default function TopBar({
  sweeping,
  intervalMin,
  onSweepNow,
  onReport,
  onOpenSettings,
}: {
  sweeping: boolean
  intervalMin: number
  onSweepNow: () => void
  onReport: () => void
  onOpenSettings: () => void
}) {
  return (
    <header
      className="vibrancy flex h-[52px] items-center gap-2.5 border-b hairline px-4"
      style={{ background: 'rgba(34,34,41,0.55)' }}
      data-tauri-drag-region="deep"
    >
      <div className="flex items-center gap-2.5" data-tauri-drag-region>
        <img
          src="/sheep.png"
          alt=""
          className="h-6 w-6 rounded-[7px]"
          style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2), 0 1px 2px rgba(0,0,0,0.3)' }}
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
        <span className="text-[13px] font-semibold tracking-tight text-label-primary">
          yangmao-tg-tray
        </span>
      </div>

      <div className="h-5 w-px shrink-0" style={{ background: 'rgba(255,255,255,0.1)' }} />

      {/* status — macOS toolbar capsule */}
      <div
        className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px]"
        style={{ background: 'rgba(120,120,128,0.16)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.05)' }}
      >
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            sweeping ? 'animate-pulse bg-mac-orange' : 'bg-mac-green'
          }`}
        />
        <span className="text-label-secondary">
          {sweeping ? '巡扫中…' : `待机 · 每 ${intervalMin} 分钟`}
        </span>
      </div>

      <div className="min-w-2 flex-1" data-tauri-drag-region />

      <button className="btn focus-mac text-[12.5px]" onClick={onSweepNow}>
        <ToolbarIcon>
          <GlyphSweep />
        </ToolbarIcon>
        立即巡扫
      </button>
      <button className="btn focus-mac text-[12.5px]" onClick={onReport}>
        <ToolbarIcon>
          <GlyphDoc />
        </ToolbarIcon>
        日报
      </button>
      <button
        className="focus-mac grid h-[30px] w-[30px] place-items-center rounded-full text-label-secondary transition-colors duration-150 ease-mac-out hover:bg-white/[0.09] hover:text-label-primary"
        onClick={onOpenSettings}
        title="设置"
        aria-label="设置"
      >
        <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <GlyphGear />
        </svg>
      </button>
    </header>
  )
}
