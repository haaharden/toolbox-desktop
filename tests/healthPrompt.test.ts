import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HOST_PAGE } from '../apps/host/src/main/protocols'
import { HealthPromptManager } from '../apps/host/src/main/healthPrompt'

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
  screen: Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 760 } }),
  }),
}))

beforeEach(() => {
  created.length = 0
  handlers.clear()
})

describe('HealthPromptManager reflection prompt routing', () => {
  it('shows reflection prompt without stealing focus and hides on dismiss', () => {
    const openToday = vi.fn()
    const snooze = vi.fn(async () => {})
    const dismiss = vi.fn()
    const manager = new HealthPromptManager('', new EventEmitter() as BrowserWindow)
    const handle = manager.attachReflectionPrompt({ openToday, snooze, dismiss })

    handle.show({ date: '2026-12-20', time: '21:00', pendingCount: 2, totalCount: 3, firedAt: 1000 })
    expect(created).toHaveLength(1)
    expect(manager.snapshot()).toMatchObject({ kind: 'reflection_prompt', date: '2026-12-20', pendingCount: 2, totalCount: 3 })

    handle.hide()
    expect(manager.snapshot()).toBeNull()
    expect(created[0]!.destroyed).toBe(true)
    manager.shutdown()
  })

  it('defers reflection prompt while FocusGuard owns the visible prompt slot', () => {
    let guardOpen = true
    const manager = new HealthPromptManager('', new EventEmitter() as BrowserWindow, {
      isGuardPromptOpen: () => guardOpen,
    })
    const handle = manager.attachReflectionPrompt({ openToday: vi.fn(), snooze: vi.fn(async () => {}), dismiss: vi.fn() })
    handle.show({ date: '2026-12-20', time: '21:00', pendingCount: 1, totalCount: 2, firedAt: 1000 })
    expect(created).toHaveLength(0)

    guardOpen = false
    manager.resync()
    expect(created).toHaveLength(1)
    manager.shutdown()
  })
})
