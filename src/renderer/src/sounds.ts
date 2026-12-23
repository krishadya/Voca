import type { AppState, OverlayPhase } from '../../shared/ipc'

export type Cue = 'open' | 'start' | 'stop' | 'done' | 'error'
export interface SoundPlan { cue: Cue | null; thinking: boolean }
type SoundState = Pick<AppState, 'soundsEnabled' | 'overlayPhase' | 'notchPanelOpen'>

const isThinking = (phase: OverlayPhase): boolean => phase === 'transcribing' || phase === 'processing'

/** Pure: what should be heard when the app moves between two states. */
export function planSound(previous: SoundState, next: SoundState): SoundPlan {
  if (!next.soundsEnabled) return { cue: null, thinking: false }
  const thinking = isThinking(next.overlayPhase)
  if (previous.overlayPhase !== next.overlayPhase) {
    if (next.overlayPhase === 'listening') return { cue: 'start', thinking }
    if (previous.overlayPhase === 'listening' && thinking) return { cue: 'stop', thinking }
    if (next.overlayPhase === 'pasted' || next.overlayPhase === 'copied') return { cue: 'done', thinking }
    if (next.overlayPhase === 'error') return { cue: 'error', thinking }
  }
  if (!previous.notchPanelOpen && next.notchPanelOpen) return { cue: 'open', thinking }
  return { cue: null, thinking }
}

const VOLUME = 0.32
const THINKING_DELAY_S = 0.55
const THINKING_EVERY_S = 1.2
const THINKING_MAX_S = 60
const IDLE_SUSPEND_MS = 3_000

/** Short synthesized tones. The audio device is released again when quiet. */
export class SoundPlayer {
  private context: AudioContext | null = null
  private loop: GainNode | null = null
  private suspendTimer: ReturnType<typeof setTimeout> | undefined

  apply({ cue, thinking }: SoundPlan): void {
    try {
      if (!thinking) this.stopLoop()
      if (cue) this.play(cue)
      if (thinking && !this.loop) this.startLoop()
    } catch {
      // Sound is decoration. It must never affect recording.
    }
  }

  private ready(): AudioContext {
    this.context ??= new AudioContext()
    clearTimeout(this.suspendTimer)
    if (this.context.state !== 'running') void this.context.resume().catch(() => {})
    if (!this.loop) this.suspendSoon()
    return this.context
  }

  private suspendSoon(): void {
    clearTimeout(this.suspendTimer)
    this.suspendTimer = setTimeout(() => { if (!this.loop) void this.context?.suspend().catch(() => {}) }, IDLE_SUSPEND_MS)
  }

  private tone(frequency: number, delay: number, length: number, gain: number,
    { to = frequency, type = 'sine', output }: { to?: number; type?: OscillatorType; output?: AudioNode } = {}): void {
    const context = this.context!
    const start = context.currentTime + 0.005 + delay
    const oscillator = context.createOscillator()
    const envelope = context.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, start)
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length)
    envelope.gain.setValueAtTime(0.0001, start)
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * VOLUME), start + 0.012)
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length)
    oscillator.connect(envelope).connect(output ?? context.destination)
    oscillator.start(start)
    oscillator.stop(start + length + 0.02)
  }

  private play(cue: Cue): void {
    this.ready()
    if (cue === 'open') this.tone(300, 0, 0.11, 0.22, { to: 560 })
    else if (cue === 'start') { this.tone(520, 0, 0.1, 0.3); this.tone(780, 0.06, 0.13, 0.3) }
    else if (cue === 'stop') this.tone(700, 0, 0.13, 0.3, { to: 470 })
    else if (cue === 'done') { this.tone(380, 0, 0.09, 0.5, { to: 1150 }); this.tone(1500, 0.075, 0.07, 0.16) }
    else { this.tone(330, 0, 0.18, 0.35, { type: 'triangle' }); this.tone(247, 0.15, 0.3, 0.35, { type: 'triangle' }) }
  }

  /** Scheduled on the audio clock: timers in a hidden window are throttled. */
  private startLoop(): void {
    const context = this.ready()
    clearTimeout(this.suspendTimer)
    const loop = context.createGain()
    loop.connect(context.destination)
    this.loop = loop
    for (let at = THINKING_DELAY_S; at < THINKING_MAX_S; at += THINKING_EVERY_S) {
      ;[620, 740, 880].forEach((note, index) => this.tone(note, at + index * 0.16, 0.1, 0.1, { type: 'triangle', output: loop }))
    }
  }

  private stopLoop(): void {
    if (!this.loop) return
    this.loop.disconnect()
    this.loop = null
    this.suspendSoon()
  }
}
