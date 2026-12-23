import { useId, useState } from 'react'
import type { AppState, ProcessingMode } from '../../shared/ipc'
import { KeyRow } from './KeyRow'
import { ShortcutRow } from './ShortcutRow'
import { Vo } from './Vo'

type Page = 'dictation' | 'words' | 'keys'
const PAGES: ReadonlyArray<[Page, string]> = [['dictation', 'Dictation'], ['words', 'Words'], ['keys', 'Keys']]
const MODES: ReadonlyArray<{ mode: ProcessingMode; name: string; about: string; example: string }> = [
  { mode: 'raw', name: 'Raw', about: 'Exactly what you said', example: 'um add a a button to export' },
  { mode: 'clean', name: 'Clean', about: 'Tidied up, same meaning', example: 'Add a button to export.' },
  { mode: 'dev-prompt', name: 'Dev Prompt', about: 'A clear task for a coding agent', example: 'Add an export button.' }
]
const MAX_WORDS = 50

function Switch({ label, detail, on, onChange }: { label: string; detail?: string; on: boolean; onChange: (on: boolean) => void }): React.JSX.Element {
  const id = useId()
  return (
    <div className="row-block"><div className="row">
      <div><strong id={id}>{label}</strong>{detail && <small>{detail}</small>}</div>
      <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} onClick={() => onChange(!on)}><span /></button>
    </div></div>
  )
}

interface Problem { title: string; help: string; action: string; fix: () => void }

/** The first thing that stops Voca from working, if any. */
export function findProblem(state: AppState): Problem | null {
  if (state.providers.groq.status !== 'connected') {
    return { title: 'Voca needs a Groq key', help: 'Add it under Keys. It turns your voice into clean text.', action: '', fix: () => {} }
  }
  if (state.microphoneStatus !== 'granted') {
    const blocked = state.microphoneStatus === 'denied' || state.microphoneStatus === 'restricted'
    return {
      title: "Voca can't hear you yet", help: blocked ? 'Turn on Voca under Microphone in System Settings.' : 'Allow the microphone to start dictating.',
      action: blocked ? 'Open System Settings' : 'Allow',
      fix: () => void (blocked ? window.voca.openPermissionSettings('microphone') : window.voca.requestMicrophonePermission())
    }
  }
  if (!state.accessibilityGranted) {
    return {
      title: "Voca can't paste for you yet",
      help: 'Turn on Voca under Accessibility. Already on? Remove it with −, then add it again from Applications.',
      action: 'Open System Settings', fix: () => void window.voca.openPermissionSettings('accessibility')
    }
  }
  if (state.hotkeyMode === 'unavailable') {
    return {
      title: "Voca can't see your shortcut", help: 'Turn on Voca under Input Monitoring, then come back here.',
      action: 'Open System Settings', fix: () => void window.voca.openPermissionSettings('input-monitoring')
    }
  }
  return null
}

function DictationPage({ state }: { state: AppState }): React.JSX.Element {
  return (
    <>
      <h1>Dictation</h1>
      <ShortcutRow state={state} />
      <div className="row-block">
        <strong>What Voca writes</strong>
        <div className="modes" role="group" aria-label="What Voca writes">
          {MODES.map(({ mode, name, about, example }) => (
            <button type="button" key={mode} aria-pressed={state.processingMode === mode} onClick={() => void window.voca.setProcessingMode(mode)}>
              <b>{name}</b><small>{about}</small><small className="example">“{example}”</small>
            </button>
          ))}
        </div>
      </div>
      <Switch label="Paste for me" detail="Turn off to copy the text instead" on={state.autoPaste} onChange={(on) => void window.voca.setAutoPaste(on)} />
      <Switch label="Play sounds" on={state.soundsEnabled} onChange={(on) => void window.voca.setSoundsEnabled(on)} />
      <Switch label="Open Voca when I log in" on={state.openAtLogin} onChange={(on) => void window.voca.setOpenAtLogin(on)} />
    </>
  )
}

function WordsPage({ state }: { state: AppState }): React.JSX.Element {
  const [word, setWord] = useState('')
  const full = state.developerVocabulary.length >= MAX_WORDS
  const add = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (word.trim() && await window.voca.addVocabularyTerm(word.trim())) setWord('')
  }
  return (
    <>
      <h1>Words</h1>
      <p className="lead">Add names and terms Voca should always spell right.</p>
      <form className="key-form" onSubmit={(event) => void add(event)}>
        <label className="visually-hidden" htmlFor="word">New word</label>
        <input id="word" value={word} onChange={(event) => setWord(event.target.value)} placeholder="Supabase" maxLength={64} disabled={full} autoComplete="off" spellCheck={false} />
        <button type="submit" className="primary" disabled={!word.trim() || full}>Add</button>
      </form>
      {full && <p className="feedback">You have {MAX_WORDS} words, which is the most Voca can use. Remove one to add another.</p>}
      {state.developerVocabulary.length > 0
        ? <ul className="words">{state.developerVocabulary.map((item) => <li key={item}><span>{item}</span><button type="button" onClick={() => void window.voca.removeVocabularyTerm(item)} aria-label={`Remove ${item}`}>×</button></li>)}</ul>
        : <p className="empty">No words yet. Try a product name or someone's name that often comes out wrong.</p>}
    </>
  )
}

function KeysPage({ state }: { state: AppState }): React.JSX.Element {
  return (
    <>
      <h1>Keys</h1>
      <p className="lead">Saved securely on this Mac. Each key is only sent to its own service.</p>
      <KeyRow provider="groq" state={state.providers.groq} />
      <KeyRow provider="gemini" state={state.providers.gemini} />
    </>
  )
}

export function Settings({ state }: { state: AppState }): React.JSX.Element {
  const [page, setPage] = useState<Page>('dictation')
  const problem = findProblem(state)
  const { totalSuccessfulDictations: count, totalWordsGenerated: words } = state.stats
  return (
    <main className="settings">
      <aside>
        <div className="brand"><Vo mood={problem ? 'worried' : 'idle'} size={36} /><strong>Voca</strong></div>
        <nav aria-label="Settings">{PAGES.map(([id, name]) => <button type="button" key={id} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>{name}</button>)}</nav>
        <div className="side-status">
          <b className={problem ? 'is-bad' : ''}>{problem ? 'Needs your attention' : 'Everything works'}</b>
          <span>{count.toLocaleString()} {count === 1 ? 'dictation' : 'dictations'}, {words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
          <span>Version {state.appVersion}</span>
          {state.updateVersion && <button type="button" className="primary" onClick={() => void window.voca.openDownloadPage()}>Get version {state.updateVersion}</button>}
        </div>
      </aside>
      <section className="page" key={page}>
        {problem && !(page === 'keys' && !problem.action) && (
          <div className="problem" role="alert">
            <div><strong>{problem.title}</strong><small>{problem.help}</small></div>
            <button type="button" className="primary" onClick={problem.action ? problem.fix : () => setPage('keys')}>{problem.action || 'Open Keys'}</button>
          </div>
        )}
        {page === 'dictation' && <DictationPage state={state} />}
        {page === 'words' && <WordsPage state={state} />}
        {page === 'keys' && <KeysPage state={state} />}
      </section>
    </main>
  )
}
