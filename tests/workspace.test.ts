import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { scratch } from './support'

async function scratchWorkspace() {
  // Exercise both sides without requiring a mobile checkout or touching either working tree.
  const root = await scratch()
  const cli = join(root, 'desktop/tools/workspace.mjs')
  const source = join(root, 'desktop/contract/phone-usage-tiers.json')
  const mobile = join(root, 'mobile/plugins/todo')
  const mirror = join(mobile, 'contract/phone-usage-tiers.json')
  const output = join(mobile, 'src/main/kotlin/com/self/phonetodo/domain/PhoneUsageDefaults.generated.kt')
  const scoring = join(dirname(source), 'exercise-scoring.json')
  const scoringMirror = join(dirname(mirror), 'exercise-scoring.json')
  const scoringOutput = join(mobile, 'src/main/kotlin/com/self/phonetodo/model/ExerciseScoringDefaults.generated.kt')
  const ruleTs = join(root, 'desktop/plugins/todo/src/contracts/exerciseAward.generated.ts')
  const ruleKt = join(dirname(output), 'ExerciseAward.generated.kt')
  const dot = join(root, 'desktop/skills/toolbox-dot/assets/preferences.txt')
  const dotMirror = join(mobile, 'src/main/assets/dot-preferences.txt')
  for (const file of [cli, source, mirror, output, scoringOutput, ruleTs, dot, dotMirror]) await mkdir(dirname(file), { recursive: true })
  await copyFile('skills/toolbox-dot/assets/preferences.txt', dot)
  await copyFile('tools/workspace.mjs', cli)
  await copyFile('tools/exercise-award.mjs', join(dirname(cli), 'exercise-award.mjs'))
  await copyFile('contract/phone-usage-tiers.json', source)
  await copyFile('contract/exercise-scoring.json', scoring)
  const run = (action: string) => spawnSync(process.execPath, [cli, action], { encoding: 'utf8', windowsHide: true })
  const sql = join(dirname(source), 'symptoms-sqlite.json')
  const sqlOutput = join(dirname(output), '../data/SymptomSql.generated.kt')
  await mkdir(dirname(sqlOutput), { recursive: true })
  await copyFile('contract/symptoms-sqlite.json', sql)
  const catalog = join(dirname(source), 'reward-catalog.json')
  await copyFile('contract/reward-catalog.json', catalog)
  const catalogMirror = join(dirname(mirror), 'reward-catalog.json')
  const catalogOutput = join(dirname(output), 'RewardCatalog.generated.kt')
  return { source, mirror, output, scoring, scoringMirror, scoringOutput, ruleTs, ruleKt, dot, dotMirror,
    catalog, catalogMirror, catalogOutput, sql, sqlOutput, run }
}

it('checks raw contract bytes and regenerates only declared outputs', async () => {
  const { source, mirror, output, scoring, scoringMirror, scoringOutput, ruleTs, ruleKt, dot, dotMirror, run } = await scratchWorkspace()
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  expect(run('check').status).toBe(0)
  expect(await readFile(dotMirror)).toEqual(await readFile(dot))
  await writeFile(dotMirror, 'stale')
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  for (const rule of [ruleTs, ruleKt]) {
    const originalRule = await readFile(rule, 'utf8')
    if (rule === ruleTs) expect(originalRule).toBe(await readFile('plugins/todo/src/contracts/exerciseAward.generated.ts', 'utf8'))
    await writeFile(rule, '// drift')
    expect(run('check').status).toBe(1)
    expect(run('sync').status).toBe(0)
    expect(await readFile(rule, 'utf8')).toBe(originalRule)
  }
  const bytes = await readFile(source, 'utf8')
  const kotlin = await readFile(output, 'utf8')
  expect(await readFile(mirror, 'utf8')).toBe(bytes)
  await writeFile(mirror, bytes.replaceAll('\n', '\r\n'))
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  await writeFile(output, kotlin + '// drift')
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  const config = JSON.parse(bytes)
  config.unlocks_under.tiers[0].points = 0
  await writeFile(source, JSON.stringify(config))
  expect(run('sync').stderr).toContain('invalid points')
  expect(await readFile(output, 'utf8')).toBe(kotlin)
  expect(await readFile(mirror, 'utf8')).toBe(bytes)
  config.unlocks_under.tiers[0].points = 37
  await writeFile(source, JSON.stringify(config))
  // A bad second input must not update even the valid first pair.
  const original = await readFile(scoring, 'utf8')
  const spec = JSON.parse(original)
  const generated = await readFile(scoringOutput, 'utf8')
  const invalid = [
    { ...spec, typo: 1 }, { ...spec, anaerobicEnabled: undefined }, { ...spec, dailyRateEnabled: 1 },
    ...[{ default: 2.5 }, { default: 181 }, { min: 0 }, { max: 181 }, { extra: true }, { min: undefined }]
      .map(change => ({ ...spec, dailyUnitMinutes: { ...spec.dailyUnitMinutes, ...change } })),
  ]
  for (const broken of invalid) {
    await writeFile(scoring, JSON.stringify(broken))
    expect(run('sync').status).toBe(1)
  }
  expect(await readFile(scoringOutput, 'utf8')).toBe(generated)
  expect(await readFile(scoringMirror, 'utf8')).toBe(original)
  expect(await readFile(output, 'utf8')).toBe(kotlin)
  expect(await readFile(mirror, 'utf8')).toBe(bytes)
  spec.dailyUnitMinutes.default = 17
  spec.anaerobicPoints.default = 0
  spec.dailyRateEnabled = false
  await writeFile(scoring, JSON.stringify(spec))
  expect(run('sync').status).toBe(0)
  expect(await readFile(output, 'utf8')).toContain(', 37),')
  expect(await readFile(scoringMirror, 'utf8')).toBe(JSON.stringify(spec))
  const changed = await readFile(scoringOutput, 'utf8')
  expect(changed).toContain('dailyUnitMinutes = ExerciseSetting(17, 1..180)')
  expect(changed).toContain('anaerobicPoints = ExerciseSetting(0, 0..1000)')
  expect(changed).toContain('dailyRateEnabled = false')
  expect(run('sync').stdout).not.toContain('Updated')
  await writeFile(scoringOutput, '// drift')
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  expect(await readFile(scoringOutput, 'utf8')).toBe(changed)
  const extra = join(dirname(mirror), 'mobile-only.md')
  await writeFile(extra, 'local changes')
  expect(run('sync').stderr).toContain('mobile-only.md')
  expect(await readFile(extra, 'utf8')).toBe('local changes')
})

it('checks the SQLite program before updating mirrors and detects stale Kotlin', async () => {
  const { run, sql, sqlOutput } = await scratchWorkspace()
  expect(run('sync').status).toBe(0)
  const bytes = await readFile(sql, 'utf8')
  const initial = await readFile(sqlOutput, 'utf8')
  const spec = JSON.parse(bytes)
  for (const insert of [spec.insert.replace('?', 'NULL'), spec.insert + '; SELECT 1']) {
    await writeFile(sql, JSON.stringify({ ...spec, insert }))
    expect(run('sync').status).toBe(1)
    expect(await readFile(sqlOutput, 'utf8')).toBe(initial)
  }
  await writeFile(sql, bytes)
  await writeFile(sqlOutput, '// stale')
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  expect(await readFile(sqlOutput, 'utf8')).toBe(initial)
})

it('checks reward seed identity, escaping, and Android order', async () => {
  const { catalog: source, catalogMirror: mirror, catalogOutput: kotlin, run } = await scratchWorkspace()
  expect(run('sync').status).toBe(0)
  const bytes = await readFile(source, 'utf8')
  const spec = JSON.parse(bytes)
  const generated = await readFile(kotlin, 'utf8')
  for (const patch of [{ id: spec.initial[0].id }, { createdAt: 1 }, { name: 'bad\nname' }, { cost: -1 }, { cost: 2 ** 31 },
    { durationMinutes: 0 }, { globalUnlock: false }, { extra: 1 }]) {
    const changed = structuredClone(spec)
    Object.assign(changed.additional[0], patch)
    await writeFile(source, JSON.stringify(changed))
    expect(run('sync').status).toBe(1)
  }
  expect(await readFile(mirror, 'utf8')).toBe(bytes)
  expect(await readFile(kotlin, 'utf8')).toBe(generated)
  spec.initial[0].name = '价格 "$5" / ${sample}'
  await writeFile(source, JSON.stringify(spec))
  expect(run('sync').status).toBe(0)
  const output = await readFile(kotlin, 'utf8')
  expect(output).toContain('价格 \\"\\$5\\" / \\${sample}')
  expect(output.indexOf('reward_interest_time')).toBeLessThan(output.indexOf('reward_short_video'))
  expect(await readFile(mirror, 'utf8')).toEqual(JSON.stringify(spec))
  await writeFile(kotlin, '// drift')
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  expect(await readFile(kotlin, 'utf8')).toBe(output)
})

it('previews the version bump and rejects inconsistent package metadata before writing', async () => {
  const root = await scratch()
  const cli = join(root, 'tools/bump-patch.mjs')
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true })
  const files = ['package.json', 'apps/host/package.json', 'packages/sdk/package.json', 'packages/ui/package.json',
    'plugins/todo/package.json', 'plugins/todo/plugin.json', 'package-lock.json']
  for (const file of [...files, 'tools/bump-patch.mjs']) {
    const dest = join(root, file)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(file, dest)
  }
  const snapshot = () => Promise.all(files.map(file => readFile(join(root, file), 'utf8')))
  const original = await snapshot()
  expect(run().status).toBe(0)
  expect(await snapshot()).toEqual(original)
  const manifest = join(root, 'plugins/todo/plugin.json')
  await writeFile(manifest, JSON.stringify({ version: '99.0.0' }, null, 2) + '\n')
  const inconsistent = await snapshot()
  expect(run('--write').stderr).toContain('Version mismatch')
  expect(await snapshot()).toEqual(inconsistent)
  await copyFile('plugins/todo/plugin.json', manifest)
  expect(run('--write').status).toBe(0)
  const changed = (await snapshot()).map(doc => JSON.parse(doc))
  expect(changed[0].version).not.toBe(JSON.parse(original[0]!).version)
  expect(changed.every(doc => doc.version === changed[0].version)).toBe(true)
  expect(run().status).toBe(0) // also validates the exact dependencies and all workspace lock entries
})
