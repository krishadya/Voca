import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, openSync, readSync, closeSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

// Public SHA-1 of the "Voca Release Signing" certificate. macOS ties Accessibility
// grants to it: a build signed with anything else resets permissions for every user.
const SIGNING_CERTIFICATE = '022f449fdefaacda21996b7cd842c0c928381c6f'
const MACH_MAGIC = new Set(['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca'])

function isMachO(path) {
  const fd = openSync(path, 'r')
  try {
    const magic = Buffer.alloc(4)
    return readSync(fd, magic, 0, 4, 0) === 4 && MACH_MAGIC.has(magic.toString('hex'))
  } finally { closeSync(fd) }
}

function codesign(args, path) {
  try {
    return execFileSync('/usr/bin/codesign', [...args, path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    throw new Error(`Signature validation failed: ${path}\n${error.stderr ?? error.message}`)
  }
}

export function validateMacApp(input) {
  if (process.platform !== 'darwin') throw new Error('macOS signature validation requires macOS.')
  const app = resolve(input)
  if (!app.endsWith('.app')) throw new Error('Expected an explicit .app path.')
  const contents = join(app, 'Contents')
  for (const required of ['Info.plist', '_CodeSignature/CodeResources', 'Resources/voca-fn-control']) {
    if (!existsSync(join(contents, required))) throw new Error(`Missing bundle component: ${join(contents, required)}`)
  }
  // Root seal plus nested bundle validation. Never signs/repairs the input.
  codesign(['--verify', '--deep', '--strict', '--all-architectures', '--verbose=2'], app)
  const bundleId = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(contents, 'Info.plist')], { encoding: 'utf8' }).trim()
  // Fails for ad-hoc builds, whose identity changes with every build.
  codesign(['--verify', '--strict', `-R=identifier "${bundleId}" and certificate leaf = H"${SIGNING_CERTIFICATE}"`], app)
  const requirement = codesign(['--display', '-r-'], app)
  if (!requirement.includes(SIGNING_CERTIFICATE)) throw new Error(`Designated requirement is not tied to the signing certificate: ${requirement}`)
  let binaries = 0
  let nativeAddons = 0
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) continue // real framework Versions directories are visited
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && isMachO(path)) {
        // --deep alone can miss code stored as Resources (the Fn helper/.node).
        codesign(['--verify', '--strict', '--all-architectures', '--verbose=2'], path)
        binaries++
        if (path.endsWith('.node')) nativeAddons++
        console.info(`[signature] valid: ${relative(app, path)}`)
      }
    }
  }
  walk(contents)
  if (nativeAddons === 0) throw new Error('No signed Mach-O native addon found in Voca.app.')
  const entitlements = codesign(['--display', '--entitlements', ':-'], app)
  for (const key of ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.disable-library-validation', 'com.apple.security.device.audio-input']) {
    if (!new RegExp(`<key>${key.replaceAll('.', '\\.')}</key>\\s*<true\\s*/>`).test(entitlements)) {
      throw new Error(`Missing required entitlement: ${key}`)
    }
  }
  console.info(`[signature] PASS: ${app} (${binaries} Mach-O files, ${nativeAddons} native addons; all architectures)`)
  console.info('[signature] Integrity only: this does not establish Developer ID trust or Apple notarization.')
}

// electron-builder calls this before producing distributables.
export default function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  validateMacApp(join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Usage: npm run validate:mac -- /path/to/Voca.app')
  validateMacApp(process.argv[2])
}
