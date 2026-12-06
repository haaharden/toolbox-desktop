import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import type { BuiltinPlugin } from '../apps/host/src/main/pluginManager'
import manifest from './fixtures/sample/plugin.json'
import { deferred, scratch } from './support'

function fixture(main: DesktopPluginMain, fields: Partial<BuiltinPlugin['manifest']> = {}): BuiltinPlugin {
  return { manifest: { ...manifest, ...fields }, load: vi.fn(async () => ({ default: main })) }
}
function setup(root: string, plugins: readonly BuiltinPlugin[]) {
  const lifecycle = { registerHotkey: vi.fn<PluginHostContext['registerHotkey']>(() => true), unregisterHotkeys: vi.fn(), emit: vi.fn() }
  const warn = vi.fn()
  const manager = new PluginManager({ root, plugins, warn, services: () => ({
    ...lifecycle, secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    notify() {}, window: { show() {}, hide() {}, toggle() {}, focusPlugin() {} },
  }) })
  return { manager, lifecycle, warn }
}
const action = (id: string, execute = () => {}) => ({ id, title: 'Inspect', description: '', paramsSchema: {}, execute })

it('discovers actions without activating, then activates only once for parallel action and RPC calls', async () => {
  const root = await scratch()
  let calls = 0
  const plugin = fixture({
    onActivate(ctx) { calls++; ctx.registerHotkey('test', 'Ctrl+Alt+U', () => {}) },
    actions: [action('sample.count', () => calls)],
    rpc: { echo: (value, ctx) => [value, calls, ctx.dataDir] },
  })
  const { manager, lifecycle } = setup(root, [plugin])
  await manager.start()
  const { id, revision, status } = manager.list()[0]!
  expect(status).toBe('ready')
  expect(manager.actions.listEnabledActions().map(item => item.id)).toEqual(['sample.count'])
  expect(lifecycle.registerHotkey).not.toHaveBeenCalled()
  const path = join(root, 'plugins', id, 'data')
  await expect(Promise.all([
    manager.actions.execute('sample.count', {}), manager.invoke(id, revision, 'echo', 'hello'),
  ])).resolves.toEqual([1, ['hello', 1, path]])
  expect(plugin.load).toHaveBeenCalledOnce()
  expect(lifecycle.registerHotkey).toHaveBeenCalledOnce()
  expect(await readdir(path)).toEqual([])
  await expect(manager.invoke(id, revision, 'toString', null)).rejects.toThrow('不可用')
  await expect(manager.invoke('missing', revision, 'echo', null)).rejects.toThrow('已变更')
  await manager.stop()
  expect(manager.actions.listEnabledActions()).toEqual([])
  expect(lifecycle.unregisterHotkeys).toHaveBeenCalledOnce()
  await expect(manager.activate(id)).rejects.toThrow('已停用')
})

it('migrates the v0.2 switch without touching legacy files and persists concurrent toggles across starts', async () => {
  const root = await scratch()
  const legacy = join(root, 'installed_plugins', 'sample', 'state.json')
  await mkdir(dirname(legacy), { recursive: true })
  const old = JSON.stringify({ enabled: false, failures: 2 })
  await writeFile(legacy, old)
  const onActivate = vi.fn()
  const sample = fixture({ onActivate }, { activateOnStartup: true })
  const beta = fixture({ onActivate() {} }, { id: 'beta', order: 200 })
  const { manager } = setup(root, [sample, beta])
  await manager.start()
  expect(manager.list()).toMatchObject([{ id: 'sample', status: 'disabled' }, { id: 'beta', status: 'ready' }])
  expect(sample.load).not.toHaveBeenCalled()
  const { revision } = manager.list()[0]!
  await expect(manager.invoke('sample', revision, 'echo', null)).rejects.toThrow('已停用')
  expect(await readFile(join(root, 'plugins-state.json'), 'utf8')).toBe('{"sample":false}')
  await Promise.all([manager.setEnabled('sample', true), manager.setEnabled('beta', false)])
  expect(manager.list()).toMatchObject([{ status: 'active' }, { status: 'disabled' }])
  expect(onActivate).toHaveBeenCalledOnce()
  await manager.stop()
  const reopened = setup(root, [sample, beta]).manager
  await reopened.start()
  expect(reopened.list()).toMatchObject([{ status: 'active' }, { status: 'disabled' }])
  expect(onActivate).toHaveBeenCalledTimes(2)
  expect(await readFile(legacy, 'utf8')).toBe(old)
  await reopened.stop()
})

it('migrates legacy disabled and uninstalled plugins when their new flags are missing', async () => {
  const root = await scratch()
  const legacy = join(root, 'installed_plugins', 'disabled', 'state.json')
  const uninstalled = join(root, 'uninstalled_plugins')
  const flags = join(root, 'plugins-state.json')
  await Promise.all([mkdir(dirname(legacy), { recursive: true }), mkdir(uninstalled)])
  await Promise.all([
    writeFile(legacy, '{"enabled":false}'), writeFile(flags, '{"restored":true}'),
    ...['removed', 'restored'].map(id => writeFile(join(uninstalled, id), 'uninstalled\n')),
  ])
  const plugins = ['disabled', 'removed', 'restored'].map(id =>
    fixture({ onActivate() {} }, { id, activateOnStartup: true }))
  const { manager } = setup(root, plugins)
  await manager.start()
  expect(manager.list().map(({ id, status }) => [id, status])).toEqual([
    ['disabled', 'disabled'], ['removed', 'disabled'], ['restored', 'active'],
  ])
  expect(JSON.parse(await readFile(flags, 'utf8'))).toEqual({ disabled: false, removed: false, restored: true })
  expect(await readFile(join(uninstalled, 'removed'), 'utf8')).toBe('uninstalled\n')
  await manager.stop()
})

it('invalidates old RPC, queued events and hotkey callbacks across disable and re-enable', async () => {
  const onDeactivate = vi.fn(() => { throw new Error('cleanup failed') })
  const { promise: started, resolve: signalStarted } = deferred()
  const { promise: resume, resolve } = deferred()
  const plugin = fixture({
    onActivate() {}, onDeactivate, actions: [action('sample.inspect')],
    rpc: { async late(_payload, ctx) {
      signalStarted()
      await resume
      ctx.emit('late', 'previous instance')
      return ctx.registerHotkey('late', 'Ctrl+Alt+L', () => {})
    } },
  })
  const { manager, lifecycle, warn } = setup(await scratch(), [plugin])
  await manager.start()
  const { id, revision } = manager.list()[0]!
  const original = await manager.activate(id, revision)
  const hotkey = vi.fn()
  expect(original.registerHotkey('ready', 'Ctrl+Alt+R', hotkey)).toBe(true)
  const queued = lifecycle.registerHotkey.mock.calls[0]![2]
  queued()
  const pending = manager.invoke(id, revision, 'late', null)
  await started
  await manager.setEnabled(id, false)
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'cleanup failed' }))
  expect(lifecycle.unregisterHotkeys).toHaveBeenCalledOnce()
  expect(manager.actions.listEnabledActions()).toEqual([])
  await expect(manager.actions.execute('sample.inspect', {})).rejects.toThrow('unavailable')
  await expect(manager.invoke(id, revision, 'late', null)).rejects.toThrow('已变更')
  await manager.setEnabled(id, true)
  const next = await manager.activate(id)
  next.emit('current', 'new activation')
  resolve()
  await expect(pending).resolves.toBe(false)
  queued()
  expect(hotkey).toHaveBeenCalledOnce()
  expect(lifecycle.emit.mock.calls).toEqual([['current', 'new activation']])
  expect(plugin.load).toHaveBeenCalledOnce()
  await manager.stop()
  expect(onDeactivate).toHaveBeenCalledTimes(2)
})

it('isolates import and autostart failures, cleans failed activation and allows it to retry', async () => {
  const onActivate = vi.fn().mockRejectedValueOnce(new Error('startup failed'))
  const failed = fixture({ onActivate }, { activateOnStartup: true })
  const missing = { ...fixture({ onActivate() {} }, { id: 'broken' }), load: async () => { throw new Error('import failed') } }
  const healthy = fixture({ onActivate() {}, rpc: { ping: () => 'pong' } }, { id: 'healthy', activateOnStartup: true })
  const { manager, lifecycle, warn } = setup(await scratch(), [failed, missing, healthy])
  await manager.start()
  const list = Object.fromEntries(manager.list().map(item => [item.id, item]))
  expect(list).toMatchObject({ sample: { status: 'failed', warning: expect.stringContaining('startup failed') },
    broken: { status: 'failed', warning: expect.stringContaining('import failed') }, healthy: { status: 'active' } })
  expect(warn).toHaveBeenCalledTimes(2)
  expect(lifecycle.unregisterHotkeys).toHaveBeenCalledOnce()
  await expect(manager.invoke('healthy', list.healthy!.revision, 'ping', null)).resolves.toBe('pong')
  await manager.activate('sample', list.sample!.revision)
  expect(manager.list().find(item => item.id === 'sample')).toMatchObject({ status: 'active', warning: undefined })
  await manager.stop()
})

it('shares independent activation and rejects a callback that closes the waiting chain', async () => {
  for (const cyclic of [false, true]) {
    const betaStarted = deferred()
    const alphaWaiting = deferred()
    const startBeta = vi.fn(async (ctx: PluginHostContext) => {
      betaStarted.resolve()
      await alphaWaiting.promise
      if (cyclic) await ctx.actions.execute('alpha.run', null)
    })
    const { manager } = setup(await scratch(), [
      fixture({ async onActivate(ctx) {
        alphaWaiting.resolve()
        expect(await ctx.actions.execute('beta.run', null)).toBe('beta ready')
      }, actions: [action('alpha.run')] }, { id: 'alpha' }),
      fixture({ onActivate: startBeta, actions: [action('beta.run', () => 'beta ready')] }, { id: 'beta' }),
    ])
    await manager.start()
    const beta = manager.activate('beta')
    await betaStarted.promise
    const outcomes = await Promise.allSettled([manager.activate('alpha'), beta])
    if (cyclic) {
      expect(outcomes).toEqual(Array.from({ length: 2 }, () => ({
        status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining('循环依赖') }),
      })))
    } else {
      expect(outcomes.map(result => result.status)).toEqual(['fulfilled', 'fulfilled'])
    }
    expect(startBeta).toHaveBeenCalledOnce()
    await manager.stop()
  }
})

it.each(['alpha', 'beta'])('rejects an action that would reenter an activating plugin (%s)', async firstTarget => {
  const plugins = [fixture({
    async onActivate(ctx) { await ctx.actions.execute(firstTarget + '.run', null) }, actions: [action('alpha.run')],
  }, { id: 'alpha' }), fixture({
    async onActivate(ctx) { await ctx.actions.execute('alpha.run', null) }, actions: [action('beta.run')],
  }, { id: 'beta' })]
  const { manager } = setup(await scratch(), plugins)
  await manager.start()
  await expect(manager.activate('alpha')).rejects.toThrow('循环依赖')
  await manager.stop()
})
