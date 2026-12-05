import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { PluginAction, PluginHostContext } from '@toolbox/sdk'
import { SecretStore } from '../apps/host/src/main/storage'
import { Hotkeys } from '../apps/host/src/main/hotkeys'
import { scratch } from './support'

it('discovers enabled actions, lazily activates their owner, and fingerprints schema changes', async () => {
  const bus = new PluginActionBus()
  const empty = bus.actionsFingerprint()
  const ctx = { pluginId: 'alpha' } as PluginHostContext
  const activate = vi.fn(async () => ctx)
  const execute = vi.fn((params, context) => [params, context.pluginId])
  const action: PluginAction = {
    id: 'alpha.inspect', title: 'Inspect', description: 'Inspect alpha',
    paramsSchema: { type: 'object', properties: { name: { type: 'string' } } }, execute,
  }
  bus.register('alpha', [action], activate)
  const available = bus.actionsFingerprint()
  expect(available).not.toBe(empty)
  expect(bus.listEnabledActions()).toEqual([{ ...action, execute: undefined, pluginId: 'alpha' }])
  expect(activate).not.toHaveBeenCalled()
  const params = { name: 'sample' }
  expect(await bus.execute(action.id, params)).toEqual([params, 'alpha'])
  expect(activate).toHaveBeenCalledOnce()
  expect(execute).toHaveBeenCalledWith(params, ctx)
  bus.setEnabled('alpha', false)
  expect(bus.listEnabledActions()).toEqual([])
  expect(bus.actionsFingerprint()).toBe(empty)
  await expect(bus.execute(action.id, {})).rejects.toThrow('unavailable')
  bus.setEnabled('alpha', true)
  expect(bus.actionsFingerprint()).toBe(available)
  bus.register('alpha', [{ ...action, paramsSchema: { properties: { name: { type: 'string' } }, type: 'object' } }], activate)
  expect(bus.actionsFingerprint()).toBe(available)
  bus.register('alpha', [{ ...action, paramsSchema: { type: 'object', properties: { name: { type: 'number' } } } }], activate)
  expect(bus.actionsFingerprint()).not.toBe(available)
  bus.unregister('alpha')
  expect(bus.actionsFingerprint()).toBe(empty)
})

it('executes class actions with their prototype method and original receiver', async () => {
  class Inspect implements PluginAction {
    readonly id = 'alpha.inspect'
    readonly paramsSchema = { type: 'object' }
    #prefix = 'Inspect'
    get title() { return this.#prefix }
    get description() { return 'Inspect alpha' }
    execute(params: unknown, ctx: PluginHostContext) { return [this.#prefix, params, ctx.pluginId] }
  }
  const bus = new PluginActionBus()
  const action = new Inspect()
  bus.register('alpha', [action], async () => ({ pluginId: 'alpha' }) as PluginHostContext)
  await expect(bus.execute(action.id, { item: 'sample' })).resolves.toEqual(['Inspect', { item: 'sample' }, 'alpha'])
  expect(bus.listEnabledActions()).toEqual([{
    id: action.id, title: 'Inspect', description: 'Inspect alpha', paramsSchema: { type: 'object' }, pluginId: 'alpha',
  }])
})

it('stores ciphertext and isolates plugin namespaces and literal secret keys', async () => {
  const root = await scratch()
  const store = new SecretStore(root, {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(Buffer.from(value, 'utf8').map(byte => byte ^ 165)),
    decryptString: value => Buffer.from(value.map(byte => byte ^ 165)).toString('utf8'),
  })
  const a = store.forPlugin('alpha')
  const b = store.forPlugin('beta')
  expect(await a.get('token')).toBeUndefined()
  await Promise.all([a.set('token', 'private-A'), b.set('token', 'private-B')])
  await a.set('../token', 'literal-key')
  expect(await a.get('token')).toBe('private-A')
  expect(await a.get('../token')).toBe('literal-key')
  expect(await b.get('token')).toBe('private-B')
  for (const file of await readdir(join(root, 'alpha'))) {
    expect((await readFile(join(root, 'alpha', file))).toString()).not.toMatch(/private-A|literal-key/)
  }
  await a.delete('token')
  expect(await a.get('token')).toBeUndefined()
  expect(await b.get('token')).toBe('private-B')
  for (const id of ['../alpha', 'con', 'prn', 'aux', 'nul', 'com1', 'lpt9']) {
    expect(() => store.forPlugin(id)).toThrow('namespace')
  }
  const unavailable = new SecretStore(root, {
    isEncryptionAvailable: () => false, encryptString: vi.fn(), decryptString: vi.fn(),
  })
  await expect(unavailable.forPlugin('alpha').set('pat', 'private')).rejects.toThrow('加密不可用')
})

it('retains the old hotkey on a conflict and unregisters only the owner’s keys', () => {
  const entries = new Map<string, () => void>()
  const keys = new Hotkeys({
    register: (accelerator, call) => { if (entries.has(accelerator)) return false; entries.set(accelerator, call); return true },
    unregister: accelerator => { entries.delete(accelerator) },
  })
  const handler = vi.fn()
  expect(keys.register('alpha', 'toggle', 'Alt+A', handler)).toBe(true)
  expect(keys.register('beta', 'toggle', 'Alt+B', vi.fn())).toBe(true)
  expect(keys.register('alpha', 'toggle', 'Alt+B', handler)).toBe(false)
  entries.get('Alt+A')?.()
  expect(handler).toHaveBeenCalledOnce()
  keys.unregister('alpha')
  expect([...entries.keys()]).toEqual(['Alt+B'])
})
