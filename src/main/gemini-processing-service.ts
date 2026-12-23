import { instructionFor, processingInput } from './cleanup-prompts'
import type { CleanupMode, ProcessingContext } from './cleanup-prompts'
import { MissingProviderKeyError } from './provider-errors'
import { performance } from 'node:perf_hooks'
import { timeRequest } from './request-timing'
import type { RequestTiming } from './request-timing'

export const GEMINI_MODEL = 'gemini-3.5-flash-lite'

const GENERATE_CONTENT_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`
const REQUEST_TIMEOUT_MS = 30_000

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: unknown
    content?: {
      parts?: Array<{ text?: unknown }>
    }
  }>
  error?: {
    message?: unknown
  }
}

function apiErrorMessage(response: GeminiResponse, status: number): string {
  const message = response.error?.message
  return typeof message === 'string' && message.length > 0
    ? `Gemini returned ${status}: ${message}`
    : `Gemini returned HTTP ${status}`
}

export class GeminiProcessingService {
  constructor(private readonly getApiKey: () => string | undefined) {}

  async process(
    text: string,
    mode: CleanupMode,
    context?: ProcessingContext,
    onTiming?: RequestTiming,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<string> {
    const preparedAt = performance.now()
    const apiKey = this.getApiKey()
    if (!apiKey) throw new MissingProviderKeyError('gemini')

    const body = JSON.stringify({
      systemInstruction: {
        parts: [{ text: instructionFor(mode) }]
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: processingInput(text, mode, context) }]
        }
      ],
      generationConfig: {
        maxOutputTokens: 2048
      }
    })
    onTiming?.('prepare', performance.now() - preparedAt)
    const response = await timeRequest('request', () => fetch(GENERATE_CONTENT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    }), onTiming)

    const result = (await timeRequest('decode', () => response.json().catch(() => ({})), onTiming)) as GeminiResponse

    if (!response.ok) {
      throw new Error(apiErrorMessage(result, response.status))
    }

    if (result.candidates?.[0]?.finishReason === 'MAX_TOKENS') throw new Error('Gemini was cut short')
    const output =
      result.candidates?.[0]?.content?.parts
        ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim() ?? ''

    if (!output) throw new Error('Gemini returned an empty response')
    return output
  }
}
