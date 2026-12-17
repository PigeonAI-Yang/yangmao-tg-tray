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
    <header className="flex h-13 items-center gap-2 border-b border-ink-700/60 bg-ink-900 px-4 py-2.5">
      <div className="flex items-center gap-2.5">
        <img src="/sheep.png" alt="" className="h-7 w-7 rounded-md" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
        <span className="text-sm font-semibold tracking-wide">yangmao-tg-tray</span>
      </div>
      <div className="mx-3 h-5 w-px bg-ink-600" />
      <div className="flex items-center gap-2 text-xs text-zinc-400">
        <span className={`inline-block h-2 w-2 rounded-full ${sweeping ? 'animate-pulse bg-warn' : 'bg-ok'}`} />
        {sweeping ? '巡扫中…' : `待机 · 每 ${intervalMin} 分钟`}
      </div>
      <div className="flex-1" />
      <button
        className="btn disabled:cursor-not-allowed disabled:opacity-50"
        onClick={onSweepNow}
        disabled={sweeping}
      >
        {sweeping ? '巡扫中…' : '立即巡扫'}
      </button>
      <button className="btn" onClick={onReport}>
        日报
      </button>
      <button className="btn-ghost" onClick={onOpenSettings} title="设置">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
    </header>
  )
}
