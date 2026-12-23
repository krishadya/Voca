import assert from 'node:assert/strict'
import { test } from 'node:test'
import { globalShortcut } from 'electron'
import { DEFAULT_HOTKEY, F8_HOTKEY } from '../src/shared/hotkey'
import { cancelAccelerators, CancelKey } from '../src/main/cancel-key'
import { findUpdate, isNewer } from '../src/main/update-check'

test('Esc also works while the talk keys are held, but never takes Force Quit', () => {
  assert.deepEqual(cancelAccelerators(DEFAULT_HOTKEY), ['Escape', 'Control+Escape'])
  assert.deepEqual(cancelAccelerators(F8_HOTKEY), ['Escape'])
  assert.deepEqual(cancelAccelerators({ key: 'V', modifiers: ['Command', 'Option'] }), ['Escape'])
})

test('Esc is claimed once while busy and fully released afterwards', (t) => {
  const registered: string[] = []
  const released: string[] = []
  t.mock.method(globalShortcut, 'register', (key: string) => { registered.push(key); return true })
  t.mock.method(globalShortcut, 'unregister', (key: string) => { released.push(key) })
  let watching = 0
  let cancelled = 0
  let press = (): void => {}
  const key = new CancelKey(() => { cancelled += 1 }, (onEscape) => { watching += 1; press = onEscape; return () => { watching -= 1 } })
  key.update(true, DEFAULT_HOTKEY)
  key.update(true, DEFAULT_HOTKEY)
  assert.equal(watching, 1)
  press()
  assert.equal(cancelled, 1)
  key.update(false, F8_HOTKEY)
  key.update(false, F8_HOTKEY)
  assert.deepEqual(registered, ['Escape', 'Control+Escape'])
  assert.deepEqual(released, registered)
  assert.equal(watching, 0)
})

test('Esc still works through the helper when macOS refuses the shortcut', (t) => {
  t.mock.method(globalShortcut, 'register', () => false)
  let stopped = 0
  const key = new CancelKey(() => {}, () => () => { stopped += 1 })
  key.update(true, DEFAULT_HOTKEY)
  key.update(false, DEFAULT_HOTKEY)
  assert.equal(stopped, 1)
})

test('only a newer public version is offered, and failures stay quiet', async (t) => {
  assert.equal(isNewer('v0.2.0', '0.1.5'), true)
  assert.equal(isNewer('v0.10.0', '0.9.9'), true)
  assert.equal(isNewer('v0.2.0', '0.2.0'), false)
  assert.equal(isNewer('v0.1.9', '0.2.0'), false)
  assert.equal(isNewer('nightly', '0.2.0'), false)
  let reply = async (): Promise<Response> => new Response(JSON.stringify({ tag_name: 'v0.3.0' }))
  t.mock.method(globalThis, 'fetch', () => reply())
  assert.equal(await findUpdate('0.2.0'), '0.3.0')
  assert.equal(await findUpdate('0.3.0'), null)
  reply = async () => { throw new Error('offline') }
  assert.equal(await findUpdate('0.2.0'), null)
  reply = async () => new Response('{}', { status: 403 })
  assert.equal(await findUpdate('0.2.0'), null)
})
