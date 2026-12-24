import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle } from 'electron'
import { expect, it, vi } from 'vitest'
import { FocusHud, restoreHudBounds } from '../apps/host/src/main/focusHud'
import { hudPresets } from '../apps/host/src/bridge'
import { formatElapsedTime } from '@toolbox/ui'
import { scratch } from './support'

const created: MockWindow[] = []
class MockWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() })
  setAlwaysOnTop = vi.fn()
  setOpacity = vi.fn()
  setBackgroundColor = vi.fn()
  loadURL = vi.fn(async () => {})
  destroyed = false
  constructor(readonly bounds: Rectangle) { super(); created.push(this) }
  getBounds() { const { x, y, width, height } = this.bounds; return { x, y, width, height } }
  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true; this.emit('closed') }
}
vi.mock('electron', () => {
  const primary = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  const left = { workArea: { x: -1440, y: -200, width: 1440, height: 900 } }
  return {
    get BrowserWindow() { return MockWindow },
    ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
    nativeTheme: new EventEmitter(),
    screen: Object.assign(new EventEmitter(), {
      getDisplayMatching: ({ x }: Rectangle) => x < 0 ? left : primary,
      getDisplayNearestPoint: () => primary,
      getCursorScreenPoint: () => ({ x: 400, y: 100 }),
    }),
  }
})

it('fits each preset and free sizes inside the matching work area or the current monitor', () => {
  for (const size of Object.values(hudPresets)) {
    const bounds = { x: -1350, y: -135, ...size }
    expect(restoreHudBounds(bounds)).toEqual(bounds)
  }
  expect(restoreHudBounds(null)).toEqual({ x: 1044, y: 20, ...hudPresets.M })
  expect(restoreHudBounds({ x: 5000, y: 5000, ...hudPresets.L })).toEqual({ x: 964, y: 20, ...hudPresets.L })
  expect(restoreHudBounds({ x: -1510, y: 695, width: 1000, height: -10 })).toEqual({ x: -1440, y: 652, width: 380, height: 48 })
  expect(restoreHudBounds({ x: 1270, y: 755, width: 90, height: 400 })).toEqual({ x: 1132, y: 620, width: 148, height: 140 })
  expect(restoreHudBounds({ x: NaN, width: Infinity })).toEqual(restoreHudBounds(null))
})

it('keeps the session clock legible through hour boundaries', () => {
  expect([0, 59, 3599, 3600, 36009].map(formatElapsedTime)).toEqual(['00:00', '00:59', '59:59', '1:00:00', '10:00:09'])
})

it('keeps a dismissed HUD closed until recalled and destroys it synchronously with the main window', async () => {
  const main = new EventEmitter()
  const hud = new FocusHud('', await scratch(), null, main as BrowserWindow, vi.fn())
  const controls = { stop: vi.fn(), visibilityChanged: vi.fn() }
  const handle = hud.attach(controls)
  const timer = { startedAt: 100, todaySeconds: 0 }
  handle.update(timer)
  const first = created.at(-1)!
  first.destroy() // Alt+F4 follows the same closed event as the hide button.
  expect(controls.visibilityChanged).toHaveBeenLastCalledWith(false)
  handle.update({ ...timer, todaySeconds: 1 })
  expect(created.at(-1)).toBe(first)
  handle.show()
  const recalled = created.at(-1)!
  expect(recalled.destroyed).toBe(false)
  expect(controls.stop).not.toHaveBeenCalled()
  handle.update(null)
  await vi.waitFor(() => expect(recalled.destroyed).toBe(true))
  handle.update({ startedAt: 200, todaySeconds: 1 })
  const last = created.at(-1)!
  main.emit('closed')
  expect(last.destroyed).toBe(true)
  handle.show()
  handle.update(timer)
  expect(created.at(-1)).toBe(last)
  await hud.flushed()
})
