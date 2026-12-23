import { execFile } from 'node:child_process'
import type { Point, Rectangle } from 'electron'

export interface NotchSize { width: number; height: number }
export interface HoverZone { displayId: number; zone: Rectangle; panel: Rectangle }

export const PANEL_WIDTH = 440
export const PANEL_HEIGHT = 330
export const OVERLAY_WIDTH = 460
export const OVERLAY_HEIGHT = 160
export const PILL_WINDOW = { width: 90, height: 24 }

// Electron does not expose the notch. This only reads screen geometry; it needs no permission.
const SCREEN_SCRIPT = `ObjC.import('AppKit');const out=[];const all=$.NSScreen.screens;
for(let i=0;i<all.count;i++){const s=all.objectAtIndex(i);out.push({id:ObjC.unwrap(s.deviceDescription.objectForKey('NSScreenNumber')),
top:s.safeAreaInsets.top,width:s.frame.size.width-s.auxiliaryTopLeftArea.size.width-s.auxiliaryTopRightArea.size.width,full:s.frame.size.width})}
JSON.stringify(out)`

export function parseNotches(output: string): Map<number, NotchSize> {
  const notches = new Map<number, NotchSize>()
  let screens: unknown
  try { screens = JSON.parse(output) } catch { return notches }
  if (!Array.isArray(screens)) return notches
  for (const screen of screens as Array<Record<string, unknown>>) {
    const { id, top, width, full } = screen ?? {}
    if (typeof id !== 'number' || typeof top !== 'number' || typeof width !== 'number') continue
    // Without a notch the auxiliary areas are empty, so "width" is the whole screen.
    if (top > 0 && width > 0 && width < 400 && width !== full) notches.set(id, { width, height: top })
  }
  return notches
}

export function readNotches(): Promise<Map<number, NotchSize>> {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCREEN_SCRIPT],
      { encoding: 'utf8', timeout: 5_000 },
      (error, stdout) => resolve(error ? new Map() : parseNotches(stdout)))
  })
}

export function topCentered(bounds: Rectangle, width: number, height: number): Rectangle {
  return { x: Math.round(bounds.x + (bounds.width - width) / 2), y: bounds.y, width, height }
}

export function hoverZone(displayId: number, bounds: Rectangle, notch?: NotchSize): HoverZone {
  return {
    displayId,
    zone: notch ? topCentered(bounds, notch.width, notch.height) : topCentered(bounds, PILL_WINDOW.width, PILL_WINDOW.height),
    panel: topCentered(bounds, PANEL_WIDTH, PANEL_HEIGHT)
  }
}

export function contains(area: Rectangle, point: Point): boolean {
  return point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height
}

const OPEN_DELAY_MS = 120
const CLOSE_DELAY_MS = 280

/** Decides when the hover panel opens and closes. Pure: the caller supplies cursor and time. */
export class NotchHover {
  private since: number | null = null
  openOn: number | null = null

  update(point: Point, zones: readonly HoverZone[], enabled: boolean, nowMs: number): 'open' | 'close' | null {
    if (!enabled) return this.reset() ? 'close' : null
    if (this.openOn === null) {
      const hit = zones.find(({ zone }) => contains(zone, point))
      if (!hit) { this.since = null; return null }
      this.since ??= nowMs
      if (nowMs - this.since < OPEN_DELAY_MS) return null
      this.since = null
      this.openOn = hit.displayId
      return 'open'
    }
    const current = zones.find(({ displayId }) => displayId === this.openOn)
    if (current && contains(current.panel, point)) { this.since = null; return null }
    this.since ??= nowMs
    if (current && nowMs - this.since < CLOSE_DELAY_MS) return null
    this.reset()
    return 'close'
  }

  /** Returns whether a panel was open. */
  reset(): boolean {
    const wasOpen = this.openOn !== null
    this.openOn = null
    this.since = null
    return wasOpen
  }
}
