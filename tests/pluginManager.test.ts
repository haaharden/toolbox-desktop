import { mkdir, readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises'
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
      window: { show() {}, hide() {}, toggle() {}, focusPlugin() {} }, emit: lifecycle.emitted,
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
  // Versioned requests can only serve the bytes from the verified revision, even if extracted files change.
  await writeFile(join(root, 'installed_plugins', 'sample', 'current', 'assets', 'readme.txt'), 'changed data')
  expect(await manager.readRendererFile('sample', 'assets/readme.txt', plugin.revision)).toEqual(Buffer.from('sample asset'))
  expect(await manager.readRendererFile('sample', 'assets/readme.txt', null)).toBeUndefined()
})

async function stageBaseline(directory: string, file: string, signed: Awaited<ReturnType<typeof bundle>>, archive = signed.bytes) {
  const path = join(directory, file + '.tbdx')
  await mkdir(directory, { recursive: true })
  await Promise.all([writeFile(path, archive), writeFile(path + '.manifest.json', signed.signed)])
}

it('upgrades an installed baseline by manifest ID before importing its previous main module', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const trace = join(root, 'imports')
  const { manager } = managerFor(root)
  const oldMain = 'import { appendFileSync } from "node:fs"; appendFileSync(' + JSON.stringify(trace) + ', "old"); export function onActivate() {}'
  const old = await bundle('1.0.0', oldMain)
  await manager.install(old.bytes, old.signed)
  expect(await readFile(trace, 'utf8')).toBe('old')
  await writeFile(trace, '')
  const next = await bundle('1.1.0', active)
  await stageBaseline(baseline, 'another-name', next)
  await stageBaseline(baseline, 'duplicate', next, Buffer.from('unused archive'))

  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ id: 'sample', version: '1.1.0', enabled: true }])
  expect(reopened.warn).not.toHaveBeenCalled()
  expect(await readFile(trace, 'utf8')).toBe('')
  expect(await reopened.manager.actions.execute('sample.count', {})).toBe(1)
})

it('preserves the enabled flag and previous slot when upgrading a disabled baseline plugin', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const first = await bundle('1.0.0', active)
  const { manager } = managerFor(root)
  await manager.install(first.bytes, first.signed, true)
  await manager.setEnabled('sample', false)
  await stageBaseline(baseline, 'sample', await bundle('1.1.0', 'throw new Error("should stay disabled")'))

  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ version: '1.1.0', enabled: false, status: 'disabled' }])
  expect(reopened.warn).not.toHaveBeenCalled()
  expect(await readFile(join(root, 'installed_plugins', 'sample', 'previous', '.bundle.tbdx'))).toEqual(first.bytes)
})

it('skips a baseline with an identical digest before opening its archive', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const signed = await bundle('1.0.0', active)
  const { manager } = managerFor(root)
  await manager.install(signed.bytes, signed.signed, true)
  await stageBaseline(baseline, 'sample', signed, Buffer.from('unreadable archive'))

  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ version: '1.0.0' }])
  expect(reopened.warn).not.toHaveBeenCalled()
})

it('avoids writing state on a healthy boot after validating the entry import', async () => {
  const root = await scratch()
  const { manager } = managerFor(root)
  const first = await bundle('1.0.0', active)
  await manager.install(first.bytes, first.signed)
  const file = join(root, 'installed_plugins', 'sample', 'state.json')
  const fixed = new Date('2025-01-01T00:00:00Z')
  await utimes(file, fixed, fixed)
  const reopened = managerFor(root)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ status: 'ready' }])
  expect((await stat(file)).mtimeMs).toBe(fixed.getTime())
  await reopened.manager.activate('sample')
  expect(JSON.parse(await readFile(file, 'utf8'))).not.toHaveProperty('trial')
})

it('keeps an uninstalled plugin tombstoned even when a newer baseline is available', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const signed = await bundle('1.0.0', active)
  const { manager } = managerFor(root)
  await manager.install(signed.bytes, signed.signed, true)
  await manager.uninstall('sample')
  await stageBaseline(baseline, 'sample', await bundle('2.0.0', active))

  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toEqual([])
  expect(await readdir(join(root, 'installed_plugins'))).toEqual([])
})

it.each([
  { managed: true, current: '1.0.0+manual', incoming: '1.0.0+rebuild', upgraded: true },
  { managed: false, current: '1.0.0+manual', incoming: '1.0.0+rebuild', upgraded: false },
  { managed: false, current: '1.1.0', incoming: '1.0.9', upgraded: false },
  { managed: false, current: '1.1.0', incoming: '1.1.0-rc.20', upgraded: false },
  { managed: false, current: '1.1.0-rc.9', incoming: '1.1.0-rc.10', upgraded: true },
])('compares $incoming to $current with baseline management $managed', async ({ managed, current, incoming, upgraded }) => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const signed = await bundle(current, active)
  const { manager } = managerFor(root)
  await manager.install(signed.bytes, signed.signed, managed)
  const next = await bundle(incoming, active)
  await stageBaseline(baseline, 'sample', next, upgraded ? next.bytes : Buffer.from('unused archive'))

  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ version: upgraded ? incoming : current }])
  expect(reopened.warn).not.toHaveBeenCalled()
})

it('rolls back a crashing baseline and skips its rejected digest on later starts', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const first = await bundle('1.0.0', active, { activateOnStartup: true })
  const { manager } = managerFor(root)
  await manager.install(first.bytes, first.signed, true)
  const broken = await bundle('1.1.0', 'export function onActivate() { throw new Error("startup crash") }', { activateOnStartup: true })
  await stageBaseline(baseline, 'sample', broken)

  for (const version of ['1.1.0', '1.0.0']) {
    const instance = managerFor(root, vi.fn(), baseline).manager
    await instance.start()
    expect(instance.list()).toMatchObject([{ version }])
    await instance.stop()
  }
  const { sha256 } = JSON.parse(broken.signed)
  const file = join(root, 'installed_plugins', 'sample', 'state.json')
  const saved = await readFile(file, 'utf8')
  expect(JSON.parse(saved)).toMatchObject({ baselineManaged: true, rejectedBaselineDigest: sha256 })
  await stageBaseline(baseline, 'sample', broken, Buffer.from('unused archive'))
  const reopened = managerFor(root, vi.fn(), baseline)
  await reopened.manager.start()
  expect(reopened.manager.list()).toMatchObject([{ version: '1.0.0', status: 'active' }])
  expect(reopened.warn).not.toHaveBeenCalled()
  expect(await readFile(file, 'utf8')).toBe(saved)
})

it('rolls back to previous when a later activation crashes after a prior successful launch', async () => {
  const root = await scratch()
  const baseline = join(root, 'baseline')
  const trigger = join(root, 'crash-now')
  const first = await bundle('1.0.0', active, { activateOnStartup: true })
  const { manager } = managerFor(root)
  await manager.install(first.bytes, first.signed, true)
  const flaky = await bundle('1.1.0',
    'import { existsSync } from "node:fs"; export function onActivate() { if (existsSync(' + JSON.stringify(trigger) + ')) return new Promise(() => {}) }',
    { activateOnStartup: true })
  await stageBaseline(baseline, 'sample', flaky)

  // Launch 1 succeeds cleanly, clearing the initial trial flag while previous stays available.
  const healthy = managerFor(root, vi.fn(), baseline)
  await healthy.manager.start()
  expect(healthy.manager.list()).toMatchObject([{ version: '1.1.0', status: 'active' }])
  const stateFile = join(root, 'installed_plugins', 'sample', 'state.json')
  expect(JSON.parse(await readFile(stateFile, 'utf8'))).toMatchObject({ failures: 0, baselineManaged: true })
  expect(JSON.parse(await readFile(stateFile, 'utf8'))).not.toHaveProperty('trial')
  await healthy.manager.stop()

  // Simulate two abrupt process crashes mid-activation on later launches (onActivate never settles).
  await writeFile(trigger, 'crash')
  for (const expectedFailures of [1, 2]) {
    const crashing = managerFor(root, vi.fn(), baseline)
    const pending = crashing.manager.start()
    for (let i = 0; i < 50 && JSON.parse(await readFile(stateFile, 'utf8')).failures !== expectedFailures; i++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(JSON.parse(await readFile(stateFile, 'utf8')).failures).toBe(expectedFailures)
    void pending
  }

  // Next launch detects failures >= 2 and rolls back to 1.0.0 without re-installing rejected 1.1.0.
  const recovered = managerFor(root, vi.fn(), baseline)
  await recovered.manager.start()
  const { sha256 } = JSON.parse(flaky.signed)
  expect(recovered.manager.list()).toMatchObject([{ version: '1.0.0', status: 'active' }])
  expect(JSON.parse(await readFile(stateFile, 'utf8'))).toMatchObject({ failures: 0, baselineManaged: true, rejectedBaselineDigest: sha256 })
  await recovered.manager.stop()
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
