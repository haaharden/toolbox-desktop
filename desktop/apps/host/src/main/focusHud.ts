import { silent } from './runMode'
import { join } from 'node:path'
import { BrowserWindow, ipcMain, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import type { FocusHudControls, FocusHudHandle, FocusTimer } from '@toolbox/sdk'
import { hudPresets } from '../bridge'
import type { HudSize, HudSnapshot } from '../bridge'
import { HOST_PAGE } from './protocols'
import { readJson, writeAtomic } from './storage'
import { fitToWorkArea } from './workArea'

const page = HOST_PAGE + '?mode=focus-hud'
const filename = 'focus-hud.json'
const limits = { minWidth: 148, minHeight: 48, maxWidth: 380, maxHeight: 140 }
type SavedBounds = Partial<Rectangle> | null

export function readFocusHudBounds(root: string) {
  return readJson<SavedBounds>(join(root, filename), null).catch(() => null)
}

export function restoreHudBounds(saved: SavedBounds): Rectangle {
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) < 2 ** 30
  const { x, y, width, height } = saved ?? {}
  const size = {
    width: valid(width) ? Math.min(limits.maxWidth, Math.max(limits.minWidth, width)) : hudPresets.M.width,
    height: valid(height) ? Math.min(limits.maxHeight, Math.max(limits.minHeight, height)) : hudPresets.M.height,
  }
  return fitToWorkArea(valid(x) && valid(y) ? { x, y, ...size } : undefined, size, 'top-right')
}

export class FocusHud {
  private window?: BrowserWindow
  private controls?: FocusHudControls
  private timer: FocusTimer | null = null
  private stopped = false
  private hovered = false
  private pointerTimer?: ReturnType<typeof setInterval>
  private saveTimer?: ReturnType<typeof setTimeout>
  private fade?: ReturnType<typeof setInterval>
  private writing = Promise.resolve()
  private readonly channels: string[] = []

  constructor(private readonly dist: string, private readonly root: string, private bounds: SavedBounds,
    main: BrowserWindow, focusMain: () => void) {
    const commands = {
      snapshot: () => this.snapshot(),
      ready: () => {
        if (!this.timer || !this.window) return
        if (!silent) this.window.showInactive()
        // Windows routes pointer movement over a draggable caption outside Chromium.
        clearInterval(this.pointerTimer)
        this.pointerTimer = setInterval(() => this.trackPointer(), 100)
        this.trackPointer()
      },
      hideHud: () => this.destroy(),
      focusMain,
      stopFocus: () => this.timer && this.controls?.stop(),
      setPresetSize: (preset: unknown) => {
        if (typeof preset !== 'string' || !Object.hasOwn(hudPresets, preset)) throw new Error('无效的浮窗尺寸')
        if (!this.window) return
        const bounds = this.window.getBounds()
        const size = hudPresets[preset as HudSize]
        // Keep the current monitor and the right edge when switching sizes.
        const x = bounds.x + bounds.width - size.width
        this.window.setBounds(fitToWorkArea(bounds, size, 'top-right', { ...bounds, x }))
      },
    }
    for (const [name, command] of Object.entries(commands)) {
      const channel = 'tb:focusHud:' + name
      this.channels.push(channel)
      ipcMain.handle(channel, (event, ...args) => {
        const wc = this.window?.webContents
        if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || event.senderFrame?.url !== page) {
          throw new Error('Unauthorized focus HUD sender')
        }
        return command(args[0])
      })
    }
    main.once('closed', () => this.shutdown())
    nativeTheme.on('updated', this.repaint)
    screen.on('display-removed', this.refit)
    screen.on('display-metrics-changed', this.refit)
  }

  attach(controls: FocusHudControls): FocusHudHandle {
    this.release()
    this.controls = controls
    return {
      update: timer => { if (!this.stopped && this.controls === controls) this.update(timer) },
      show: () => { if (!this.stopped && this.controls === controls && this.timer) this.open() },
      dispose: () => { if (this.controls === controls) this.release() },
    }
  }

  private release() {
    this.controls = undefined
    this.timer = null
    this.destroy()
  }

  private snapshot(): HudSnapshot | null {
    return this.timer && { ...this.timer, hovered: this.hovered, theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' }
  }

  private trackPointer() {
    if (!this.window) return
    const bounds = this.window.getBounds()
    const { x, y } = screen.getCursorScreenPoint()
    const hovered = x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height
    if (hovered === this.hovered) return
    this.hovered = hovered
    const state = this.snapshot()
    if (state) this.window.webContents.send('tb:focusHud:changed', state)
  }

  private readonly repaint = () => {
    const state = this.snapshot()
    if (this.window && state) {
      this.window.setBackgroundColor(this.background())
      this.window.webContents.send('tb:focusHud:changed', state)
    }
  }

  private background() { return nativeTheme.shouldUseDarkColors ? '#1B1A18' : '#FFFFFF' }

  private update(timer: FocusTimer | null) {
    const old = this.timer
    this.timer = timer
    if (timer && timer.startedAt !== old?.startedAt) this.open()
    else if (
      timer &&
      (timer.todaySeconds !== old?.todaySeconds ||
        timer.peaceUntil !== old?.peaceUntil ||
        timer.peacePausedRemainingMs !== old?.peacePausedRemainingMs)
    ) this.repaint()
    else if (!timer && old && this.window) {
      const began = Date.now()
      this.fade = setInterval(() => {
        const opacity = 1 - (Date.now() - began) / 120
        if (opacity <= 0) this.destroy()
        else this.window?.setOpacity(opacity)
      }, 16)
    }
  }

  private open() {
    clearInterval(this.fade)
    if (this.window) {
      this.window.setOpacity(1)
      this.repaint()
      return
    }
    // An opaque frameless window keeps the native Windows resize frame and DWM corners.
    const bounds = restoreHudBounds(this.bounds)
    const win = new BrowserWindow({
      ...bounds, ...limits, frame: false, thickFrame: true, roundedCorners: true,
      show: false, alwaysOnTop: !silent, skipTaskbar: true, resizable: true, focusable: !silent,
      minimizable: false, maximizable: false, fullscreenable: false,
      backgroundColor: this.background(), title: '专注计时',
      webPreferences: { preload: join(this.dist, 'focusHudPreload.cjs'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, spellcheck: false, offscreen: silent, disableDialogs: silent, backgroundThrottling: !silent },
    })
    // On fractional Windows scaling the native resize frame can enlarge the
    // initial window by a few DIPs. Correct it before showing or saving it again.
    const actual = win.getBounds()
    if (actual.width !== bounds.width || actual.height !== bounds.height) win.setBounds(bounds)
    this.window = win
    if (!silent) win.setAlwaysOnTop(true, 'floating')
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.once('render-process-gone', () => { if (this.window === win) this.destroy() })
    win.on('move', this.remember)
    win.on('resize', this.remember)
    win.on('close', this.remember)
    win.once('closed', () => {
      clearInterval(this.fade)
      clearInterval(this.pointerTimer)
      this.hovered = false
      this.window = undefined
      this.controls?.visibilityChanged(false)
    })
    this.controls?.visibilityChanged(true)
    void win.loadURL(page).catch(error => {
      if (this.window !== win) return
      console.warn(error)
      this.destroy()
    })
  }

  private readonly remember = () => {
    if (!this.window || this.window.isDestroyed()) return
    this.bounds = this.window.getBounds()
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.save(), 200)
  }

  private save() {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const data = JSON.stringify(this.bounds)
    this.writing = this.writing.then(() => writeAtomic(join(this.root, filename), data)).catch(console.warn)
  }

  private readonly refit = () => {
    if (this.window) this.window.setBounds(restoreHudBounds(this.window.getBounds()))
  }

  private destroy() {
    clearInterval(this.fade)
    if (this.window) {
      this.remember()
      this.window.destroy()
    }
  }

  shutdown() {
    if (this.stopped) return
    this.stopped = true
    this.release()
    if (this.saveTimer) this.save()
    nativeTheme.off('updated', this.repaint)
    screen.off('display-removed', this.refit)
    screen.off('display-metrics-changed', this.refit)
    for (const channel of this.channels) ipcMain.removeHandler(channel)
  }

  flushed() { return this.writing }
}
