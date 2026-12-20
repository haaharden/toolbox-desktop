import { EventEmitter } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Notification, NotificationConstructorOptions } from 'electron'
import { expect, it, vi } from 'vitest'
import {
  APP_DISPLAY_NAME,
  APP_ICON_BACKGROUND_COLOR,
  WINDOWS_AUMID_REG_KEY,
  buildWindowsAumidRegArgs,
  registerWindowsAumid,
  resolveAppIconPath,
  showHostNotification, notificationIdentity, removeNotificationHistory,
} from '../apps/host/src/main/host'
import { restoreBounds } from '../apps/host/src/main/window'
import { scratch } from './support'

vi.mock('electron', () => {
  const primary = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  const left = { workArea: { ...primary.workArea, x: -1280, y: -100 } }
  const right = { workArea: { ...primary.workArea, x: 1280 } }
  return {
    screen: {
      getAllDisplays: () => [left, primary, right],
      getDisplayMatching: ({ x, width }: { x: number; width: number }) => {
        const center = x + width / 2
        return center < 0 ? left : center < 1280 ? primary : right
      },
      getDisplayNearestPoint: () => primary,
      getCursorScreenPoint: () => ({ x: 500, y: 300 }),
    },
  }
})

it('clamps a partially visible window after the display above it is disconnected', () => {
  expect(restoreBounds({ x: 200, y: -500, width: 800, height: 600 })).toEqual({ x: 200, y: 0, width: 800, height: 600 })
  expect(restoreBounds({ x: 100, y: 750, width: 1500, height: 900 })).toEqual({ x: 0, y: 0, width: 1280, height: 760 })
})

it('preserves a saved window spanning two displays when the caption is reachable', () => {
  const saved = { x: 1000, y: 100, width: 800, height: 600 }
  expect(restoreBounds(saved)).toEqual(saved)
})

it('preserves negative monitor coordinates and up to 16 px of resize frame overhang', () => {
  const saved = { x: -1296, y: -100, width: 800, height: 600 }
  expect(restoreBounds(saved)).toEqual(saved)
  expect(restoreBounds({ ...saved, x: -1297 })).toEqual({ ...saved, x: -1280 })
  expect(restoreBounds({ ...saved, y: -101 })).toEqual({ ...saved, x: -1280 })
})

it('resolves physical icon paths and builds Windows AUMID registry args for dev and unpacked asar', async () => {
  const root = await scratch()
  const devDist = join(root, 'dev-dist')
  await mkdir(devDist, { recursive: true })
  expect(resolveAppIconPath(devDist)).toBeUndefined()
  expect(buildWindowsAumidRegArgs(devDist)).toEqual([
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', APP_DISPLAY_NAME, '/f'],
  ])

  const devIcon = join(devDist, 'icon.png')
  await writeFile(devIcon, 'png')
  expect(resolveAppIconPath(devDist)).toBe(resolve(devIcon))
  expect(buildWindowsAumidRegArgs(devDist)).toEqual([
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', APP_DISPLAY_NAME, '/f'],
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', resolve(devIcon), '/f'],
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconBackgroundColor', '/t', 'REG_SZ', '/d', APP_ICON_BACKGROUND_COLOR, '/f'],
  ])

  const resources = join(root, 'resources')
  const asarDist = join(resources, 'app.asar', 'dist')
  const unpackedDist = join(resources, 'app.asar.unpacked', 'dist')
  await mkdir(asarDist, { recursive: true })
  await writeFile(join(asarDist, 'icon.png'), 'png')
  // Windows toast IconUri cannot read inside app.asar directly.
  expect(resolveAppIconPath(asarDist)).toBeUndefined()

  // With asarUnpack, resolves the physical icon.png outside app.asar.
  await mkdir(unpackedDist, { recursive: true })
  const unpackedIcon = join(unpackedDist, 'icon.png')
  await writeFile(unpackedIcon, 'png')
  expect(resolveAppIconPath(asarDist)).toBe(resolve(unpackedIcon))
  expect(buildWindowsAumidRegArgs(asarDist)).toEqual([
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', APP_DISPLAY_NAME, '/f'],
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', resolve(unpackedIcon), '/f'],
    ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconBackgroundColor', '/t', 'REG_SZ', '/d', APP_ICON_BACKGROUND_COLOR, '/f'],
  ])
})

it('registers Windows AUMID only outside test/silent modes and swallows registry errors', async () => {
  const root = await scratch()
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  const icon = join(dist, 'icon.png')
  await writeFile(icon, 'png')

  const calls: Array<{ file: string; args: readonly string[] }> = []
  const run = vi.fn(async (file: string, args: readonly string[]) => { calls.push({ file, args }) })

  // Skips on non-Windows, when TOOLBOX_DISABLE_OS_NOTIFICATIONS=1, NODE_ENV=test, or --toolbox-smoke.
  expect(await registerWindowsAumid(dist, { platform: 'darwin', env: {}, argv: [], run })).toBe(false)
  expect(await registerWindowsAumid(dist, { platform: 'win32', env: { TOOLBOX_DISABLE_OS_NOTIFICATIONS: '1' }, argv: [], run })).toBe(false)
  expect(await registerWindowsAumid(dist, { platform: 'win32', env: { NODE_ENV: 'test' }, argv: [], run })).toBe(false)
  expect(await registerWindowsAumid(dist, { platform: 'win32', env: {}, argv: ['electron', '--toolbox-smoke'], run })).toBe(false)
  expect(run).not.toHaveBeenCalled()

  // Writes DisplayName, IconUri, and IconBackgroundColor in normal Windows runtime.
  expect(await registerWindowsAumid(dist, { platform: 'win32', env: {}, argv: ['ToolboxDesktop.exe'], run })).toBe(true)
  expect(calls).toEqual([
    { file: 'reg.exe', args: ['add', WINDOWS_AUMID_REG_KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'Toolbox Next', '/f'] },
    { file: 'reg.exe', args: ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', resolve(icon), '/f'] },
    { file: 'reg.exe', args: ['add', WINDOWS_AUMID_REG_KEY, '/v', 'IconBackgroundColor', '/t', 'REG_SZ', '/d', 'FF151513', '/f'] },
  ])

  // Silently handles reg.exe failures without throwing.
  const failing = vi.fn(async () => { throw new Error('registry denied') })
  expect(await registerWindowsAumid(dist, { platform: 'win32', env: {}, argv: ['ToolboxDesktop.exe'], run: failing })).toBe(false)
})

it('targets only one dated Windows reflection even after losing live handles', async () => {
  const key = 'reflection:2026-12-19'
  const run = vi.fn(async (_file: string, _args: readonly string[]) => {})
  const options = { platform: 'win32' as const, env: {}, argv: [], run }
  expect(notificationIdentity('todo', 'meals:photo:2026-12-19:breakfast')).toEqual({ id: 'p20261219b', groupId: 'todo-photo' })
  expect(notificationIdentity('todo', key)).toEqual({ id: 'r20261219', groupId: 'todo-reflection' })
  expect(notificationIdentity('todo', 'sedentary-rest:1766131200000')).toEqual({ id: 's1766131200000', groupId: 'todo-sedentary' })
  for (const invalid of ['reflection', 'todo:' + key, 'habit:' + key, key + "'"]) {
    expect(await removeNotificationHistory('todo', invalid, options)).toBe(false)
  }
  expect(await removeNotificationHistory('other', key, options)).toBe(false)
  expect(await removeNotificationHistory('todo', key, { ...options, argv: ['--toolbox-smoke'] })).toBe(false)
  expect(await removeNotificationHistory('todo', key, options)).toBe(true)
  expect(run).toHaveBeenCalledTimes(1)
  expect(run.mock.calls[0]![1].at(-1)).toContain("::History.Remove('r20261219','todo-reflection','com.self.toolbox.next')")
})

it('shows OS notifications without injecting a content icon and skips them when disabled', async () => {
  const constructed: NotificationConstructorOptions[] = []
  let shown = 0
  class FakeNotification extends EventEmitter {
    static supported = true
    static isSupported() { return FakeNotification.supported }
    constructor(options: NotificationConstructorOptions) {
      super()
      constructed.push(options)
    }
    show() { shown++ }
  }
  const NotificationCtor = FakeNotification as unknown as typeof Notification
  const notifications = new Set<Notification>()

  // Disabled via TOOLBOX_DISABLE_OS_NOTIFICATIONS=1 -> no notification constructed or shown.
  expect(showHostNotification(
    { title: '待办提醒', body: '静默测试' },
    { NotificationCtor, notifications, env: { TOOLBOX_DISABLE_OS_NOTIFICATIONS: '1' } },
  )).toBeUndefined()
  expect(constructed).toHaveLength(0)
  expect(shown).toBe(0)

  // Normal notification -> never passes `icon`, keeps click tracking & release.
  const onClick = vi.fn()
  const created = showHostNotification(
    { title: '待办提醒', body: '开会', onClick },
    { NotificationCtor, notifications, canInvokeClick: () => true, env: {} },
  )
  expect(created).toBeDefined()
  expect(shown).toBe(1)
  expect(constructed).toEqual([{ title: '待办提醒', body: '开会' }])
  expect('icon' in constructed[0]!).toBe(false)
  expect(notifications.size).toBe(1)
  ;(created as unknown as EventEmitter).emit('click')
  await Promise.resolve()
  expect(onClick).toHaveBeenCalledTimes(1)
  expect(notifications.size).toBe(0)

  // Unsupported platform -> skips cleanly.
  FakeNotification.supported = false
  expect(showHostNotification(
    { title: '待办提醒', body: '不支持' },
    { NotificationCtor, notifications, env: {} },
  )).toBeUndefined()
  expect(shown).toBe(1)
})
