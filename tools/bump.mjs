// Run only after verify. Refuse partial/accidental double bumps on a dirty checkout.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const write = process.argv[2] === '--write'
assert(process.argv.length === 2 || (write && process.argv.length === 3), 'Usage: node tools/bump.mjs [--write]')
const file = join(root, 'mobile/build.gradle.kts')
const input = readFileSync(file, 'utf8')
const code = [...input.matchAll(/^extra\["toolboxVersionCode"\] = ([1-9]\d*)$/gm)]
const name = [...input.matchAll(/^extra\["toolboxVersionName"\] = "(\d+)\.(\d+)\.(\d{1,3})"$/gm)]
assert(code.length === 1 && name.length === 1, 'Check Android version declarations')
const number = Number(code[0][1]) + 1
assert(number <= 2100000000)
const [, major, minor, last] = name[0]
const version = Number(last) === 999 ? major + '.' + (Number(minor) + 1) + '.0' : major + '.' + minor + '.' + (Number(last) + 1)
const next = input.replace(code[0][0], 'extra["toolboxVersionCode"] = ' + number)
  .replace(name[0][0], 'extra["toolboxVersionName"] = "' + version + '"')
const desktop = join(root, 'desktop/tools/bump-patch.mjs')
if (write) {
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert(!dirty.trim(), 'Commit verified changes first; inspect any incomplete bump')
}
execFileSync(process.execPath, [desktop, ...process.argv.slice(2)], { windowsHide: true, stdio: 'inherit' })
console.log('Android ' + [major, minor, last].join('.') + ' → ' + version + ', code ' + number + (write ? '' : ' — preview'))
if (write) writeFileSync(file, next)
