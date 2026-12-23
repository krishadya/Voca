import test from 'node:test'
import assert from 'node:assert/strict'
import { hoverZone, NotchHover, parseNotches } from '../src/main/notch-geometry'
import { planSound } from '../src/renderer/src/sounds'
import { levelFromRms } from '../src/renderer/src/audio-level'

const bounds = { x: 0, y: 0, width: 1920, height: 1243 }
const zones = [hoverZone(1, bounds, { width: 208, height: 37 }), hoverZone(2, { ...bounds, x: 1920 })]
const notch = { x: 960, y: 10 }
const away = { x: 400, y: 600 }

test('notch sizes are read per display; displays without a notch and bad output are ignored', () => {
  const found = parseNotches(JSON.stringify([
    { id: 1, top: 37, width: 208, full: 1920 }, { id: 2, top: 0, width: 2560, full: 2560 }, { id: 'x' }, null]))
  assert.deepEqual([...found], [[1, { width: 208, height: 37 }]])
  assert.equal(parseNotches('not json').size, 0)
  assert.equal(parseNotches('{}').size, 0)
})

test('hover zone covers the notch or the resting pill on the right display', () => {
  assert.deepEqual(zones[0]!.zone, { x: 856, y: 0, width: 208, height: 37 })
  assert.deepEqual(zones[1]!.zone, { x: 2835, y: 0, width: 90, height: 24 })
})

test('panel opens after a short rest on the notch, not when the cursor passes through', () => {
  const hover = new NotchHover()
  assert.equal(hover.update(notch, zones, true, 0), null)
  assert.equal(hover.update(away, zones, true, 100), null)
  assert.equal(hover.update(notch, zones, true, 200), null)
  assert.equal(hover.update(notch, zones, true, 330), 'open')
  assert.equal(hover.openOn, 1)
  assert.equal(hover.update(notch, zones, true, 430), null)
})

test('panel stays open inside, tolerates a brief exit, then closes once', () => {
  const hover = new NotchHover()
  hover.update(notch, zones, true, 0)
  hover.update(notch, zones, true, 130)
  assert.equal(hover.update({ x: 800, y: 250 }, zones, true, 200), null)
  assert.equal(hover.update(away, zones, true, 300), null)
  assert.equal(hover.update({ x: 800, y: 250 }, zones, true, 400), null)
  assert.equal(hover.update(away, zones, true, 500), null)
  assert.equal(hover.update(away, zones, true, 800), 'close')
  assert.equal(hover.update(away, zones, true, 900), null)
})

test('recording, sleep, or setup closes the panel and keeps it closed', () => {
  const hover = new NotchHover()
  hover.update(notch, zones, true, 0)
  hover.update(notch, zones, true, 130)
  assert.equal(hover.update(notch, zones, false, 200), 'close')
  assert.equal(hover.update(notch, zones, false, 600), null)
  assert.equal(hover.openOn, null)
})

test('each stage has one sound and the switch silences all of them', () => {
  const at = (overlayPhase: 'hidden' | 'listening' | 'transcribing' | 'processing' | 'transcript' | 'pasted' | 'copied' | 'error',
    notchPanelOpen = false, soundsEnabled = true) => ({ overlayPhase, notchPanelOpen, soundsEnabled })
  assert.deepEqual(planSound(at('hidden'), at('listening')), { cue: 'start', thinking: false })
  assert.deepEqual(planSound(at('listening'), at('transcribing')), { cue: 'stop', thinking: true })
  assert.deepEqual(planSound(at('transcribing'), at('processing')), { cue: null, thinking: true })
  assert.deepEqual(planSound(at('processing'), at('transcript')), { cue: null, thinking: false })
  assert.deepEqual(planSound(at('transcript'), at('pasted')), { cue: 'done', thinking: false })
  assert.deepEqual(planSound(at('pasted'), at('pasted')), { cue: null, thinking: false })
  assert.deepEqual(planSound(at('processing'), at('error')), { cue: 'error', thinking: false })
  assert.deepEqual(planSound(at('hidden'), at('hidden', true)), { cue: 'open', thinking: false })
  assert.deepEqual(planSound(at('listening'), at('hidden')), { cue: null, thinking: false })
  assert.deepEqual(planSound(at('listening', false, false), at('transcribing', false, false)), { cue: null, thinking: false })
})

test('waveform level is silent for silence and bounded for loud input', () => {
  assert.equal(levelFromRms(0), 0)
  assert.equal(levelFromRms(Number.NaN), 0)
  assert.equal(levelFromRms(1), 1)
  assert.ok(levelFromRms(0.03) > 0.4 && levelFromRms(0.03) < 0.8)
})
