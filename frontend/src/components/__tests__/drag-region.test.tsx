/**
 * Regression tests for the titlebar drag-region wiring.
 *
 * Root cause of the v0.4.0 drag failure: the macOS UI rebuild switched to
 * `decorations:false` and relied on `data-tauri-drag-region`, but the Tauri
 * ACL permission `core:window:allow-start-dragging` was missing, so the
 * runtime denied `plugin:window|start_dragging`. The DOM markers are the other
 * half of the contract — if they drift (drag region swallowed by buttons, or
 * no draggable blank area left), dragging breaks again even with the ACL fixed.
 *
 * These tests pin the DOM contract. They cannot exercise the native window
 * manager — the actual drag feel is verified on a live window — but they catch
 * the regressions that are machine-checkable.
 */
import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import TopBar from '../TopBar'
import TrafficLights from '../TrafficLights'

function renderTopBar() {
  return render(
    <TopBar
      sweeping={false}
      intervalMin={5}
      onSweepNow={() => {}}
      onReport={() => {}}
      onOpenSettings={() => {}}
    />,
  )
}

describe('TopBar drag regions', () => {
  it('exposes at least one draggable blank area', () => {
    const { container } = renderTopBar()
    const dragEls = container.querySelectorAll('[data-tauri-drag-region]')
    expect(dragEls.length).toBeGreaterThanOrEqual(1)
  })

  it('marks the flexible spacer as a drag region', () => {
    const { container } = renderTopBar()
    const spacer = container.querySelector('.flex-1[data-tauri-drag-region]')
    expect(spacer).not.toBeNull()
  })

  it('never puts a drag region on an interactive button', () => {
    const { container } = renderTopBar()
    const buttons = container.querySelectorAll('button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const btn of Array.from(buttons)) {
      expect(btn.hasAttribute('data-tauri-drag-region')).toBe(false)
      // a button must not sit inside a drag region either, or clicks turn into drags
      expect(btn.closest('[data-tauri-drag-region]')).toBeNull()
    }
  })
})

describe('TrafficLights drag region', () => {
  it('keeps the traffic-light strip draggable (macOS blank-strip convention)', () => {
    const { container } = render(<TrafficLights />)
    const strip = container.querySelector('[data-tauri-drag-region]')
    expect(strip).not.toBeNull()
  })

  it('keeps the close/min/zoom buttons themselves free of drag regions', () => {
    const { container } = render(<TrafficLights />)
    const buttons = container.querySelectorAll('button')
    expect(buttons.length).toBe(3)
    for (const btn of Array.from(buttons)) {
      expect(btn.hasAttribute('data-tauri-drag-region')).toBe(false)
    }
  })
})
