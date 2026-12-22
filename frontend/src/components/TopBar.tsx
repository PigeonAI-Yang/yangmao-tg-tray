import { useEffect, useState } from 'react'
import { GlyphDoc, GlyphGear, GlyphSweep } from './ui/glyphs'

function ToolbarIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      {children}
    </svg>
  )
}

function fmtMmSs(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/** Sweep status ring: countdown while idle, elapsed + spin while sweeping. */
function SweepRing({
  sweeping,
  intervalMin,
  lastDoneAt,
  sweepStartedAt,
}: {
  sweeping: boolean
  intervalMin: number
  lastDoneAt: number | null
  sweepStartedAt: number | null
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const R = 8
  const C = 2 * Math.PI * R
  let frac = 0
  let label = ''
  let color = '#30D158'
  let spin = false

  if (sweeping) {
    spin = true
    const elapsed = sweepStartedAt ? now - sweepStartedAt : 0
    label = fmtMmSs(elapsed)
    color = '#FF9F0A'
  } else if (lastDoneAt) {
    const period = intervalMin * 60_000
    const remain = lastDoneAt + period - now
    frac = Math.min(1, Math.max(0, remain / period))
    label = fmtMmSs(remain)
    color = remain < 60_000 ? '#FF9F0A' : '#30D158'
  } else {
    label = `${intervalMin}m`
  }

  return (
    <span
      className="flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[11.5px] tabular-nums"
      style={{ background: 'rgba(120,120,128,0.16)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.05)' }}
      title={sweeping ? '巡扫进行中' : lastDoneAt ? `下次巡扫 ${label} 后` : `每 ${intervalMin} 分钟巡扫`}
    >
      <svg width="18" height="18" viewBox="0 0 20 20" className={spin ? 'animate-[spin_1.1s_linear_infinite]' : ''} aria-hidden="true">
        <circle cx="10" cy="10" r={R} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="2.4" />
        <circle
          cx="10" cy="10" r={R} fill="none"
          stroke={color} strokeWidth="2.4" strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={sweeping ? C * 0.72 : C * (1 - frac)}
          transform="rotate(-90 10 10)"
          style={{ transition: 'stroke-dashoffset 900ms linear, stroke 300ms' }}
        />
      </svg>
      <span className="text-label-secondary">{label}</span>
    </span>
  )
}

export default function TopBar({
  sweeping,
  intervalMin,
  lastDoneAt,
  sweepStartedAt,
  onSweepNow,
  onReport,
  onOpenSettings,
}: {
  sweeping: boolean
  intervalMin: number
  lastDoneAt: number | null
  sweepStartedAt: number | null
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

      <SweepRing
        sweeping={sweeping}
        intervalMin={intervalMin}
        lastDoneAt={lastDoneAt}
        sweepStartedAt={sweepStartedAt}
      />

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