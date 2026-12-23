// "Voca Test": same code and signing as Voca, but its own bundle ID, data folder,
// Keychain item and macOS permissions, so it cannot disturb an installed Voca.
const { build } = require('../../package.json')

const version = process.env.VOCA_TEST_VERSION ?? '0.0.1'

module.exports = {
  ...build,
  appId: 'com.voca.desktop.test',
  productName: 'Voca Test',
  directories: { ...build.directories, output: `release/voca-test/${version}` },
  files: [...build.files, 'scripts/test-build/main.cjs'],
  extraMetadata: { version, name: 'voca-test', productName: 'Voca Test', main: 'scripts/test-build/main.cjs' }
}
