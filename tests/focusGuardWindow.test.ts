import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { centeredPromptBounds, FocusGuard, GUARD_PROMPT_SIZE } from '../apps/host/src/main/focusGuard'
import { HOST_PAGE } from '../apps/host/src/main/protocols'
import type { ActiveWindowInfo, WindowProbe } from '../apps/host/src/main/guardLogic'

const created: MockWindow[] = []
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()

class MockWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: HOST_PAGE + '?mode=guard-prompt' },
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  })
  setAlwaysOnTop = vi.fn()
  setBackgroundColor = vi.fn()
  setBounds = vi.fn()
  show = vi.fn()
  focus = vi.fn()
  loadURL = vi.fn(async () => {})
  destroyed = false
  constructor(readonly bounds: Rectangle) {
    super()
    created.push(this)
  }
  getBounds() { return { ...this.bounds } }
  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true; this.emit('closed') }
}

vi.mock('electron', () => {
  const primary = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  return {
    get BrowserWindow() { return MockWindow },
    ipcMain: {
      handle: vi.fn((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => { handlers.set(channel, fn) }),
      removeHandler: vi.fn((channel: string) => { handlers.delete(channel) }),
    },
    nativeTheme: new EventEmitter(),
    screen: Object.assign(new EventEmitter(), {
      getPrimaryDisplay: () => primary,
    }),
  }
})

beforeEach(() => {
  created.length = 0
  handlers.clear()
})

it('centers the guard prompt inside primary display work area', () => {
  expect(centeredPromptBounds()).toEqual({
    x: Math.round((1280 - GUARD_PROMPT_SIZE.width) / 2),
    y: Math.round((760 - GUARD_PROMPT_SIZE.height) / 2),
    width: GUARD_PROMPT_SIZE.width,
    height: GUARD_PROMPT_SIZE.height,
  })
})

it('only probes a live round, mutes immediately for that round and closes on expiry', async () => {
  vi.useFakeTimers()
  const probe = {
    getActiveWindow: vi.fn(async () => ({ hwnd: '101', processName: 'chrome', title: 'Home / X', minimized: false })),
    closeActiveTab: vi.fn(),
    minimizeWindow: vi.fn(),
  }
  const guard = new FocusGuard('', new EventEmitter() as BrowserWindow, { probe, pollMs: 60_000 })
  const remember = vi.fn(async () => {})
  const handle = guard.attach(remember)
  const first = { focusId: '1', focusEndsAt: Date.now() + 25_000, targets: { x: true, bilibili: true, keywords: [] } }
  try {
    await guard.pollOnce()
    handle.update(null)
    await guard.pollOnce()
    handle.update({ ...first, focusEndsAt: Date.now() })
    await guard.pollOnce()
    expect(probe.getActiveWindow).not.toHaveBeenCalled()
    expect(handlers.has('tb:guardPrompt:redeemPeace')).toBe(false)
    expect(handlers.has('tb:guardPrompt:enterEntertainment')).toBe(false)

    handle.update(first)
    await guard.pollOnce()
    const sender = created.at(-1)!.webContents
    await handlers.get('tb:guardPrompt:continueWatching')!({ sender, senderFrame: sender.mainFrame })
    expect(guard.isPromptOpen).toBe(false)
    expect(remember).toHaveBeenCalledWith('1')
    handle.update({ ...first, focusEndsAt: Date.now() + 30_000 })
    guard.resync()
    await guard.pollOnce()
    expect(probe.getActiveWindow).toHaveBeenCalledTimes(1)
    expect(probe.closeActiveTab).not.toHaveBeenCalled()
    expect(probe.minimizeWindow).not.toHaveBeenCalled()

    handle.update({ ...first, focusId: '2' })
    await guard.pollOnce()
    expect(guard.isPromptOpen).toBe(true)
    vi.advanceTimersByTime(25_000)
    expect(guard.isPromptOpen).toBe(false)
    expect(created.at(-1)!.destroyed).toBe(true)
    probe.getActiveWindow.mockClear()
    await guard.pollOnce()
    expect(probe.getActiveWindow).not.toHaveBeenCalled()
  } finally {
    guard.shutdown()
    vi.useRealTimers()
  }
})

it('discards a window probe that completes after a round is cancelled', async () => {
  const probe = {
    getActiveWindow: vi.fn(async () => ({ hwnd: '101', processName: 'chrome', title: 'Home / X', minimized: false })),
    closeActiveTab: vi.fn(),
    minimizeWindow: vi.fn(),
  }
  const guard = new FocusGuard('', new EventEmitter() as BrowserWindow, { probe })
  const handle = guard.attach()
  try {
    handle.update({ focusId: 'live', focusEndsAt: Date.now() + 60_000, targets: { x: true, bilibili: true, keywords: [] } })
    const pending = guard.pollOnce()
    handle.update(null)
    await pending
    expect(guard.isPromptOpen).toBe(false)
    expect(created).toHaveLength(0)
  } finally {
    guard.shutdown()
  }
})

it('stops browser by closing tab first, falls back to minimize if still matching, and minimizes desktop app directly', async () => {
  let active: ActiveWindowInfo | null = { hwnd: '101', processName: 'chrome', title: 'Home / X - Google Chrome', minimized: false }
  const closeActiveTab = vi.fn(async () => {
    // Case 1: tab actually closed -> title switched to New Tab
    active = { hwnd: '101', processName: 'chrome', title: 'New Tab - Google Chrome', minimized: false }
    return true
  })
  const minimizeWindow = vi.fn(async () => true)
  const probe: WindowProbe = {
    getActiveWindow: async () => active,
    inspectWindow: async () => active,
    closeActiveTab,
    minimizeWindow,
  }
  const main = new EventEmitter()
  const guard = new FocusGuard('', main as BrowserWindow, { probe, pollMs: 60_000, recheckDelayMs: 5 })
  const handle = guard.attach()
  handle.update({
    focusId: 'round',
    focusEndsAt: Date.now() + 60_000,
    targets: { x: true, bilibili: true, keywords: [] },
  })

  // Case 1: Browser tab closed cleanly -> no minimize fallback
  await guard.pollOnce()
  const win1 = created.at(-1)!
  expect(win1).toBeDefined()
  const invoke = (channel: string) => handlers.get(channel)!({
    sender: win1.webContents,
    senderFrame: win1.webContents.mainFrame,
  })
  await invoke('tb:guardPrompt:stop')
  expect(win1.destroyed).toBe(true)
  expect(closeActiveTab).toHaveBeenCalledWith('101')
  expect(minimizeWindow).not.toHaveBeenCalled()

  // Case 2: Browser tab still on X after Ctrl+W -> fallback to minimizeWindow
  active = { hwnd: '202', processName: 'msedge', title: 'Home / X - 个人 - Microsoft\u200b Edge', minimized: false }
  closeActiveTab.mockImplementationOnce(async () => true)
  await guard.pollOnce()
  const win2 = created.at(-1)!
  await handlers.get('tb:guardPrompt:stop')!({ sender: win2.webContents, senderFrame: win2.webContents.mainFrame })
  expect(closeActiveTab).toHaveBeenLastCalledWith('202')
  expect(minimizeWindow).toHaveBeenLastCalledWith('202')

  // Case 3: Bilibili desktop client -> directly minimizes without sending Ctrl+W
  active = { hwnd: '303', processName: 'bilibili', title: '哔哩哔哩', minimized: false }
  closeActiveTab.mockClear()
  minimizeWindow.mockClear()
  await guard.pollOnce()
  const win3 = created.at(-1)!
  await handlers.get('tb:guardPrompt:stop')!({ sender: win3.webContents, senderFrame: win3.webContents.mainFrame })
  expect(closeActiveTab).not.toHaveBeenCalled()
  expect(minimizeWindow).toHaveBeenCalledWith('303')

  // Case 4: Switching foreground away from X while inspectWindow still reports X in background closes prompt immediately
  const bgX: ActiveWindowInfo = { hwnd: '505', processName: 'chrome', title: 'Home / X - Google Chrome', minimized: false }
  let fg: ActiveWindowInfo | null = bgX
  const bgProbe: WindowProbe = {
    getActiveWindow: async () => fg,
    inspectWindow: async () => bgX,
    closeActiveTab,
    minimizeWindow,
  }
  const bgGuard = new FocusGuard('', new EventEmitter() as BrowserWindow, { probe: bgProbe, pollMs: 60_000, recheckDelayMs: 5 })
  bgGuard.attach().update({
    focusId: 'round',
    focusEndsAt: Date.now() + 60_000,
    targets: { x: true, bilibili: true, keywords: [] },
  })
  await bgGuard.pollOnce()
  const winBg = created.at(-1)!
  expect(winBg.destroyed).toBe(false)
  fg = { hwnd: '999', processName: 'Code', title: 'toolbox - Visual Studio Code', minimized: false }
  await bgGuard.pollOnce()
  expect(winBg.destroyed).toBe(true)
  bgGuard.shutdown()

  // Main window close tears down cleanly
  active = { hwnd: '404', processName: 'chrome', title: 'Home / X - Google Chrome', minimized: false }
  await guard.pollOnce()
  const win4 = created.at(-1)!
  main.emit('closed')
  expect(win4.destroyed).toBe(true)
})
