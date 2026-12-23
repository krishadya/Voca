import { useEffect, useState } from 'react'
import type { AppState } from '../../shared/ipc'
import { DEFAULT_HOTKEY, F8_HOTKEY, formatHotkey, HOTKEY_USAGE_GUIDANCE, validateHotkey } from '../../shared/hotkey'
import type { HotkeyConfig, HotkeyKey, HotkeyModifier } from '../../shared/hotkey'

function hotkeyKeyFromCode(code: string): HotkeyKey | null {
  if (/^F(?:[1-9]|1[0-2])$/.test(code)) return code as HotkeyKey
  if (code === 'Space') return 'Space'
  if (/^Key[A-Z]$/.test(code)) return code.slice(3) as HotkeyKey
  return null
}

function isModifierCode(code: string): boolean {
  return /^(?:Meta|Control|Alt|Shift)(?:Left|Right)$/.test(code)
}

function modifiersFromEvent(event: KeyboardEvent): HotkeyModifier[] {
  const modifiers: HotkeyModifier[] = []
  if (event.metaKey) modifiers.push('Command')
  if (event.ctrlKey) modifiers.push('Control')
  if (event.altKey) modifiers.push('Option')
  if (event.shiftKey) modifiers.push('Shift')
  return modifiers
}

export function Keys({ hotkey }: { hotkey: HotkeyConfig }): React.JSX.Element {
  return <span className="keys">{formatHotkey(hotkey).split(' + ').map((key) => <kbd key={key}>{key}</kbd>)}</span>
}

export function ShortcutRow({ state }: { state: AppState }): React.JSX.Element {
  const [captureActive, setCaptureActive] = useState(false)
  const [feedback, setFeedback] = useState('')
  const changed = (shortcut: HotkeyConfig): string => `Your shortcut is now ${formatHotkey(shortcut)}.`

  const applyPreset = async (shortcut: HotkeyConfig): Promise<void> => {
    setCaptureActive(false)
    const result = shortcut.key === 'FnControl'
      ? await window.voca.resetHotkey()
      : await window.voca.setHotkey(shortcut)
    setFeedback(result.success ? changed(shortcut) : result.message)
  }

  const cancelCapture = async (): Promise<void> => {
    setCaptureActive(false)
    const result = await window.voca.cancelHotkeyCapture()
    setFeedback(result.success ? '' : result.message)
  }

  const toggleCapture = async (): Promise<void> => {
    if (captureActive) return cancelCapture()
    const result = await window.voca.beginHotkeyCapture()
    setCaptureActive(result.success)
    setFeedback(result.success ? '' : result.message)
  }

  useEffect(() => {
    if (!captureActive) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (event.code === 'Escape') return void cancelCapture()
      if (event.code === 'Fn' || event.key === 'Fn' || event.getModifierState('Fn')) {
        setFeedback('To use Fn, choose Fn + Control below.')
        return
      }
      if (isModifierCode(event.code)) {
        setFeedback('Now add another key.')
        return
      }
      const key = hotkeyKeyFromCode(event.code)
      if (!key) return setFeedback(HOTKEY_USAGE_GUIDANCE)
      const candidate: HotkeyConfig = { key, modifiers: modifiersFromEvent(event) }
      const validationError = validateHotkey(candidate)
      if (validationError) return setFeedback(validationError)
      setCaptureActive(false)
      void window.voca.setHotkey(candidate).then((result) => {
        setFeedback(result.success ? changed(candidate) : result.message)
      })
    }
    const handleBlur = (): void => void cancelCapture()
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('blur', handleBlur)
    }
  }, [captureActive])

  useEffect(() => () => void window.voca.cancelHotkeyCapture(), [])

  return (
    <div className="row-block">
      <div className="row">
        <div><strong>{state.hotkeyMode === 'toggle' ? 'Press to start and stop' : 'Hold to talk'}</strong><small>{state.hotkeyMode === 'toggle' ? 'Allow Accessibility to hold the keys instead' : "Let go when you're finished. Press Esc to cancel."}</small></div>
        {captureActive ? <span className="capturing">Press your new shortcut</span> : <Keys hotkey={state.hotkey} />}
        <button type="button" onClick={() => void toggleCapture()} disabled={state.listening}>{captureActive ? 'Cancel' : 'Change'}</button>
      </div>
      {captureActive && <div className="presets"><span>Or use</span><button type="button" onClick={() => void applyPreset(DEFAULT_HOTKEY)}>Fn + Control</button><button type="button" onClick={() => void applyPreset(F8_HOTKEY)}>F8</button></div>}
      {feedback && <p className="feedback" role="status">{feedback}</p>}
    </div>
  )
}
