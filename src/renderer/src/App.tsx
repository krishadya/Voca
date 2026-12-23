import { useEffect, useRef, useState } from 'react'
import type { AppState, OverlaySnapshot } from '../../shared/ipc'
import { AudioRecorder } from './AudioRecorder'
import { NotchOverlay, NotchPanelView, NotchPill } from './Notch'
import { Onboarding } from './Onboarding'
import { Settings } from './Settings'
import { planSound, SoundPlayer } from './sounds'

function useVocaState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    const unsubscribe = window.voca.onListeningChanged(setState)
    void window.voca.getAppState().then(setState)
    return unsubscribe
  }, [])
  return state
}

function useOverlayState(): { state: AppState; shown: boolean } | null {
  const [state, setState] = useState<AppState | null>(null)
  const [snapshot, setSnapshot] = useState<OverlaySnapshot | null>(null)
  const presented = useRef(false)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let active = true
    const unsubscribe = window.voca.onListeningChanged((nextState) => {
      if (active) setState(nextState)
    })

    void window.voca.overlayReady().then((latestSnapshot) => {
      if (active && latestSnapshot) {
        setState(latestSnapshot.state)
        setSnapshot(latestSnapshot)
      }
    }).catch(() => {
      // The panel may be destroyed before its renderer finishes loading.
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!snapshot || presented.current) return

    let active = true
    const frame = requestAnimationFrame(() => {
      void window.voca.overlayPresented(
        snapshot.generation,
        snapshot.revision,
        snapshot.state.recordingSessionId
      ).then((latestSnapshot) => {
        if (!active) return
        if (latestSnapshot) {
          setState(latestSnapshot.state)
          setSnapshot(latestSnapshot)
        } else {
          presented.current = true
          setShown(true)
        }
      })
        .catch(() => {
          // The panel may be destroyed before the rendered-state acknowledgment.
        })
    })

    return () => {
      active = false
      cancelAnimationFrame(frame)
    }
  }, [snapshot])

  return state && { state, shown }
}

function useSounds(state: AppState | null): void {
  const previous = useRef(state)
  const player = useRef<SoundPlayer | null>(null)
  useEffect(() => {
    if (!state) return
    player.current ??= new SoundPlayer()
    if (previous.current) player.current.apply(planSound(previous.current, state))
    previous.current = state
  }, [state])
}

function SettingsRoute(): React.JSX.Element {
  const state = useVocaState()
  useSounds(state)
  if (!state) return <></>
  return <><AudioRecorder listening={state.listening} sessionId={state.recordingSessionId} />{state.onboardingComplete ? <Settings state={state} /> : <Onboarding state={state} />}</>
}

function OverlayRoute(): React.JSX.Element {
  const overlay = useOverlayState()
  return overlay ? <NotchOverlay {...overlay} /> : <></>
}

function NotchPanelRoute(): React.JSX.Element {
  const state = useVocaState()
  return state ? <NotchPanelView state={state} /> : <></>
}

export function App(): React.JSX.Element {
  const route = window.location.hash.split('?')[0]
  if (route === '#/overlay') return <OverlayRoute />
  if (route === '#/notch-panel') return <NotchPanelRoute />
  if (route === '#/notch-pill') return <NotchPill />
  return <SettingsRoute />
}
