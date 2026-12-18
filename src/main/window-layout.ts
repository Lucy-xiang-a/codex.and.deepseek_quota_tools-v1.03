import { clampScale, clampWidthFactor } from './settings'
import type { QuotaSource, ViewMode } from '../shared/types'

type WindowSize = { width: number; height: number }
type Bounds = WindowSize & { x: number; y: number }
export type DockEdge = 'left' | 'right'
type DockDisplay = { id: number; workArea: Bounds }
export type DockPosition = { displayId: number; edge: DockEdge; offsetY: number }

const edgeThreshold = 16
const compactInset = 24
const dockedInset = 8
const dockedSize = 64

const compactLayouts = {
  codex: { width: 304, height: 88 },
  deepseek: { width: 220, height: 72 },
  both: { width: 420, height: 88 },
}

export function compactSize(source: QuotaSource, scale = 1, widthFactor = 1) {
  const layout = compactLayouts[source]
  const nextScale = clampScale(scale)
  const nextWidthFactor = clampWidthFactor(widthFactor, source)
  return {
    width: Math.round(layout.width * nextScale * nextWidthFactor),
    height: Math.round(layout.height * nextScale),
    scale: nextScale,
    widthFactor: nextWidthFactor,
  }
}

export function compactSizeForWidth(source: QuotaSource, width: number, widthFactor = 1) {
  const baseWidth = compactLayouts[source].width * clampWidthFactor(widthFactor, source)
  return compactSize(source, Number.isFinite(width) && width > 0 ? Math.round(width) / baseWidth : 1, widthFactor)
}

export function compactSizeForHorizontalWidth(source: QuotaSource, width: number, scale = 1) {
  const baseWidth = compactLayouts[source].width * clampScale(scale)
  const widthFactor = Number.isFinite(width) ? width / baseWidth : 1
  return compactSize(source, scale, widthFactor)
}

export function viewSize(view: ViewMode, source: QuotaSource, scale = 1, widthFactor = 1) {
  if (view === 'compact') return compactSize(source, scale, widthFactor)
  if (view === 'docked') return { width: dockedSize, height: dockedSize }
  return { width: 360, height: view === 'settings' ? 410 : source === 'deepseek' ? 230 : 390 }
}

export function fitWindowBounds(bounds: Bounds, area: Bounds): Bounds {
  const width = Math.min(bounds.width, area.width)
  const height = Math.min(bounds.height, area.height)
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  }
}

export function startupBounds(size: WindowSize, area: Bounds): Bounds {
  return fitWindowBounds({
    width: size.width,
    height: size.height,
    x: area.x + compactInset,
    y: area.y + area.height - size.height - compactInset,
  }, area)
}

export function compactDockEdge(bounds: Bounds, area: Bounds): DockEdge | null {
  const left = bounds.x - area.x
  const right = area.x + area.width - bounds.x - bounds.width
  if (Math.min(left, right) > edgeThreshold) return null
  return left <= right ? 'left' : 'right'
}

export function edgeWindowBounds(current: Bounds, size: WindowSize, area: Bounds, edge: DockEdge, docked: boolean): Bounds {
  const inset = docked ? dockedInset : compactInset
  return fitWindowBounds({
    width: size.width,
    height: size.height,
    x: edge === 'left' ? area.x + inset : area.x + area.width - size.width - inset,
    y: current.y + current.height - size.height,
  }, area)
}

export function dockPositionFromBounds(current: Bounds, size: WindowSize, display: DockDisplay, edge: DockEdge): DockPosition {
  return { displayId: display.id, edge, offsetY: current.y + current.height - size.height - display.workArea.y }
}

export function restoreDockPosition(position: DockPosition, size: WindowSize, displays: DockDisplay[], fallback: DockDisplay) {
  const display = displays.find(({ id }) => id === position.displayId) ?? fallback
  const area = display.workArea
  const bounds = edgeWindowBounds({ ...size, x: area.x, y: area.y + position.offsetY }, size, area, position.edge, true)
  return { bounds, position: { ...position, displayId: display.id, offsetY: bounds.y - area.y } }
}
