import { useState } from 'react'

async function win() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  return getCurrentWindow()
}

// close glyph
const CLOSE_PATH = 'M3.9 3.9l4.4 4.4M8.3 3.9L3.9 8.3'
// minus glyph
const MIN_PATH = 'M3.6 6.1h5'
// zoom glyph
const ZOOM_PATH = 'M4.1 6.1h2V4.1M8.1 6.1h-2v2'

function Light({
  color,
  ring,
  glyph,
  hover,
  title,
  onClick,
}: {
  color: string
  ring: string
  glyph: string
  hover: boolean
  title: string
  onClick: () => void
}) {
  return (
    <button
      aria-label={title}
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="relative grid h-3 w-3 place-items-center rounded-full transition-transform duration-100 active:scale-90"
      style={{
        background: color,
        boxShadow: `inset 0 0 0 0.5px ${ring}, inset 0 1px 0 rgba(255,255,255,0.25)`,
      }}
    >
      <svg
        width="8"
        height="8"
        viewBox="0 0 12.2 12.2"
        className="transition-opacity duration-100"
        style={{ opacity: hover ? 1 : 0 }}
      >
        <path d={glyph} stroke="rgba(0,0,0,0.55)" strokeWidth="1.1" fill="none" strokeLinecap="round" />
      </svg>
    </button>
  )
}

/**
 * macOS traffic lights. Wired to the real window: red hides to tray
 * (the host already intercepts close), yellow minimizes, green zooms.
 * In a plain browser (no tauri runtime) the clicks simply no-op.
 */
export default function TrafficLights() {
  const [hover, setHover] = useState(false)

  async function close() {
    try {
      await (await win()).close()
    } catch {
      /* not in tauri */
    }
  }
  async function minimize() {
    try {
      await (await win()).minimize()
    } catch {
      /* not in tauri */
    }
  }
  async function zoom() {
    try {
      const w = await win()
      if (await w.isMaximized()) await w.unmaximize()
      else await w.maximize()
    } catch {
      /* not in tauri */
    }
  }

  return (
    <div
      data-tauri-drag-region
      className="flex h-full items-center gap-2 px-4"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onDoubleClick={zoom}
    >
      <Light color="#FF5F57" ring="#E0443E" glyph={CLOSE_PATH} hover={hover} title="关闭" onClick={close} />
      <Light color="#FEBC2E" ring="#D89E24" glyph={MIN_PATH} hover={hover} title="最小化" onClick={minimize} />
      <Light color="#28C840" ring="#1DAD2B" glyph={ZOOM_PATH} hover={hover} title="缩放" onClick={zoom} />
    </div>
  )
}
