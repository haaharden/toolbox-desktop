#!/usr/bin/env node
// Joint checkout only. Neither app needs the sibling repository to build.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderExerciseAward } from './exercise-award.mjs'

const desktop = resolve(import.meta.dirname, '..')
const mobile = resolve(desktop, '../mobile')
const todo = join(mobile, 'plugins/todo')
const source = join(desktop, 'contract')
const mirror = join(todo, 'contract')
const tiers = 'phone-usage-tiers.json'
const exercise = 'exercise-scoring.json'
const kotlin = join(todo, 'src/main/kotlin/com/self/phonetodo')

// Emit only validated numeric literals, known enum names and restricted IDs.
// Commit the output: Android builds remain independent of Node and of this checkout.
function renderDefaults(bytes) {
  const specs = JSON.parse(bytes.toString('utf8'))
  const metrics = ['unlocks_under', 'screen_minutes_under']
  const ids = new Set()
  let previousTime = 4 // manual seed rules sort first; both clients order by createdAt
  const lines = [
    '// Generated from contract/phone-usage-tiers.json by desktop/tools/workspace.mjs sync. Do not edit.',
    'package com.self.phonetodo.domain', '', 'import com.self.phonetodo.model.PhoneUsageMetric', '',
    'internal val usageTierDefaults = mapOf(',
  ]
  assert.deepEqual(Object.keys(specs).sort(), metrics.toSorted())
  for (const metric of metrics) {
    assert.deepEqual(Object.keys(specs[metric]).sort(), ['maxThreshold', 'step', 'tiers'])
    const { maxThreshold, step, tiers } = specs[metric]
    const valid = (value, max) => Number.isInteger(value) && value > 0 && value <= max
    assert(valid(maxThreshold, metric === 'unlocks_under' ? 10000 : 1440), `${metric}: invalid maxThreshold`)
    assert(valid(step, maxThreshold), `${metric}: invalid step`)
    assert(Array.isArray(tiers) && tiers.length, `${metric}: missing tiers`)
    lines.push(`    PhoneUsageMetric.${metric.toUpperCase()} to UsageTierDefaults(`,
      `        maxThreshold = ${maxThreshold}, step = ${step}, tiers = listOf(`)
    let previous = 0
    for (const tier of tiers) {
      assert.deepEqual(Object.keys(tier).sort(), ['createdAt', 'id', 'points', 'threshold'])
      const { id, createdAt, threshold, points } = tier
      assert(typeof id === 'string' && /^rule_usage_[a-z0-9_]+$/.test(id) && !ids.has(id), `Invalid/duplicate ID: ${id}`)
      assert(valid(createdAt, Number.MAX_SAFE_INTEGER) && createdAt > previousTime, `${id}: createdAt must increase`)
      assert(valid(threshold, maxThreshold) && threshold > previous, `${id}: thresholds must increase within bounds`)
      assert(valid(points, 10000), `${id}: invalid points`)
      lines.push(`            UsageTier("${id}", ${createdAt}L, ${threshold}, ${points}),`)
      ids.add(id)
      previousTime = createdAt
      previous = threshold
    }
    lines.push('        ),', '    ),')
  }
  return Buffer.from([...lines, ')', ''].join('\n'))
}

function renderExercise(bytes) {
  const spec = JSON.parse(bytes.toString('utf8'))
  // Safety envelope for the existing wire fields. Editors and decoders use the contract ranges.
  const fields = {
    dailyRateEnabled: null, dailyUnitMinutes: [1, 180], dailyUnitPoints: [0, 1000],
    anaerobicEnabled: null, anaerobicMinMinutes: [1, 300], anaerobicPoints: [0, 1000],
  }
  assert.deepEqual(Object.keys(spec).sort(), Object.keys(fields).sort())
  const lines = [
    '// Generated from contract/exercise-scoring.json by desktop/tools/workspace.mjs sync. Do not edit.',
    'package com.self.phonetodo.model', '', 'internal object ExerciseScoringDefaults {',
  ]
  for (const [key, bounds] of Object.entries(fields)) {
    const field = spec[key]
    if (!bounds) {
      assert(typeof field === 'boolean', `${key}: expected boolean`)
      lines.push(`    const val ${key} = ${field}`)
      continue
    }
    assert.deepEqual(Object.keys(field).sort(), ['default', 'max', 'min'])
    const { default: value, min, max } = field
    assert([min, value, max].every(Number.isInteger) &&
      bounds[0] <= min && min <= value && value <= max && max <= bounds[1], `${key}: invalid range or default`)
    lines.push(`    val ${key} = ExerciseSetting(${value}, ${min}..${max})`)
  }
  return Buffer.from([...lines, '}', ''].join('\n'))
}

function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1))
}

function check(sync) {
  // Render every output before touching the mirror, including on sync.
  const phoneBytes = readFileSync(join(source, tiers))
  const exerciseBytes = readFileSync(join(source, exercise))
  const generated = [
    [join(kotlin, 'domain/PhoneUsageDefaults.generated.kt'), renderDefaults(phoneBytes)],
    [join(kotlin, 'model/ExerciseScoringDefaults.generated.kt'), renderExercise(exerciseBytes)],
    [join(desktop, 'plugins/todo/src/contracts/exerciseAward.generated.ts'), renderExerciseAward(false)],
    [join(kotlin, 'domain/ExerciseAward.generated.kt'), renderExerciseAward(true)],
  ]
  if (sync) {
    // Deliberately not a directory copy: other contract edits need explicit review.
    for (const [path, content] of [[join(mirror, tiers), phoneBytes], [join(mirror, exercise), exerciseBytes], ...generated]) {
      if (existsSync(path) && readFileSync(path).equals(content)) continue
      writeFileSync(path, content)
      console.log('Updated', path)
    }
  }
  const paths = new Set([...files(source), ...files(mirror)])
  const drift = []
  for (const path of paths) {
    const a = join(source, path), b = join(mirror, path)
    if (!existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b))) drift.push(path)
  }
  for (const [path, content] of generated) {
    if (!existsSync(path) || !readFileSync(path).equals(content)) drift.push(path)
  }
  if (drift.length) throw new Error(`Contract or generated data mismatch:\n${drift.join('\n')}`)
  console.log(`OK: ${paths.size} matching contract files; generated files up to date`)
}

function run(cwd, command, env = {}) {
  console.log(`\n> ${command}`)
  execSync(command, { cwd, env: { ...process.env, ...env }, stdio: 'inherit', windowsHide: true })
}

const action = process.argv[2] ?? 'check'
if (!['check', 'sync', 'verify', 'interop'].includes(action) || process.argv.length > 3) {
  throw new Error('Usage: node tools/workspace.mjs [check|sync|verify|interop]')
}
check(action === 'sync')
if (action === 'verify') {
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : 'sh ./gradlew'
  run(mobile, `${gradle} --offline testDebugUnitTest :app:assembleDebug`)
  for (const cmd of ['npm run typecheck', 'npm test', 'npm run build', 'npm run test:electron']) {
    run(desktop, cmd, { TOOLBOX_INTEROP_MOBILE: '' })
  }
}
if (action === 'verify' || action === 'interop') {
  run(desktop, 'npm test -- tests/drive.test.ts -t "round trips desktop and Android"', {
    TOOLBOX_INTEROP_MOBILE: mobile, TOOLBOX_INTEROP_CLASSPATH: '',
  })
}
