import { describe, expect, it } from 'vitest'
import {
  compactDockEdge, compactSize, compactSizeForWidth, compactSizeForHorizontalWidth,
  dockPositionFromBounds, edgeWindowBounds, restoreDockPosition, startupBounds, viewSize,
} from '../src/main/window-layout'
import type { QuotaSource } from '../src/shared/types'

describe('provider-specific window sizes', () => {
  it('removes unused width for either single provider', () => {
    expect(compactSize('deepseek').width).toBeLessThan(compactSize('codex').width)
    expect(compactSize('codex').width).toBeLessThan(compactSize('both').width)
    expect(viewSize('expanded', 'deepseek').height).toBeLessThan(viewSize('expanded', 'both').height)
  })

  it.each<QuotaSource>(['codex', 'deepseek', 'both'])('keeps %s proportions and scale limits when dragged', (source) => {
    const base = compactSize(source)
    for (const width of [1, base.width * 0.9, base.width, base.width * 1.5, 10_000]) {
      const size = compactSizeForWidth(source, width)
      expect(size.scale).toBeGreaterThanOrEqual(0.75)
      expect(size.scale).toBeLessThanOrEqual(1.75)
      expect(Math.abs(size.width / base.width - size.height / base.height)).toBeLessThan(0.01)
      expect(compactSizeForWidth(source, size.width)).toEqual(size)
    }
    expect(compactSizeForWidth(source, NaN)).toEqual(base)
  })

  it('keeps the saved scale when switching providers and fixes panel sizes independently', () => {
    for (const source of ['codex', 'deepseek', 'both'] as const) {
      expect(compactSize(source, 0.85).scale).toBe(0.85)
      expect(viewSize('expanded', source, 0.75)).toEqual(viewSize('expanded', source, 1.75))
      expect(viewSize('settings', source, 0.75)).toEqual({ width: 360, height: 410 })
    }
  })

  it.each<QuotaSource>(['codex', 'deepseek', 'both'])('resizes %s horizontally without changing height or overall scale', (source) => {
    for (const scale of [0.75, 1, 1.75]) {
      const base = compactSize(source, scale)
      const narrow = compactSizeForHorizontalWidth(source, base.width * 0.85, scale)
      expect(narrow.width).toBeLessThan(base.width)
      expect(narrow.height).toBe(base.height)
      expect(narrow.scale).toBe(scale)
      expect(compactSize(source, scale, narrow.widthFactor)).toEqual(narrow)
      expect(compactSizeForHorizontalWidth(source, -100, scale).widthFactor).toBe(source === 'deepseek' ? 0.85 : 0.72)
      expect(compactSizeForHorizontalWidth(source, 10_000, scale).widthFactor).toBe(1.5)
      const enlarged = compactSizeForWidth(source, narrow.width * 1.2, narrow.widthFactor)
      expect(enlarged.widthFactor).toBe(narrow.widthFactor)
      if (scale < 1.75) expect(enlarged.height).toBeGreaterThan(narrow.height)
      else expect(enlarged.height).toBe(narrow.height)
      expect(viewSize('settings', source, scale, narrow.widthFactor)).toEqual({ width: 360, height: 410 })
      expect(viewSize('expanded', source, scale, narrow.widthFactor)).toEqual(viewSize('expanded', source))
    }
  })
})

describe('screen edge docking', () => {
  const area = { x: -1280, y: 40, width: 1280, height: 940 }
  const compact = viewSize('compact', 'both', 1.25, 0.8)
  const docked = viewSize('docked', 'both')

  it('opens at the lower left of the work area with the saved size', () => {
    expect(startupBounds(compact, area)).toEqual({ x: -1256, y: 846, width: 420, height: 110 })
    expect(compactDockEdge(startupBounds(compact, area), area)).toBeNull()
  })

  it('detects either side at 16 DIP and ignores the top and bottom', () => {
    const bounds = { x: -1000, y: area.y, width: compact.width, height: compact.height }
    expect(compactDockEdge(bounds, area)).toBeNull()
    expect(compactDockEdge({ ...bounds, y: area.y + area.height - bounds.height }, area)).toBeNull()
    expect(compactDockEdge({ ...bounds, x: -1264 }, area)).toBe('left')
    expect(compactDockEdge({ ...bounds, x: -1263 }, area)).toBeNull()
    expect(compactDockEdge({ ...bounds, x: -436 }, area)).toBe('right')
    expect(compactDockEdge({ ...bounds, x: -437 }, area)).toBeNull()
  })

  it('keeps the bottom anchor and restores the saved dimensions toward the screen interior', () => {
    const dropped = { x: -425, y: 830, width: compact.width, height: compact.height }
    const ball = edgeWindowBounds(dropped, docked, area, 'right', true)
    expect(ball).toEqual({ x: -72, y: 876, width: 64, height: 64 })

    const restored = edgeWindowBounds(ball, compact, area, 'right', false)
    expect(restored).toEqual({ ...dropped, x: -444 })
    expect(compactDockEdge(restored, area)).toBeNull()

    const nearTop = { ...ball, x: area.x + 8, y: area.y }
    expect(edgeWindowBounds(nearTop, compact, area, 'left', false)).toEqual({
      x: -1256, y: area.y, width: 420, height: 110,
    })
  })

  it('uses the current display and compact bottom edge when docking for the first time', () => {
    const display = { id: 2, workArea: area }
    const dock = dockPositionFromBounds(startupBounds(compact, area), docked, display, 'left')
    const restored = restoreDockPosition(dock, docked, [display], display)
    expect(restored.bounds).toEqual({ x: -1272, y: 892, width: 64, height: 64 })
  })

  it('returns to the remembered display and height, and clamps on the same side if it is removed', () => {
    const secondary = { id: 2, workArea: area }
    const primary = { id: 1, workArea: { x: 0, y: 0, width: 1000, height: 720 } }
    const dock = { displayId: 2, edge: 'right' as const, offsetY: 820 }
    const recalled = restoreDockPosition(dock, docked, [primary, secondary], primary)
    expect(recalled.bounds).toEqual({ x: -72, y: 860, width: 64, height: 64 })
    const unplugged = restoreDockPosition(dock, docked, [primary], primary)
    expect(unplugged.bounds).toEqual({ x: 928, y: 656, width: 64, height: 64 })
    expect(unplugged.position).toEqual({ displayId: 1, edge: 'right', offsetY: 656 })
  })
})
