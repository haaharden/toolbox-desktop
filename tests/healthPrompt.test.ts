import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HOST_PAGE } from '../apps/host/src/main/protocols'
import { HealthPromptManager, sedentaryRestDoneKey } from '../apps/host/src/main/healthPrompt'

const created: MockWindow[] = []

class MockWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: HOST_PAGE + '?mode=health-prompt' },
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  })
  destroyed = false
  visible = false
  constructor(readonly bounds: Rectangle) {
    super()
    created.push(this)
  }
  isDestroyed() { return this.destroyed }
  showInactive() { this.visible = true }
  setAlwaysOnTop() {}
  setBackgroundColor() {}
  setBounds(next: Rectangle) { Object.assign(this.bounds, next) }
  loadURL = vi.fn(async () => {})
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }
}

const handlers = new Map<string, (event: unknown) => unknown>()
vi.mock('electron', () => ({
  get BrowserWindow() { return MockWindow },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown) => unknown) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  },
  nativeTheme: Object.assign(new EventEmitter(), { shouldUseDarkColors: false }),
  powerMonitor: Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 }),
  screen: Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 760 } }),
  }),
}))

beforeEach(() => {
  created.length = 0
  handlers.clear()
})

describe('HealthPromptManager rest completion routing', () => {
  it('uses a stable event key and suppresses the OS fallback when the rest card is available', () => {
    let now = Date.parse('2026-12-20T09:00:00Z')
    const notifyRestDone = vi.fn()
    const manager = new HealthPromptManager('', new EventEmitter() as BrowserWindow, {
      clock: () => now,
      getSystemIdleTime: () => 0,
      sleepGapMs: null,
      restMs: 100,
      notifyRestDone,
    })
    const handle = manager.attachSedentary({ onStatus: vi.fn() })
    handle.update({ enabled: true, intervalMinutes: 50, focusActive: false })
    handle.startRest()
    now += 100
    manager.evaluate()
    manager.evaluate()

    expect(created).toHaveLength(1)
    expect(notifyRestDone).not.toHaveBeenCalled()
    expect(sedentaryRestDoneKey(Date.parse('2026-12-20T09:00:00Z'))).toBe('sedentary-rest:1797757200000')
    manager.shutdown()
  })

  it('emits one keyed fallback notification when no actionable prompt can be created', () => {
    let now = Date.parse('2026-12-20T09:00:00Z')
    const notifyRestDone = vi.fn()
    const manager = new HealthPromptManager('', new EventEmitter() as BrowserWindow, {
      clock: () => now,
      getSystemIdleTime: () => 0,
      sleepGapMs: null,
      restMs: 100,
      notifyRestDone,
    })
    const handle = manager.attachSedentary({ onStatus: vi.fn() })
    handle.update({ enabled: true, intervalMinutes: 50, focusActive: false })
    handle.startRest()
    // Simulate a renderer/window creation failure. The fallback must still be
    // keyed to this rest and repeated evaluations must remain idempotent.
    ;(manager as unknown as { window?: MockWindow }).window?.destroy()
    ;(manager as unknown as { syncWindow: () => void }).syncWindow = () => {}
    now += 100
    manager.evaluate()
    manager.evaluate()

    expect(notifyRestDone).toHaveBeenCalledOnce()
    expect(notifyRestDone).toHaveBeenCalledWith({
      key: 'sedentary-rest:1797757200000',
      restStartedAt: 1797757200000,
      restEndedAt: 1797757200100,
    })
    manager.shutdown()
  })

  it('defers rest completion while FocusGuard owns the visible prompt slot', () => {
    let now = Date.parse('2026-12-20T09:00:00Z')
    let guardOpen = true
    const notifyRestDone = vi.fn()
    const manager = new HealthPromptManager('', new EventEmitter() as BrowserWindow, {
      clock: () => now,
      getSystemIdleTime: () => 0,
      sleepGapMs: null,
      restMs: 100,
      isGuardPromptOpen: () => guardOpen,
      notifyRestDone,
    })
    const handle = manager.attachSedentary({ onStatus: vi.fn() })
    handle.update({ enabled: true, intervalMinutes: 50, focusActive: false })
    handle.startRest()
    now += 100
    manager.evaluate()
    expect(notifyRestDone).not.toHaveBeenCalled()

    guardOpen = false
    manager.resync()
    expect(notifyRestDone).not.toHaveBeenCalled()
    manager.shutdown()
  })
})
