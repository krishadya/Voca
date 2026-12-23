import { useState } from 'react'
import type { ProviderConnectionState, ProviderId } from '../../shared/ipc'

const COPY: Record<ProviderId, { name: string; detail: string }> = {
  groq: { name: 'Groq', detail: 'Turns your voice into clean text' },
  gemini: { name: 'Gemini', detail: 'Optional backup if Groq is busy' }
}

/** Saving a key also checks it, so there is one step instead of two. */
export function KeyRow({ provider, state, setup = false }: { provider: ProviderId; state: ProviderConnectionState; setup?: boolean }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const { name, detail } = COPY[provider]
  const connected = state.status === 'connected'
  const open = editing || (setup && !connected)

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!key.trim() || busy) return
    setBusy(true)
    setFeedback('')
    try {
      const saved = await window.voca.setProviderKey(provider, key)
      if (!saved.success) return setFeedback(saved.message)
      setKey('')
      const checked = await window.voca.validateProvider(provider)
      if (checked.state.status === 'invalid') {
        setEditing(true)
        setFeedback(`${name} didn't accept that key. Copy it again and paste the whole thing.`)
      } else {
        setEditing(false)
        setFeedback(checked.success ? '' : `Saved. ${checked.message}`)
      }
    } finally { setBusy(false) }
  }

  const remove = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await window.voca.removeProviderKey(provider)
      setEditing(false)
      setFeedback(result.message)
    } finally { setBusy(false) }
  }

  return (
    <div className={`row-block key-row ${connected ? 'is-connected' : ''}`}>
      <div className="row">
        <div><strong>{name}</strong><small>{detail}</small></div>
        <span className={`key-status status-${state.status}`}>{connected ? '✓ Connected' : state.status === 'invalid' ? 'Not accepted' : setup ? '' : 'Not added'}</span>
        {!open && <button type="button" onClick={() => { setEditing(true); setFeedback('') }} disabled={busy}>{connected ? 'Change' : 'Add key'}</button>}
        {open && <button type="button" className="quiet" onClick={() => void window.voca.openProviderKeyPage(provider)}>Get a free key</button>}
      </div>
      {open && (
        <form className="key-form" onSubmit={(event) => void save(event)}>
          <label className="visually-hidden" htmlFor={`${provider}-key`}>{name} key</label>
          <input id={`${provider}-key`} type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={`Paste your ${name} key`} autoComplete="off" spellCheck={false} />
          <button type="submit" className="primary" disabled={busy || !key.trim()}>{busy ? 'Checking' : 'Save'}</button>
          {editing && <button type="button" onClick={() => { setEditing(false); setKey(''); setFeedback('') }}>Cancel</button>}
          {editing && !setup && state.source === 'secure-store' && <button type="button" className="danger" onClick={() => void remove()} disabled={busy}>Remove</button>}
        </form>
      )}
      {feedback && <p className="feedback" role="status">{feedback}</p>}
    </div>
  )
}
