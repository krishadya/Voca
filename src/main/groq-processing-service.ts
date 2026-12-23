import { performance } from 'node:perf_hooks'
import { instructionFor, processingInput } from './cleanup-prompts'
import type { CleanupMode, ProcessingContext } from './cleanup-prompts'
import { MissingProviderKeyError } from './provider-errors'
import { timeRequest } from './request-timing'
import type { RequestTiming } from './request-timing'

const CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions'

export const GROQ_CLEAN_MODEL = 'openai/gpt-oss-120b'
export const GROQ_DEV_PROMPT_MODEL = 'qwen/qwen3.8-27b'

/** Both models can think before answering, which cleanup does not need. */
const REASONING_EFFORT: Record<string, string> = {
  [GROQ_CLEAN_MODEL]: 'low',
  [GROQ_DEV_PROMPT_MODEL]: 'none'
}

interface GroqChatResponse {
  choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>
}

/** Groq counts the whole allowance against the per-minute limit, so ask for what the text needs. */
export function outputAllowance(text: string): number {
  return Math.min(8_192, 700 + Math.ceil(text.length / 2))
}

export class GroqProcessingService {
  constructor(private readonly getApiKey: () => string | undefined) {}

  async process(
    model: string, text: string, mode: CleanupMode, context: ProcessingContext,
    timeoutMs: number, onTiming?: RequestTiming
  ): Promise<string> {
    const preparedAt = performance.now()
    const apiKey = this.getApiKey()
    if (!apiKey) throw new MissingProviderKeyError('groq')
    const body = JSON.stringify({
      model,
      temperature: 0.2,
      max_completion_tokens: outputAllowance(text),
      reasoning_effort: REASONING_EFFORT[model],
      messages: [
        { role: 'system', content: instructionFor(mode) },
        { role: 'user', content: processingInput(text, mode, context) }
      ]
    })
    onTiming?.('prepare', performance.now() - preparedAt)
    const response = await timeRequest('request', () => fetch(CHAT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    }), onTiming)
    // Never surface the response body: it can contain what the user said.
    if (!response.ok) throw new Error(`Groq cleanup returned HTTP ${response.status}`)
    const result = (await timeRequest('decode', () => response.json().catch(() => ({})), onTiming)) as GroqChatResponse
    const choice = result.choices?.[0]
    if (choice?.finish_reason === 'length') throw new Error('Groq cleanup was cut short')
    const output = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : ''
    if (!output) throw new Error('Groq cleanup returned an empty response')
    return output
  }
}
