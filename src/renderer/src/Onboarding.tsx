import { useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/ipc'
import { formatHotkey } from '../../shared/hotkey'
import { AUDIO_LEVEL_EVENT } from './audio-level'
import { KeyRow } from './KeyRow'
import { Keys, ShortcutRow } from './ShortcutRow'
import { Vo } from './Vo'
import type { VoMood } from './Vo'

const STEPS = 4
const SPOKEN = 'um so can we uh move the the meeting to Friday'
const CLEANED = 'Can we move the meeting to Friday?'
const TYPE_MS = 42
const HOLD_MS = 1_500

/** Types what was said, then what Voca writes, and repeats. */
function useTypingDemo(active: boolean): { text: string; cleaned: boolean } {
  const [frame, setFrame] = useState({ text: '', cleaned: false })
  useEffect(() => {
    if (!active) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFrame({ text: CLEANED, cleaned: true })
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const type = (cleaned: boolean, length: number): void => {
      const source = cleaned ? CLEANED : SPOKEN
      setFrame({ text: source.slice(0, length), cleaned })
      timer = length < source.length
        ? setTimeout(() => type(cleaned, length + 1), TYPE_MS)
        : setTimeout(() => type(!cleaned, 1), HOLD_MS)
    }
    type(false, 1)
    return () => clearTimeout(timer)
  }, [active])
  return frame
}

function PermissionRow({ title, detail, granted, onAllow, onSettings }: { title: string; detail: string; granted: boolean; onAllow: () => void; onSettings: () => void }): React.JSX.Element {
  const [asked, setAsked] = useState(false)
  return (
    <div className={`row-block key-row ${granted ? 'is-connected' : ''}`}><div className="row">
      <div><strong>{title}</strong><small>{detail}</small></div>
      {granted
        ? <span className="key-status status-connected">✓ Ready</span>
        : <button type="button" className={asked ? '' : 'primary'} onClick={() => { if (asked) onSettings(); else { setAsked(true); onAllow() } }}>{asked ? 'Open System Settings' : 'Allow'}</button>}
    </div></div>
  )
}

export function Onboarding({ state }: { state: AppState }): React.JSX.Element {
  const [step, setStep] = useState(0)
  const [changing, setChanging] = useState(false)
  const demo = useTypingDemo(step === 0)
  const hero = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const hasGroq = state.providers.groq.status === 'connected'
  const microphone = state.microphoneStatus === 'granted'
  const allowed = microphone && state.accessibilityGranted
  const result = state.recentDictations[0]
  const ready = [true, hasGroq, allowed, Boolean(result)][step]!
  const phase = state.overlayPhase
  const thinking = phase === 'transcribing' || phase === 'processing'

  const mood: VoMood = step === 0 ? demo.cleaned ? 'happy' : 'listening'
    : phase === 'listening' ? 'listening' : thinking ? 'thinking' : phase === 'error' ? 'worried' : ready ? 'happy' : 'idle'

  useEffect(() => {
    const move = (event: Event): void => {
      hero.current?.style.setProperty('--level', String((event as CustomEvent<number>).detail))
    }
    window.addEventListener(AUDIO_LEVEL_EVENT, move)
    return () => window.removeEventListener(AUDIO_LEVEL_EVENT, move)
  }, [])
  useEffect(() => { if (step > 0) heading.current?.focus() }, [step])

  const next = (): void => {
    if (step < STEPS - 1) setStep(step + 1)
    else void window.voca.completeOnboarding()
  }

  return (
    <main className="setup">
      <div className="setup-stage">
        <div className={`hero ${step === 0 && !demo.cleaned ? 'is-talking' : ''}`} ref={hero}><i /><i /><i /><Vo mood={mood} size={216} /></div>
        <section className="setup-copy" key={step}>
          {step === 0 && <>
            <h1 ref={heading} tabIndex={-1}>Say it. Voca types it.</h1>
            <p className="lead">Hold two keys, talk normally, and clean text appears wherever you're typing.</p>
            <div className={`typed ${demo.cleaned ? '' : 'is-spoken'}`} aria-label={`You say: ${SPOKEN}. Voca writes: ${CLEANED}`}>{demo.text}<span className="caret" /></div>
          </>}
          {step === 1 && <>
            <h1 ref={heading} tabIndex={-1}>Connect your voice</h1>
            <p className="lead">Voca needs one free key from Groq. It's saved securely on this Mac.</p>
            <KeyRow provider="groq" state={state.providers.groq} setup />
            <ol className="key-steps"><li>Press Get a free key and sign in to Groq.</li><li>Create a key and copy it.</li><li>Paste it above and press Save.</li></ol>
          </>}
          {step === 2 && <>
            <h1 ref={heading} tabIndex={-1}>Two quick permissions</h1>
            <p className="lead">Voca only listens while you hold the shortcut.</p>
            <PermissionRow title="Microphone" detail="So Voca can hear you" granted={microphone}
              onAllow={() => void window.voca.requestMicrophonePermission()} onSettings={() => void window.voca.openPermissionSettings('microphone')} />
            <PermissionRow title="Accessibility" detail="So Voca can see your shortcut and paste for you" granted={state.accessibilityGranted}
              onAllow={() => void window.voca.requestAccessibilityPermission()} onSettings={() => void window.voca.openPermissionSettings('accessibility')} />
            {!state.accessibilityGranted && <p className="feedback">In System Settings, turn on the switch next to Voca. This page updates by itself.</p>}
          </>}
          {step === 3 && <>
            <h1 ref={heading} tabIndex={-1}>{result ? "You're ready to talk" : 'Try it now'}</h1>
            <p className="lead">{result
              ? 'Voca hides at the top center of your screen. Rest your mouse there to change modes or open settings.'
              : state.hotkeyMode === 'toggle' ? 'Press your shortcut, say “Voca is working”, then press it again.' : 'Hold your shortcut, say “Voca is working”, then let go.'}</p>
            {changing ? <ShortcutRow state={state} /> : !result && <div className="big-keys"><Keys hotkey={state.hotkey} /><button type="button" className="quiet" onClick={() => setChanging(true)}>Use a different shortcut</button></div>}
            <div className={`typed ${result ? '' : 'is-spoken'}`} role="status">
              {phase === 'listening' ? 'Listening' : thinking ? 'Transcribing' : phase === 'error' ? `${state.overlayText}. Try once more.` : result ?? (state.hotkeyMode === 'unavailable' ? `${formatHotkey(state.hotkey)} isn't ready. Check your permissions, or use a different shortcut.` : 'Your words will show up here')}
            </div>
          </>}
        </section>
      </div>
      <footer>
        <button type="button" className={step === 0 ? 'is-hidden' : ''} onClick={() => setStep(step - 1)} disabled={step === 0}>Back</button>
        <span className="pips" role="img" aria-label={`Step ${step + 1} of ${STEPS}`}>{Array.from({ length: STEPS }, (_, index) => <i key={index} className={index === step ? 'is-on' : ''} />)}</span>
        <span className="next">
          {step > 1 && !ready && <button type="button" className="quiet" onClick={next}>Skip for now</button>}
          <button type="button" className="primary" onClick={next} disabled={!ready}>{step === 0 ? 'Get started' : step === STEPS - 1 ? 'Start using Voca' : 'Continue'}</button>
        </span>
      </footer>
    </main>
  )
}
