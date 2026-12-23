import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CleanupPipeline, looksLikeCleanup } from '../src/main/cleanup-pipeline'
import { TranscriptionError, transcribeWithBackup } from '../src/main/groq-transcription-service'
import { GROQ_CLEAN_MODEL, GROQ_DEV_PROMPT_MODEL, GroqProcessingService, outputAllowance } from '../src/main/groq-processing-service'

const SPOKEN = 'um so can we move the the meeting to Friday'
const CLEAN = 'Can we move the meeting to Friday?'

function pipeline(replies: Record<string, string | Error>, hasGemini = true) {
  const calls: string[] = []
  const failed: string[] = []
  const reply = async (name: string): Promise<string> => {
    calls.push(name)
    const value = replies[name] ?? new Error('unexpected')
    if (value instanceof Error) throw value
    return value
  }
  return { calls, failed, run: new CleanupPipeline(
    { process: (model) => reply(model) }, { process: () => reply('gemini') }, () => hasGemini, (name) => failed.push(name)) }
}

test('cleanup uses one Groq model per mode and stops at the first good answer', async () => {
  const clean = pipeline({ [GROQ_CLEAN_MODEL]: CLEAN })
  assert.deepEqual(await clean.run.run(SPOKEN, 'clean', {}), { text: CLEAN, cleaned: true })
  assert.deepEqual(clean.calls, [GROQ_CLEAN_MODEL])
  const dev = pipeline({ [GROQ_DEV_PROMPT_MODEL]: 'Do it' })
  await dev.run.run(SPOKEN, 'dev-prompt', {})
  assert.deepEqual(dev.calls, [GROQ_DEV_PROMPT_MODEL])
})

test('cleanup falls back in order and finally returns the exact words', async () => {
  const down = new Error('down')
  const dev = pipeline({ [GROQ_DEV_PROMPT_MODEL]: down, [GROQ_CLEAN_MODEL]: down, gemini: 'Do it' })
  assert.deepEqual(await dev.run.run(SPOKEN, 'dev-prompt', {}), { text: 'Do it', cleaned: true })
  assert.deepEqual(dev.failed, [GROQ_DEV_PROMPT_MODEL, GROQ_CLEAN_MODEL])
  const none = pipeline({ [GROQ_CLEAN_MODEL]: down }, false)
  assert.deepEqual(await none.run.run(SPOKEN, 'clean', {}), { text: SPOKEN, cleaned: false })
  assert.deepEqual(none.calls, [GROQ_CLEAN_MODEL, GROQ_DEV_PROMPT_MODEL])
})

test('an answer or a gutted reply is not accepted as cleanup', async () => {
  const answered = pipeline({ [GROQ_CLEAN_MODEL]: 'word '.repeat(60), gemini: CLEAN })
  assert.deepEqual(await answered.run.run(SPOKEN, 'clean', {}), { text: CLEAN, cleaned: true })
  assert.equal(looksLikeCleanup('word '.repeat(40), 'word word'), false)
  assert.equal(looksLikeCleanup('yeah that works for me thanks', 'Yeah, that works for me, thanks.'), true)
})

test('cleanup stops trying when a newer recording starts or time runs out', async () => {
  const stale = pipeline({ gemini: CLEAN })
  await stale.run.run(SPOKEN, 'clean', {}, () => false)
  assert.deepEqual(stale.calls, [])
  let now = 0
  const calls: number[] = []
  const slow = new CleanupPipeline({ process: async (...args) => { calls.push(args[4]); now += 11_900; throw new Error('timeout') } },
    { process: async () => assert.fail('out of time') }, () => true, undefined, () => now)
  assert.equal((await slow.run(SPOKEN, 'clean', {})).cleaned, false)
  assert.deepEqual(calls, [5_000 + SPOKEN.length])
})

test('Groq cleanup sizes its request, rejects cut-short text and hides error bodies', async (t) => {
  let reply = new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: ` ${CLEAN} ` } }] }))
  const mock = t.mock.method(globalThis, 'fetch', async () => reply)
  const service = new GroqProcessingService(() => 'test-key')
  const go = () => service.process(GROQ_CLEAN_MODEL, SPOKEN, 'clean', { vocabulary: ['Voca'] }, 1_000)
  assert.equal(await go(), CLEAN)
  const body = JSON.parse((mock.mock.calls[0].arguments as unknown as [string, RequestInit])[1].body as string)
  assert.equal(body.max_completion_tokens, outputAllowance(SPOKEN))
  assert.ok(body.messages[1].content.includes('Voca'))
  assert.equal(outputAllowance('x'.repeat(100_000)), 8_192)
  reply = new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: 'Can we' } }] }))
  await assert.rejects(go(), /cut short/)
  reply = new Response(JSON.stringify({ error: { message: SPOKEN } }), { status: 429 })
  await assert.rejects(go(), (error: Error) => !error.message.includes(SPOKEN) && error.message.includes('429'))
})

test('transcription switches model once for limits and outages, never for a bad key', async () => {
  const attempt = async (failure: TranscriptionError, isCurrent = () => true) => {
    const models: Array<string | undefined> = []
    const result = await transcribeWithBackup({ transcribe: async ({ model }) => {
      models.push(model)
      if (models.length === 1) throw failure
      return 'words'
    } }, { audio: Buffer.from('x'), mimeType: 'audio/webm' }, isCurrent).catch((error) => error)
    return { result, models }
  }
  for (const failure of [new TranscriptionError('http', 429), new TranscriptionError('http', 503), new TranscriptionError('network')]) {
    assert.deepEqual(await attempt(failure), { result: 'words', models: [undefined, 'whisper-large-v3'] })
  }
  assert.equal((await attempt(new TranscriptionError('http', 401))).models.length, 1)
  assert.equal((await attempt(new TranscriptionError('network'), () => false)).models.length, 1)
})
