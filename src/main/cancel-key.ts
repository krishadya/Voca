import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { globalShortcut } from 'electron'
import type { HotkeyConfig } from '../shared/hotkey'

/** Esc alone, and Esc while the talk shortcut's own keys are still held down. */
export function cancelAccelerators(hotkey: HotkeyConfig): string[] {
  const modifiers: readonly string[] = hotkey.key === 'FnControl' ? ['Control'] : hotkey.modifiers
  // Command + Option + Esc opens Force Quit and must stay with macOS.
  if (modifiers.length === 0 || (modifiers.includes('Command') && modifiers.includes('Option'))) return ['Escape']
  return ['Escape', `${modifiers.join('+')}+Escape`]
}

/** Runs the native watcher, which sees Esc even while Fn is held. Returns how to stop it. */
export function watchEscape(helperPath: string, onEscape: () => void): () => void {
  if (process.platform !== 'darwin') return () => {}
  const child = spawn(helperPath, ['--watch-escape'], {
    stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin' }
  })
  child.on('error', () => {}) // The global shortcut still covers plain Esc.
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => { if (line === 'escape') onEscape() })
  return () => { lines.close(); child.kill() }
}

/** Claims Esc only while Voca is recording or working, so other apps keep it the rest of the time. */
export class CancelKey {
  private active: string[] = []
  private stopWatching: (() => void) | null = null

  constructor(
    private readonly onCancel: () => void,
    private readonly watch: (onEscape: () => void) => () => void = () => () => {}
  ) {}

  update(enabled: boolean, hotkey: HotkeyConfig): void {
    if (enabled === (this.stopWatching !== null)) return
    if (!enabled) {
      this.stopWatching?.()
      this.stopWatching = null
      this.active.forEach((accelerator) => globalShortcut.unregister(accelerator))
      this.active = []
      return
    }
    this.stopWatching = this.watch(this.onCancel)
    // macOS does not deliver these while Fn is held, but they keep Esc from reaching other apps.
    this.active = cancelAccelerators(hotkey).filter((accelerator) => {
      try { return globalShortcut.register(accelerator, this.onCancel) } catch { return false }
    })
  }
}
