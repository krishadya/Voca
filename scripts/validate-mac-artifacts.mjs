import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, lstatSync, readlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateMacApp } from './validate-mac.mjs'

export function validateMacArtifact(input) {
  const artifact = resolve(input)
  if (!artifact.endsWith('.dmg') && !artifact.endsWith('.zip')) throw new Error('Expected a .dmg or .zip artifact.')
  const scratch = mkdtempSync(join(tmpdir(), 'voca-signature-check-'))
  let mounted = false
  try {
    if (artifact.endsWith('.dmg')) {
      execFileSync('/usr/bin/hdiutil', ['verify', artifact], { stdio: 'inherit' })
      execFileSync('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', scratch, artifact], { stdio: 'inherit' })
      mounted = true
      const applications = join(scratch, 'Applications')
      if (!lstatSync(applications).isSymbolicLink() || readlinkSync(applications) !== '/Applications') {
        throw new Error('DMG must contain an Applications shortcut.')
      }
    } else {
      execFileSync('/usr/bin/ditto', ['-x', '-k', artifact, scratch], { stdio: 'inherit' })
    }
    const apps = readdirSync(scratch).filter((name) => name.endsWith('.app'))
    if (apps.length !== 1) throw new Error('Expected exactly one app in artifact.')
    validateMacApp(join(scratch, apps[0]))
    console.info(`[signature] Artifact PASS: ${artifact}`)
  } finally {
    if (mounted) execFileSync('/usr/bin/hdiutil', ['detach', scratch], { stdio: 'inherit' })
    // Only our fresh scratch directory; never an input artifact or installed app.
    rmSync(scratch, { recursive: true, force: true })
  }
}

export default function afterAllArtifactBuild(context) {
  if (process.platform !== 'darwin') return []
  for (const artifact of context.artifactPaths) {
    if (artifact.endsWith('.dmg') || artifact.endsWith('.zip')) validateMacArtifact(artifact)
  }
  return []
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Usage: node scripts/validate-mac-artifacts.mjs /path/to/Voca.dmg')
  validateMacArtifact(process.argv[2])
}
