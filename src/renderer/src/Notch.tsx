import { useEffect, useRef, useState } from 'react'
import type { AppState, OverlayPhase, ProcessingMode } from '../../shared/ipc'
import { formatHotkey } from '../../shared/hotkey'
import { Vo } from './Vo'
import type { VoMood } from './Vo'
import './notch.css'

const PASTED_VISIBLE_MS = 1_080
const MODES: ReadonlyArray<[ProcessingMode, string]> = [['raw', 'Raw'], ['clean', 'Clean'], ['dev-prompt', 'Dev Prompt']]

/** Real notch size for this display, or null for the floating pill. */
function notchFromLocation(): { width: number; height: number } | null {
  const query = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
  const width = Number(query.get('w'))
  const height = Number(query.get('h'))
  return width > 0 && height > 0 ? { width, height } : null
}

function shapeStyle(notch: ReturnType<typeof notchFromLocation>): React.CSSProperties {
  return { '--notch-w': `${notch?.width ?? 74}px`, '--notch-h': `${notch?.height ?? 12}px` } as React.CSSProperties
}

/** Starts collapsed, then opens on the next frame so the shape visibly grows. */
function useOpened(ready: boolean): boolean {
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (!ready) { setOpened(false); return }
    const frame = requestAnimationFrame(() => setOpened(true))
    return () => cancelAnimationFrame(frame)
  }, [ready])
  return opened
}

function moodFor(phase: OverlayPhase): VoMood {
  if (phase === 'listening') return 'listening'
  if (phase === 'transcribing' || phase === 'processing') return 'thinking'
  return phase === 'error' ? 'worried' : 'happy'
}

const BAR_WEIGHTS = [0.45, 0.7, 0.9, 0.65, 1, 0.75, 0.95, 0.6, 0.4]

/** Bars follow the real microphone level; React is not involved per frame. */
function LiveBars({ shell }: { shell: React.RefObject<HTMLElement | null> }): React.JSX.Element {
  const bars = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let target = 0
    let level = 0
    let frame = 0
    const unsubscribe = window.voca.onAudioLevel((value) => { target = value })
    const draw = (now: number): void => {
      level += (target - level) * (target > level ? 0.45 : 0.16)
      shell.current?.style.setProperty('--level', level.toFixed(3))
      Array.from(bars.current?.children ?? []).forEach((bar, index) => {
        const ripple = 0.72 + 0.28 * Math.sin(now / 95 + index * 1.7)
        const height = 4 + 20 * level * BAR_WEIGHTS[index]! * ripple
        ;(bar as HTMLElement).style.transform = `scaleY(${(height / 24).toFixed(3)})`
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { unsubscribe(); cancelAnimationFrame(frame) }
  }, [shell])
  return <span className="notch-bars" ref={bars}>{BAR_WEIGHTS.map((_, index) => <i key={index} />)}</span>
}

export function NotchOverlay({ state, shown }: { state: AppState; shown: boolean }): React.JSX.Element {
  const [notch] = useState(notchFromLocation)
  const shell = useRef<HTMLElement>(null)
  const phase = state.overlayPhase
  const opened = useOpened(shown)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    setLeaving(false)
    if (phase !== 'pasted') return
    const timer = setTimeout(() => setLeaving(true), PASTED_VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [phase, state.recordingSessionId])

  const message = phase === 'error' || phase === 'copied'
  const [headline, ...rest] = state.overlayText.split('\n\n')
  const label = phase === 'listening' ? 'Listening' : phase === 'transcribing' || phase === 'processing'
    ? 'Transcribing' : message ? headline : 'Done'
  return (
    <main className={`notch-stage ${notch ? 'has-notch' : 'is-pill'}`} style={shapeStyle(notch)}>
      <section ref={shell} role="status" aria-label={`Voca: ${label}`}
        className={`notch-shape ${opened && !leaving ? message ? `is-message ${rest.length ? '' : 'is-short'}` : 'is-live' : ''}`}>
        <div className="notch-top">
          <Vo mood={moodFor(phase)} size={31} />
          <span className="notch-right">
            {phase === 'listening' && <LiveBars shell={shell} />}
            {(phase === 'transcribing' || phase === 'processing') && <span className="notch-dots"><i /><i /><i /></span>}
            {(phase === 'pasted' || phase === 'transcript') && <svg className="notch-tick" viewBox="0 0 20 20"><path d="M4 10.5l4 4 8-9" /></svg>}
          </span>
        </div>
        {message && <div className="notch-message"><strong>{headline || 'Something went wrong'}</strong>{rest.length > 0 && <span>{rest.join(' ')}</span>}</div>}
      </section>
    </main>
  )
}

export function NotchPanelView({ state }: { state: AppState }): React.JSX.Element {
  const [notch] = useState(notchFromLocation)
  const [copied, setCopied] = useState<number | null>(null)
  const opened = useOpened(state.notchPanelOpen)
  const copy = async (index: number): Promise<void> => {
    if (await window.voca.copyRecent(index)) {
      setCopied(index)
      setTimeout(() => setCopied(null), 1_200)
    }
  }
  return (
    <main className={`notch-stage ${notch ? 'has-notch' : 'is-pill'}`} style={shapeStyle(notch)}>
      <section className={`notch-shape ${opened ? 'is-panel' : ''}`} aria-label="Voca">
        <div className="notch-top">
          <Vo mood="idle" size={31} />
          <span className="notch-right">{state.hotkeyMode === 'unavailable' ? 'Needs permission' : formatHotkey(state.hotkey)}</span>
        </div>
        <div className="notch-body">
          <div className="notch-modes" role="group" aria-label="What Voca writes">
            {MODES.map(([mode, name]) => <button type="button" key={mode} aria-pressed={state.processingMode === mode} onClick={() => void window.voca.setProcessingMode(mode)}>{name}</button>)}
          </div>
          {state.recentDictations.length > 0
            ? <ul className="notch-recent">{state.recentDictations.map((text, index) => <li key={`${index}-${text.slice(0, 24)}`}><span>{text}</span><button type="button" onClick={() => void copy(index)}>{copied === index ? 'Copied' : 'Copy'}</button></li>)}</ul>
            : <p className="notch-empty">Your last three dictations show up here until you quit Voca.</p>}
          <footer><button type="button" className="notch-plain" onClick={() => void window.voca.quitApp()}>Quit Voca</button>{state.updateVersion && <button type="button" className="notch-plain notch-update" onClick={() => void window.voca.openDownloadPage()}>Get version {state.updateVersion}</button>}<button type="button" onClick={() => void window.voca.openSettings()}>Settings</button></footer>
        </div>
      </section>
    </main>
  )
}

export function NotchPill(): React.JSX.Element {
  return <main className="notch-stage is-pill" style={shapeStyle(null)}><span className="notch-shape" /></main>
}
