#!/usr/bin/env node
// No npm install, builds, commits, tags or uploads. Verify the complete set before writing.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const write = process.argv[2] === '--write'
assert(process.argv.length === 2 || (write && process.argv.length === 3), 'Usage: node tools/bump-patch.mjs [--write]')
const files = new Map()
function open(path) {
  const file = resolve(import.meta.dirname, '..', path)
  const original = readFileSync(file, 'utf8')
  const data = JSON.parse(original)
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const serialize = () => (JSON.stringify(data, null, 2) + '\n').replaceAll('\n', eol)
  assert(serialize() === original, `Unexpected formatting: ${path}; refusing to reformat`)
  files.set(file, serialize)
  return data
}

const lock = open('package-lock.json')
const current = lock.version
assert.match(current, /^\d+\.\d+\.\d{1,3}$/)
const [major, minor, patch] = current.split('.').map(Number)
const next = patch === 999 ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`
const sdk = '@toolbox/sdk', ui = '@toolbox/ui', todo = '@toolbox/plugin-todo'
function bump(pkg, id, field, deps = []) {
  assert.equal(pkg.version, current, `Version mismatch: ${id}`)
  pkg.version = next
  for (const dep of deps) {
    assert.equal(pkg[field]?.[dep], current, `Version mismatch: ${id} → ${dep}`)
    pkg[field][dep] = next
  }
}
for (const [dir, field, deps] of [
  ['', null, []], ['apps/host', 'devDependencies', [sdk, ui, todo]],
  ['packages/sdk', null, []], ['packages/ui', null, []], ['plugins/todo', 'dependencies', [sdk, ui]],
]) {
  const file = dir ? `${dir}/package.json` : 'package.json'
  bump(open(file), file, field, deps)
  bump(lock.packages[dir], `lock:${dir}`, field, deps)
}
bump(open('plugins/todo/plugin.json'), 'plugin.json')
lock.version = next
console.log(`Desktop ${current} → ${next} (${files.size} files)${write ? '' : ' — preview; use --write after verification'}`)
if (write) for (const [file, serialize] of files) writeFileSync(file, serialize())
