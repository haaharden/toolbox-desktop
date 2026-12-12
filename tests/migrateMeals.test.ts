import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { builtinPlugins } from '../apps/host/src/main/registry'
import { MealStore } from '../plugins/todo/src/meals/main'
import { scratch } from './support'

async function upgrade() {
  const root = await scratch()
  const source = join(root, 'plugins', 'meals', 'data')
  const dataDir = join(root, 'plugins', 'todo', 'data')
  const target = join(dataDir, 'meals')
  await mkdir(dataDir, { recursive: true })
  const ctx = { dataDir, emit: vi.fn() } as unknown as PluginHostContext
  const run = () => builtinPlugins.find(p => p.manifest.id === 'todo')!.prepareData(root, dataDir)
  return { run, source, target, ctx }
}

it('upgrades the standalone store with its original photo and can restart without reimporting', async () => {
  const { run, source, target, ctx } = await upgrade()
  const old = new MealStore(ctx, source)
  await old.start()
  const jpeg = Buffer.from([255,216,1,255,217]).toString('base64')
  await old.save({ mealType: 'lunch', note: '旧餐', jpeg })
  const meals = await old.list()
  const bytes = await readFile(join(source, 'meals.json'))
  await old.stop()
  await run()
  await run()
  await expect(readdir(source)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(target, 'meals.json'))).toEqual(bytes)
  const next = new MealStore(ctx, target)
  await next.start()
  expect(await next.list()).toEqual(meals)
  expect(await next.photo(meals[0]!.hash)).toBe(jpeg)
  await next.stop()
})

it('never replaces a non-empty destination or silently selects one of two existing stores', async () => {
  const { run, source, target } = await upgrade()
  await run()
  await mkdir(source, { recursive: true })
  await mkdir(target)
  await writeFile(join(source, 'meals.json'), 'old')
  await writeFile(join(target, 'meals.json'), 'new')
  await expect(run()).rejects.toThrow('已保留两个目录')
  expect(await readFile(join(source, 'meals.json'), 'utf8')).toBe('old')
  expect(await readFile(join(target, 'meals.json'), 'utf8')).toBe('new')
})
