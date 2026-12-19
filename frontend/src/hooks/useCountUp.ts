import { useEffect, useRef, useState } from 'react'

/**
 * Count-up: animates the displayed integer toward `target` with the
 * macOS ease-out curve. Honors prefers-reduced-motion (jumps directly).
 */
export function useCountUp(target: number, duration = 600): number {
  // start at 0 so the first mount animates 0 -> target
  const [display, setDisplay] = useState(0)
  const displayRef = useRef(0)
  const rafRef = useRef(0)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || target === displayRef.current) {
      displayRef.current = target
      setDisplay(target)
      return
    }
    const from = displayRef.current
    const start = performance.now()
    function step(now: number) {
      const t = Math.min(1, (now - start) / duration)
      // ease-out cubic
      const e = 1 - Math.pow(1 - t, 3)
      const v = Math.round(from + (target - from) * e)
      displayRef.current = v
      setDisplay(v)
      if (t < 1) rafRef.current = requestAnimationFrame(step)
    }
    rafRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafRef.current)
  }, [target, duration])

  return display
}
