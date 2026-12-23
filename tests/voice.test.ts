import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPhantom, judgeVoice } from '../src/shared/voice-check'

const FRAME_MS = 43
const frames = (count: number, rms: number): number[] => Array(count).fill(rms)

test('silence, noise and key clicks are not mistaken for a voice', () => {
  assert.equal(judgeVoice(frames(40, 0.0005), FRAME_MS), 'none')
  assert.equal(judgeVoice(frames(40, 0.005), FRAME_MS), 'weak')
  assert.equal(judgeVoice([...frames(10, 0.001), 0.2, ...frames(10, 0.001), 0.2, ...frames(5, 0.001)], FRAME_MS), 'weak')
  assert.equal(judgeVoice([], FRAME_MS), 'unknown')
})

test('normal, quiet and nonstop speech all count as a voice', () => {
  assert.equal(judgeVoice([...frames(8, 0.001), ...frames(9, 0.06), ...frames(6, 0.001)], FRAME_MS), 'clear')
  assert.equal(judgeVoice([...frames(8, 0.001), ...frames(9, 0.012), ...frames(6, 0.001)], FRAME_MS), 'clear')
  assert.equal(judgeVoice(frames(40, 0.08), FRAME_MS), 'clear')
})

test('made-up words are dropped, but the same words really spoken are kept', () => {
  assert.equal(isPhantom(' Thank you.', 'weak'), true)
  assert.equal(isPhantom(' .', 'clear'), true)
  assert.equal(isPhantom('Supabase, TypeScript.', 'weak', ['Supabase', 'TypeScript']), true)
  assert.equal(isPhantom('Thank you.', 'clear'), false)
  assert.equal(isPhantom('Thank you.', 'unknown'), false)
  assert.equal(isPhantom('Call me back later', 'weak'), false)
})
