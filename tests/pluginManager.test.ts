import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { bundle, key, scratch } from './support'

function managerFor(root: string, warn = vi.fn(), baselineDir?: string) {
  const lifecycle = { registered: vi.fn<PluginHostContext['registerHotkey']>(() => true), unregistered: vi.fn(), emitted: vi.fn() }
  const manager = new PluginManager({
    root, publicKey: key.publicKey, warn, baselineDir,
    services: () => ({
      secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      notify() {}, registerHotkey: lifecycle.registered, unregisterHotkeys: lifecycle.unregistered,
      window: { show() {}, hide() {}, toggle() {}, setPinned() {}, focusPlugin() {} }, emit: lifecycle.emitted,
    }),
  })
  return { manager, lifecycle, warn }
}

const active =
  'let calls = 0; export default {' +
  'onActivate(ctx) { calls++; ctx.registerHotkey("test", "Ctrl+Alt+U", () => {}); }, ' +
  'onDeactivate() {}, ' +
  'actions: [{ id: "sample.count", title: "Count", description: "", paramsSchema: {}, execute: () => calls }], ' +
  'rpc: { echo: (value, ctx) => [value, calls, ctx.dataDir], path: (_, ctx) => ctx.dataDir }' +
  '};'

it('installs a signed module, discovers actions, and imports and activates it once on demand', async () => {
  const root = await scratch()
  const { manager, lifecycle } = managerFor(root)
  await manager.start()
  const { bytes, signed } = await bundle('1.0.0', active)
  await manager.install(bytes, signed)
  const plugin = manager.list()[0]!
  expect(plugin.status).toBe('ready')
  expect(manager.actions.listEnabledActions().map(item => item.id)).toEqual(['sample.count'])
  expect(lifecycle.registered).not.toHaveBeenCalled()
  const path = join(root, 'plugins', 'sample', 'data')
  expect(await Promise.all([
    manager.actions.execute('sample.count', {}), manager.invoke('sample', plugin.revision, 'echo', 'hello'),
  ])).toEqual([1, ['hello', 1, path]])
  expect(lifecycle.registered).toHaveBeenCalledOnce()
  expect(await readdir(path)).toEqual([])
  expect(await manager.readRendererFile('sample', 'assets/readme.txt', plugin.revision)).toEqual(Buffer.from('sample asset'))
  expect(await manager.readRendererFile('sample', 'main.mjs', null)).toBeUndefined()
  expect(await manager.readRendererFile('sample', '../state.json', null)).toBeUndefined()
  expect(await manager.readRendererFile('sample', 'ui.mjs', 'stale')).toBeUndefined()
  await expect(manager.invoke('sample', plugin.revision, 'toString', null)).rejects.toThrow('不可用')
})

it('skips installed, tombstoned, and duplicate baseline archives by their manifest IDs', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  await mkdir(baseline)
  const { manager } = managerFor(root)
  const main = 'export function onActivate() {}'
  for (const id of ['installed', 'removed']) {
    const { bytes, signed } = await bundle('1.0.0', main, { id })
    await manager.install(bytes, signed)
  }
  await manager.uninstall('removed')

  for (const [file, id, useArchive] of [
    ['another-name', 'installed', false], ['removed', 'removed', false],
    ['sample-1', 'sample', true], ['sample-2', 'sample', false],
  ] as const) {
    const { bytes, signed } = await bundle('2.0.0', main, { id })
    const archive = join(baseline, file + '.tbdx')
    await writeFile(archive, useArchive ? bytes : Buffer.from('invalid archive'))
    await writeFile(archive + '.manifest.json', signed)
  }
  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list().map(({ id, version }) => [id, version])).toEqual([
    ['installed', '1.0.0'], ['sample', '2.0.0'],
  ])
  expect(reopened.warn).not.toHaveBeenCalled()
})

it('rejects circular activation when two plugins call each other’s actions concurrently', async () => {
  const { manager } = managerFor(await scratch())
  for (const [id, target] of [['alpha', 'beta'], ['beta', 'alpha']] as const) {
    const main = 'export const actions = [{ id: "' + id + '.run", title: "Run", description: "", paramsSchema: {}, execute() {} }];'
      + 'export async function onActivate(ctx) { await ctx.actions.execute("' + target + '.run", null) }'
    const signed = await bundle('1.0.0', main, { id })
    await manager.install(signed.bytes, signed.signed)
  }
  const results = await Promise.allSettled([manager.activate('alpha'), manager.activate('beta')])
  expect(results).toEqual(Array.from({ length: 2 }, () => ({
    status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining('循环依赖') }),
  })))
})

it('persists enable state, isolates disabled RPC/actions/assets and uninstalls the signed slots', async () => {
  const root = await scratch()
  const { manager, lifecycle } = managerFor(root)
  const { bytes, signed } = await bundle('1.0.0', active)
  await manager.install(bytes, signed)
  const old = manager.list()[0]!
  await manager.activate(old.id, old.revision)
  await manager.setEnabled(old.id, false)
  expect(lifecycle.unregistered).toHaveBeenCalledOnce()
  expect(manager.actions.listEnabledActions()).toEqual([])
  await expect(manager.actions.execute('sample.count', {})).rejects.toThrow('unavailable')
  await expect(manager.activate(old.id, old.revision)).rejects.toThrow('已变更')
  expect(await manager.readRendererFile(old.id, 'ui.mjs', null)).toBeUndefined()
  const reopened = managerFor(root).manager
  await reopened.start()
  expect(reopened.list()[0]).toMatchObject({ status: 'disabled' })
  await reopened.setEnabled(old.id, true)
  expect(await reopened.actions.execute('sample.count', {})).toBe(1)
  await reopened.uninstall(old.id)
  expect(reopened.list()).toEqual([])
  expect(await readdir(join(root, 'installed_plugins'))).toEqual([])
})

it.each([false, true])('ignores effects from RPC after disabling its activation (re-enabled: %s)', async reenable => {
  const { manager, lifecycle } = managerFor(await scratch())
  const { bytes, signed } = await bundle('1.0.0', `
    export function onActivate() {}
    export const rpc = {
      async late({ started, resume }, ctx) {
        started()
        await resume
        ctx.emit('late', 'old activation')
        return ctx.registerHotkey('late', 'Ctrl+Alt+L', () => {})
      }
    }
  `)
  await manager.install(bytes, signed)
  const { id, revision } = manager.list()[0]!
  const original = await manager.activate(id, revision)
  const hotkey = vi.fn()
  expect(original.registerHotkey('ready', 'Ctrl+Alt+R', hotkey)).toBe(true)
  const queued = lifecycle.registered.mock.calls[0]![2]
  queued()
  let signalStarted!: () => void
  let resumeRpc!: () => void
  const started = new Promise<void>(resolve => { signalStarted = resolve })
  const resume = new Promise<void>(resolve => { resumeRpc = resolve })
  const pending = manager.invoke(id, revision, 'late', { started: signalStarted, resume })
  await started
  await manager.setEnabled(id, false)
  expect(lifecycle.unregistered).toHaveBeenCalledOnce()
  if (reenable) {
    await manager.setEnabled(id, true)
    const next = await manager.activate(id)
    next.emit('current', 'new activation')
    expect(next.registerHotkey('current', 'Ctrl+Alt+R', () => {})).toBe(true)
  }
  resumeRpc()
  await expect(pending).resolves.toBe(false)
  queued()
  expect(hotkey).toHaveBeenCalledOnce()
  expect(lifecycle.registered.mock.calls.map(([key]) => key)).toEqual(reenable ? ['ready', 'current'] : ['ready'])
  expect(lifecycle.emitted.mock.calls).toEqual(reenable ? [['current', 'new activation']] : [])
})

it('retains previous on upgrade and automatically rolls back after two activation failures across restarts', async () => {
  const root = await scratch()
  const { manager } = managerFor(root)
  const first = await bundle('1.0.0', active)
  await manager.install(first.bytes, first.signed)
  const second = await bundle('2.0.0', 'export function onActivate() { throw new Error("startup crash") }')
  await manager.install(second.bytes, second.signed)
  const directory = join(root, 'installed_plugins', 'sample')
  expect(JSON.parse(await readFile(join(directory, 'current', 'plugin.json'), 'utf8')).version).toBe('2.0.0')
  expect(JSON.parse(await readFile(join(directory, 'previous', 'plugin.json'), 'utf8')).version).toBe('1.0.0')
  await expect(manager.activate('sample')).rejects.toThrow('startup crash')
  const restarted = managerFor(root)
  await restarted.manager.start()
  await expect(restarted.manager.activate('sample')).rejects.toThrow('已回退至 1.0.0')
  expect(restarted.manager.list()[0]).toMatchObject({ version: '1.0.0', warning: expect.stringContaining('2.0.0') })
  expect(restarted.warn).toHaveBeenCalledWith(expect.stringContaining('已回退'))
  expect(await restarted.manager.actions.execute('sample.count', {})).toBe(1)
  expect((await readdir(directory)).sort()).toEqual(['current', 'state.json'])
})

it('rolls back after repeated module import failures and rejects modified extracted code before import', async () => {
  const root = await scratch()
  const { manager } = managerFor(root)
  const first = await bundle('1.0.0', active)
  await manager.install(first.bytes, first.signed)
  const second = await bundle('2.0.0', 'throw new Error("module failed"); export function onActivate() {}')
  await manager.install(second.bytes, second.signed)
  expect(manager.list()[0]).toMatchObject({ version: '2.0.0', status: 'failed' })
  await expect(manager.activate('sample')).rejects.toThrow('已回退')
  expect(manager.list()[0]).toMatchObject({ version: '1.0.0' })
  const file = join(root, 'installed_plugins', 'sample', 'current', 'ui.mjs')
  await writeFile(file, 'altered')
  expect(await manager.readRendererFile('sample', 'ui.mjs', null)).toBeUndefined()
  const reopened = managerFor(root)
  await reopened.manager.start()
  expect(reopened.manager.list()).toEqual([])
  expect(reopened.warn).toHaveBeenCalledOnce()
})
