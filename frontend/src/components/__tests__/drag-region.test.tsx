/**
 * Regression tests for the titlebar drag-region wiring.
 *
 * v0.4.0 had two stacked drag failures:
 *   1. The ACL permission `core:window:allow-start-dragging` was missing (fixed in PR #17).
 *   2. The center TopBar marked drag regions with BARE `data-tauri-drag-region`.
 *      Per Tauri's drag.js, a bare attribute only drags when the click target is
 *      that exact element (`el === composedPath[0]`); clicking a child does not.
 *      The center header itself carried no marker, so most of its strip — the
 *      padding, the divider, the status capsule — never resolved to a drag region,
 *      and the spacer that did was squeezed too thin to hit. Result: only the
 *      left Sidebar strip dragged.
 *
 * The fix marks the whole center `<header>` as `data-tauri-drag-region="deep"`,
 * so any non-interactive point in the strip drags. Buttons inside stay clickable
 * because Tauri's isClickableElement() blocks dragging for BUTTON/A/INPUT/etc.
 *
 * These tests pin that real contract. They cannot exercise the native window
 * manager — drag feel is verified on a live window — but they catch the DOM
 * drift that would silently break dragging again.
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
      lastDoneAt={null}
      sweepStartedAt={null}
      onSweepNow={() => {}}
      onReport={() => {}}
      onOpenSettings={() => {}}
    />,
  )
}

describe('TopBar drag regions', () => {
  it('marks the header itself as a deep drag region so the whole strip drags', () => {
    const { container } = renderTopBar()
    const header = container.querySelector('header')
    expect(header).not.toBeNull()
    // deep is required: a bare attribute only drags on direct clicks, which is
    // exactly the regression that left the center strip undraggable
    expect(header!.getAttribute('data-tauri-drag-region')).toBe('deep')
  })

  it('does not disable dragging anywhere inside the header strip', () => {
    const { container } = renderTopBar()
    const header = container.querySelector('header')!
    // no element may carry data-tauri-drag-region="false", or that spot becomes
    // an undraggable hole in the strip
    const holes = header.querySelectorAll('[data-tauri-drag-region="false"]')
    expect(holes.length).toBe(0)
  })

  it('relies on clickable-tag blocking, not nested bare regions, for its buttons', () => {
    const { container } = renderTopBar()
    const buttons = container.querySelectorAll('header button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const btn of Array.from(buttons)) {
      // a button must not itself opt INTO being a drag region — that would make
      // clicking the button start a drag instead of activating it
      const attr = btn.getAttribute('data-tauri-drag-region')
      expect(attr === '' || attr === 'true').toBe(false)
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
