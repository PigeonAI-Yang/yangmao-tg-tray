import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * macOS segmented control: recessed tinted well, raised capsule thumb
 * that slides between segments with the spring curve.
 */
export default function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: T; label: ReactNode }[]
  value: T
  onChange: (key: T) => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null)

  useLayoutEffect(() => {
    function measure() {
      const el = btnRefs.current[value]
      const track = trackRef.current
      if (!el || !track) return
      const t = track.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      setThumb({ x: b.left - t.left, w: b.width })
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (trackRef.current) ro.observe(trackRef.current)
    return () => ro.disconnect()
  }, [value, items])

  return (
    <div
      ref={trackRef}
      className="relative flex w-fit rounded-lg p-[2.5px]"
      style={{
        background: 'rgba(120,120,128,0.18)',
        boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.05)',
      }}
    >
      {thumb && (
        <div
          className="absolute top-[2.5px] bottom-[2.5px] rounded-md transition-transform duration-[240ms] ease-mac-spring"
          style={{
            width: thumb.w,
            transform: `translateX(${thumb.x}px)`,
            background: '#636366',
            boxShadow:
              '0 1.5px 4px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.18), inset 0 0 0 0.5px rgba(255,255,255,0.08)',
          }}
        />
      )}
      {items.map((it) => (
        <button
          key={it.key}
          ref={(el) => {
            btnRefs.current[it.key] = el
          }}
          onClick={() => onChange(it.key)}
          className={`focus-mac relative z-10 rounded-md px-3.5 py-[5px] text-[13px] font-medium transition-colors duration-150 ease-mac-out ${
            value === it.key ? 'text-white' : 'text-label-secondary hover:text-label-primary'
          }`}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}
