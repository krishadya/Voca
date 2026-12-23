import type { CleanupMode, ProcessingContext } from './cleanup-prompts'
import type { GeminiProcessingService } from './gemini-processing-service'
import { GROQ_CLEAN_MODEL, GROQ_DEV_PROMPT_MODEL } from './groq-processing-service'
import type { GroqProcessingService } from './groq-processing-service'
import type { RequestTiming } from './request-timing'

const ATTEMPT_MS = 5_000
const TOTAL_MS = 12_000
const MIN_ATTEMPT_MS = 1_000

const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length

/** Catches a model that answered the dictation or dropped most of it. */
export function looksLikeCleanup(spoken: string, output: string): boolean {
  const before = countWords(spoken)
  const after = countWords(output)
  return after <= before * 1.5 + 12 && (before < 12 || after >= before * 0.25)
}

export interface CleanupResult {
  text: string
  /** False when every service failed and `text` is exactly what was transcribed. */
  cleaned: boolean
}

/** Tries each cleanup service in turn. It never throws, so words are never lost. */
export class CleanupPipeline {
  constructor(
    private readonly groq: Pick<GroqProcessingService, 'process'>,
    private readonly gemini: Pick<GeminiProcessingService, 'process'>,
    private readonly hasGemini: () => boolean,
    private readonly onFailure: (service: string) => void = () => {},
    private readonly now: () => number = () => performance.now()
  ) {}

  async run(
    spoken: string, mode: CleanupMode, context: ProcessingContext,
    isCurrent: () => boolean = () => true, onTiming?: RequestTiming
  ): Promise<CleanupResult> {
    const startedAt = this.now()
    // Long dictations take longer to write out again.
    const extraMs = spoken.length
    const models = mode === 'clean' ? [GROQ_CLEAN_MODEL, GROQ_DEV_PROMPT_MODEL] : [GROQ_DEV_PROMPT_MODEL, GROQ_CLEAN_MODEL]
    const attempts = [
      ...models.map((model) => ({
        name: model,
        run: (ms: number) => this.groq.process(model, spoken, mode, context, ms, onTiming)
      })),
      ...(this.hasGemini()
        ? [{ name: 'gemini', run: (ms: number) => this.gemini.process(spoken, mode, context, onTiming, ms) }]
        : [])
    ]
    for (const { name, run } of attempts) {
      const left = TOTAL_MS + extraMs - (this.now() - startedAt)
      if (left < MIN_ATTEMPT_MS || !isCurrent()) break
      try {
        const text = await run(Math.min(left, ATTEMPT_MS + extraMs))
        if (mode !== 'clean' || looksLikeCleanup(spoken, text)) return { text, cleaned: true }
      } catch { /* The next service gets a turn. */ }
      this.onFailure(name)
    }
    return { text: spoken, cleaned: false }
  }
}
