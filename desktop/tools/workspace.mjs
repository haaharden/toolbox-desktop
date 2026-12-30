#!/usr/bin/env node
// Joint checkout only. Neither app needs the sibling repository to build.
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const desktop = resolve(import.meta.dirname, '..')
const mobile = resolve(desktop, '../mobile')

function check() {
  for (const doc of ['contract/workspace-v2.md', 'contract/drive/sync-contract.md']) {
    if (!existsSync(join(desktop, doc))) throw new Error('Missing contract doc: ' + doc)
  }
  console.log('OK: workspace-v2 contracts intact')
}

function run(cwd, command, env = {}) {
  console.log(`\n> ${command}`)
  execSync(command, { cwd, env: { ...process.env, ...env }, stdio: 'inherit', windowsHide: true })
}

const action = process.argv[2] ?? 'check'
if (!['check', 'sync', 'verify', 'interop'].includes(action) || process.argv.length > 3) {
  throw new Error('Usage: node tools/workspace.mjs [check|sync|verify|interop]')
}
check()
if (action === 'verify') {
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : 'sh ./gradlew'
  run(mobile, `${gradle} --no-daemon --offline testDebugUnitTest :app:assembleDebug`)
  for (const cmd of ['npm run typecheck', 'npm test', 'npm run build', 'npm run test:electron']) {
    run(desktop, cmd, { TOOLBOX_INTEROP_MOBILE: '', TOOLBOX_SKIP_NATIVE_PROBE: '1' })
  }
}
if (action === 'verify' || action === 'interop') {
  run(desktop, 'npm test -- tests/drive.test.ts -t "round trips desktop and Android"', {
    TOOLBOX_INTEROP_MOBILE: mobile, TOOLBOX_INTEROP_CLASSPATH: '',
  })
}
