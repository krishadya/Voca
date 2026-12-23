/** How sure Voca is that someone spoke. `unknown` means the check could not run. */
export type VoiceEvidence = 'none' | 'weak' | 'clear' | 'unknown'

const SILENT_RMS = 0.002
const VOICE_RMS = 0.008
const VOICE_OVER_NOISE = 3
const MIN_RUN_MS = 80 // Shorter bursts are key clicks.
const CLEAR_VOICE_MS = 200
const MIN_FRAMES = 5

/** Judges a recording from the loudness of its short frames. */
export function judgeVoice(frames: readonly number[], frameMs: number): VoiceEvidence {
  if (frames.length === 0 || !(frameMs > 0)) return 'unknown'
  if (frames.length >= MIN_FRAMES && frames.every((rms) => rms < SILENT_RMS)) return 'none'
  const sorted = [...frames].sort((a, b) => a - b)
  const noise = sorted[Math.floor(sorted.length * 0.1)]!
  // Someone talking the whole time has no quiet frames, so cap the noise estimate.
  const threshold = Math.max(VOICE_RMS, Math.min(noise, 0.01) * VOICE_OVER_NOISE)
  let voicedMs = 0
  let runMs = 0
  for (const rms of [...frames, 0]) {
    if (rms >= threshold) { runMs += frameMs; continue }
    if (runMs >= MIN_RUN_MS) voicedMs += runMs
    runMs = 0
  }
  return voicedMs >= CLEAR_VOICE_MS ? 'clear' : 'weak'
}

const words = (text: string): string[] =>
  text.toLocaleLowerCase('en-US').replace(/[’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []

/** What the transcription model writes when there is nothing to hear. */
const PHANTOMS = new Set([
  'you', 'thank you', 'thank you very much', 'thank you so much', 'thanks', 'thank you for watching',
  'thanks for watching', 'thank you for listening', 'please subscribe', 'bye', 'bye bye', 'okay', 'ok',
  'so', 'oh', 'the', 'uh', 'um', 'hmm', 'mm'
])

/** True when the transcript was made up rather than spoken. */
export function isPhantom(transcript: string, voice: VoiceEvidence, vocabulary: readonly string[] = []): boolean {
  const spoken = words(transcript)
  if (spoken.length === 0) return true
  if (voice !== 'weak' && voice !== 'none') return false
  if (PHANTOMS.has(spoken.join(' '))) return true
  // The model can also echo the spelling hints it was given.
  const hints = new Set(words(`preferred spellings for technical terms ${vocabulary.join(' ')}`))
  return spoken.every((word) => hints.has(word))
}
