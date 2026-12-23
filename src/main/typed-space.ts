import { execFile } from 'node:child_process'

const CHECK_TIMEOUT_MS = 800

/** Asks the native helper whether the field dropped the space that ended the paste. */
export function spaceWasStripped(helperPath: string, text: string): Promise<boolean> {
  if (process.platform !== 'darwin' || !text) return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile(helperPath, ['--space-missing-after', String(text.charCodeAt(text.length - 1))],
      { encoding: 'utf8', timeout: CHECK_TIMEOUT_MS }, (error, output) => resolve(!error && output.trim() === 'yes'))
  })
}
