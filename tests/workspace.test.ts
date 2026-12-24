import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { scratch } from './support'

it('checks raw contract bytes and only regenerates validated tier data', async () => {
  // Exercise both sides without requiring a mobile checkout or touching either working tree.
  const root = await scratch()
  const cli = join(root, 'desktop/tools/workspace.mjs')
  const source = join(root, 'desktop/contract/phone-usage-tiers.json')
  const mobile = join(root, 'mobile/plugins/todo')
  const mirror = join(mobile, 'contract/phone-usage-tiers.json')
  const output = join(mobile, 'src/main/kotlin/com/self/phonetodo/domain/PhoneUsageDefaults.generated.kt')
  for (const file of [cli, source, mirror, output]) await mkdir(dirname(file), { recursive: true })
  await copyFile('tools/workspace.mjs', cli)
  await copyFile('contract/phone-usage-tiers.json', source)
  const run = (action: string) => spawnSync(process.execPath, [cli, action], { encoding: 'utf8', windowsHide: true })
  expect(run('check').status).toBe(1)
  expect(run('sync').status).toBe(0)
  expect(run('check').status).toBe(0)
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
  expect(run('sync').status).toBe(0)
  expect(await readFile(output, 'utf8')).toContain(', 37),')
  const extra = join(dirname(mirror), 'mobile-only.md')
  await writeFile(extra, 'local changes')
  expect(run('sync').stderr).toContain('mobile-only.md')
  expect(await readFile(extra, 'utf8')).toBe('local changes')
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
