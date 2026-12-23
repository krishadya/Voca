import { BrowserWindow, screen } from 'electron'
import type { BrowserWindowConstructorOptions } from 'electron'
import { hoverZone, NotchHover, PILL_WINDOW, readNotches, topCentered } from './notch-geometry'
import type { HoverZone, NotchSize } from './notch-geometry'

const CURSOR_POLL_MS = 100
const COLLAPSE_MS = 260

interface NotchPanelOptions {
  preload: string
  load: (window: BrowserWindow, route: string) => Promise<void>
  /** False while recording, sleeping, or before setup is finished. */
  isEnabled: () => boolean
  onChanged: () => void
}

export function notchWindowOptions(preload: string): BrowserWindowConstructorOptions {
  return {
    type: 'panel', show: false, frame: false, transparent: true, hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, roundedCorners: false,
    // Lets the window cover the menu bar and notch instead of being pushed below them.
    enableLargerThanScreen: true,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true }
  }
}

export function raiseToNotch(window: BrowserWindow, visibleOnFullScreen = true): void {
  window.setAlwaysOnTop(true, 'pop-up-menu')
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen, skipTransformProcessType: true })
}

/**
 * The hover panel, plus the resting pill on displays without a notch.
 * On notched displays nothing is on screen at rest. Each opening uses a fresh
 * window, prepared in advance, because macOS can lose reused panels.
 */
export class NotchPanel {
  private notches = new Map<number, NotchSize>()
  private zones: HoverZone[] = []
  private pills: BrowserWindow[] = []
  private next: { window: BrowserWindow; ready: Promise<boolean>; displayId: number } | null = null
  private current: BrowserWindow | null = null
  private hover = new NotchHover()
  private timer: ReturnType<typeof setInterval> | null = null
  private refreshId = 0
  private stopped = false
  private readonly refreshListener = (): void => { void this.refresh() }

  constructor(private readonly options: NotchPanelOptions) {}

  get isOpen(): boolean { return this.hover.openOn !== null }

  notchFor(displayId: number): NotchSize | undefined { return this.notches.get(displayId) }

  route(name: string, displayId: number): string {
    const notch = this.notches.get(displayId)
    return notch ? `${name}?w=${Math.round(notch.width)}&h=${Math.round(notch.height)}` : name
  }

  isPanelSender(webContentsId: number): boolean {
    return this.current !== null && !this.current.isDestroyed() && this.current.webContents.id === webContentsId
  }

  send(channel: string, value: unknown): void {
    if (this.current && !this.current.isDestroyed()) this.current.webContents.send(channel, value)
  }

  async start(): Promise<void> {
    screen.on('display-added', this.refreshListener)
    screen.on('display-removed', this.refreshListener)
    screen.on('display-metrics-changed', this.refreshListener)
    await this.refresh()
    if (this.stopped) return
    this.timer = setInterval(() => this.poll(), CURSOR_POLL_MS)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    screen.removeListener('display-added', this.refreshListener)
    screen.removeListener('display-removed', this.refreshListener)
    screen.removeListener('display-metrics-changed', this.refreshListener)
    this.hover.reset()
    this.destroyWindows()
  }

  /** Re-reads screens and rebuilds windows. Also used after wake. */
  async refresh(): Promise<void> {
    const id = ++this.refreshId
    const notches = await readNotches()
    if (id !== this.refreshId || this.stopped) return
    this.notches = notches
    if (this.hover.reset()) this.options.onChanged()
    this.destroyWindows()
    const displays = screen.getAllDisplays()
    this.zones = displays.map((display) => hoverZone(display.id, display.bounds, notches.get(display.id)))
    for (const display of displays) {
      if (notches.has(display.id)) continue
      const pill = new BrowserWindow({
        ...notchWindowOptions(this.options.preload),
        ...topCentered(display.bounds, PILL_WINDOW.width, PILL_WINDOW.height)
      })
      raiseToNotch(pill, false)
      pill.setIgnoreMouseEvents(true)
      this.pills.push(pill)
      void this.options.load(pill, 'notch-pill').then(() => {
        if (!pill.isDestroyed()) pill.showInactive()
      }).catch(() => {})
    }
    this.prepare(this.zones[0]?.displayId)
  }

  close(): void {
    if (!this.hover.reset()) return
    this.collapse()
  }

  private poll(): void {
    const action = this.hover.update(screen.getCursorScreenPoint(), this.zones, this.options.isEnabled(), Date.now())
    if (action === 'open') void this.open(this.hover.openOn!)
    else if (action === 'close') this.collapse()
  }

  private prepare(displayId: number | undefined): void {
    if (displayId === undefined || this.stopped) return
    const zone = this.zones.find((candidate) => candidate.displayId === displayId)
    if (!zone) return
    if (this.next && !this.next.window.isDestroyed()) this.next.window.destroy()
    const window = new BrowserWindow({
      ...notchWindowOptions(this.options.preload), ...zone.panel, acceptFirstMouse: true
    })
    const ready = this.options.load(window, this.route('notch-panel', displayId)).then(() => true, () => false)
    this.next = { window, ready, displayId }
  }

  private async open(displayId: number): Promise<void> {
    if (this.next?.displayId !== displayId || this.next.window.isDestroyed()) this.prepare(displayId)
    const prepared = this.next
    if (!prepared) return
    const loaded = await prepared.ready
    if (this.hover.openOn !== displayId || prepared !== this.next || prepared.window.isDestroyed()) return
    this.next = null
    if (!loaded) { prepared.window.destroy(); this.hover.reset(); return }
    if (this.current && !this.current.isDestroyed()) this.current.destroy()
    this.current = prepared.window
    const zone = this.zones.find((candidate) => candidate.displayId === displayId)!
    prepared.window.setBounds(zone.panel)
    raiseToNotch(prepared.window)
    prepared.window.showInactive()
    this.options.onChanged()
  }

  private collapse(): void {
    const window = this.current
    // The renderer sees the closed state and shrinks back into the notch first.
    this.options.onChanged()
    setTimeout(() => {
      if (window && !window.isDestroyed()) window.destroy()
      if (this.current === window) this.current = null
      if (!this.next) this.prepare(this.zones[0]?.displayId)
    }, COLLAPSE_MS)
  }

  private destroyWindows(): void {
    for (const window of [...this.pills, this.current, this.next?.window]) {
      if (window && !window.isDestroyed()) window.destroy()
    }
    this.pills = []
    this.current = null
    this.next = null
  }
}
