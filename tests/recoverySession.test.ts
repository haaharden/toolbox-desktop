import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { RecoverySession } from '../apps/host/src/main/recoverySession'
import { validateTodoBackup } from '../plugins/todo/src/coordinators/validateBackup'
import { scratch } from './support'

const restart = () => {}
const failRestart = () => { throw Error('relaunch failed') }

async function fixture() {
  const root = await scratch()
  const data = join(root, 'plugins/todo/data')
  const start = () => new RecoverySession(root, '1.0', validateTodoBackup)
  const host = start()
  expect(await host.boot()).toBe(false)
  await host.beforeInstall() // pristine profile
  await mkdir(data, { recursive: true })
  const file = join(data, 'todos.json')
  await writeFile(file, '{"todos":[]}')
  return { host, start, file, root }
}

it('only a cold launch can restore, pausing sync until explicit restart even after an interrupted session', async () => {
  const { host, start, file } = await fixture()
  await host.request('enter', restart)
  await expect(host.execute('create')).rejects.toThrow()
  const safe = start()
  expect(await safe.boot()).toBe(true)
  const p = (await safe.execute('create')).points[0]!
  await writeFile(file, 'bad')
  await expect(safe.execute('restore', '../')).rejects.toThrow()
  await expect(safe.execute('restore', p.id)).rejects.toThrow()
  expect(safe.paused).toBe(false)
  expect((await safe.execute('verify', p.id)).diff).toEqual({ added: 0, changed: 1, removed: 0 })
  expect((await safe.execute('restore', p.id)).points).toHaveLength(2)
  expect(await readFile(file, 'utf8')).toBe('{"todos":[]}')
  const again = start()
  expect(await again.boot()).toBe(true)
  await again.execute('leave', undefined, restart)
  await expect(again.execute('restore', p.id)).rejects.toThrow()
  const normal = start()
  expect(await normal.boot()).toBe(false)
  expect(normal.paused).toBe(true)
  await normal.request('resumeSync', restart)
  expect(normal.paused).toBe(true)
  const resumed = start()
  await resumed.boot()
  expect(resumed.paused).toBe(false)
})

it('previews file changes and refuses to apply a stale confirmation', async () => {
  const { root, start, file } = await fixture()
  const data = join(root, 'plugins/todo/data')
  const safe = start()
  await safe.boot(true)
  await writeFile(join(data, 'a'), 'a')
  const { id } = (await safe.execute('create')).points[0]!
  await rename(join(data, 'a'), join(data, 'b'))
  expect((await safe.execute('verify', id)).diff).toEqual({ added: 1, changed: 0, removed: 1 })
  await writeFile(file, 'new')
  await expect(safe.execute('restore', id)).rejects.toThrow()
  expect(await readFile(file, 'utf8')).toBe('new')
})

it('retains manual and all upgrade points and blocks bad data before installation', async () => {
  const { host, start, file, root } = await fixture()
  await host.request('enter', restart)
  const safe = start()
  await safe.boot()
  await safe.execute('create')
  await safe.execute('leave', undefined, restart)
  const update = start()
  await update.boot()
  for (let i = 0; i < 3; i++) await update.beforeInstall()
  await writeFile(file, 'broken')
  await expect(update.beforeInstall()).rejects.toThrow('已停止安装')
  const later = start()
  await later.boot(true)
  const list = (await later.execute('list')).points
  expect(list.map(p => p.kind).sort()).toEqual(['manual', 'upgrade', 'upgrade', 'upgrade'])
  await writeFile(join(root, 'local-recovery', list[0]!.id, 'manifest.json'), '{}')
  const remaining = await later.execute('list')
  expect(remaining.inaccessible).toBe(1)
  expect(remaining.points).toHaveLength(3)
})

it('accepts host-level AppData redirection for installation and maintenance', async () => {
  const { root } = await fixture()
  const alias = join(await scratch(), 'redirected')
  await symlink(root, alias, 'junction')
  const start = () => new RecoverySession(alias, '1', validateTodoBackup)
  await start().beforeInstall()
  await start().request('enter', restart)
  const safe = start()
  expect(await safe.boot()).toBe(true)
  expect((await safe.execute('list')).points[0]?.kind).toBe('upgrade')
  await safe.execute('leave', undefined, restart)
  expect(await start().boot()).toBe(false)
})

it('rejects a redirected store even on exit after successful initialization', async () => {
  const { root, start } = await fixture()
  const safe = start()
  await safe.boot(true)
  await safe.execute('list')
  const store = join(root, 'local-recovery')
  await rename(store, join(root, 'saved'))
  await symlink(join(root, 'saved'), store, 'junction')
  await expect(safe.execute('leave', undefined, restart)).rejects.toThrow()
  expect(await readFile(join(root, 'local-recovery-mode'), 'utf8')).toBe('1')
})

it('rolls back restart failures, permits retry and rejects overlapping or repeated requests', async () => {
  const { root, start, host } = await fixture()
  await expect(host.request('enter', failRestart)).rejects.toThrow('relaunch failed')
  expect(await start().boot()).toBe(false)
  const entering = host.request('enter', restart)
  await expect(host.request('enter', restart)).rejects.toThrow()
  await entering
  await expect(host.request('enter', restart)).rejects.toThrow()
  const safe = start()
  expect(await safe.boot()).toBe(true)
  await expect(safe.execute('leave', undefined, failRestart)).rejects.toThrow('relaunch failed')
  expect(await start().boot()).toBe(true)
  await safe.execute('list')
  await safe.execute('leave', undefined, restart)
  await writeFile(join(root, 'sync-paused-after-recovery'), '1')
  const normal = start()
  expect(await normal.boot()).toBe(false)
  await expect(normal.request('resumeSync', failRestart)).rejects.toThrow('relaunch failed')
  const check = start()
  await check.boot()
  expect(check.paused).toBe(true)
  await normal.request('resumeSync', restart)
  await expect(normal.request('enter', restart)).rejects.toThrow()
})

it('an ambiguous switch forces maintenance even if its mode marker is lost', async () => {
  const { root, start } = await fixture()
  await mkdir(join(root, 'local-recovery/pending'), { recursive: true })
  const safe = start()
  expect(await safe.boot()).toBe(true)
  expect(safe.paused).toBe(true)
  await expect(safe.execute('leave', undefined, restart)).rejects.toThrow()
  expect(await start().boot()).toBe(true)
})
