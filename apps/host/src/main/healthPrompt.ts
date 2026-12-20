import { join } from 'node:path'
import { BrowserWindow, ipcMain, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import type {
  ReflectionPromptControls,
  ReflectionPromptHandle,
  ReflectionPromptState,
} from '@toolbox/sdk'
import type { HealthPromptSnapshot } from '../bridge'
import { HOST_PAGE } from './protocols'
import { silent } from './runMode'
import { readJson, writeAtomic } from './storage'

const page = HOST_PAGE + '?mode=health-prompt'
export const HEALTH_PROMPT_SIZE = { width: 392, height: 184 } as const
const MARGIN = 18
export const HEALTH_PROMPT_LIMITS = { minWidth: 320, minHeight: 160, maxWidth: 720, maxHeight: 560 } as const
const boundsFile = 'health-prompt.json'
type SavedBounds = Partial<Rectangle> | null

export function readHealthPromptBounds(root: string) {
  return readJson<SavedBounds>(join(root, boundsFile), null).catch(() => null)
}

export function restoreHealthPromptBounds(saved: SavedBounds): Rectangle {
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) < 2 ** 30
  const width = valid(saved?.width) ? Math.min(HEALTH_PROMPT_LIMITS.maxWidth, Math.max(HEALTH_PROMPT_LIMITS.minWidth, saved!.width!)) : HEALTH_PROMPT_SIZE.width
  const height = valid(saved?.height) ? Math.min(HEALTH_PROMPT_LIMITS.maxHeight, Math.max(HEALTH_PROMPT_LIMITS.minHeight, saved!.height!)) : HEALTH_PROMPT_SIZE.height
  const area = screen.getPrimaryDisplay().workArea
  const x = valid(saved?.x) ? Math.max(area.x, Math.min(saved!.x!, area.x + Math.max(0, area.width - width)))
    : area.x + Math.max(0, area.width - width - MARGIN)
  const y = valid(saved?.y) ? Math.max(area.y, Math.min(saved!.y!, area.y + Math.max(0, area.height - height)))
    : area.y + Math.max(0, area.height - height - MARGIN)
  return { x, y, width: Math.min(width, area.width), height: Math.min(height, area.height) }
}

export function bottomRightPromptBounds(): Rectangle {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(HEALTH_PROMPT_SIZE.width, area.width)
  const height = Math.min(HEALTH_PROMPT_SIZE.height, area.height)
  return {
    x: area.x + Math.max(0, area.width - width - MARGIN),
    y: area.y + Math.max(0, area.height - height - MARGIN),
    width,
    height,
  }
}

export interface HealthPromptOptions {
  isGuardPromptOpen?: () => boolean
  root?: string
  savedBounds?: SavedBounds
}

export class HealthPromptManager {
  private readonly isGuardPromptOpen: () => boolean
  private readonly channels: string[] = []
  private readonly root?: string

  private window?: BrowserWindow
  private reflectionControls?: ReflectionPromptControls
  private pendingReflection: ReflectionPromptState | null = null
  private stopped = false
  private bounds: SavedBounds
  private saveTimer?: ReturnType<typeof setTimeout>
  private writing = Promise.resolve()

  constructor(private readonly dist: string, main: BrowserWindow, options: HealthPromptOptions = {}) {
    this.isGuardPromptOpen = options.isGuardPromptOpen ?? (() => false)
    this.root = options.root
    this.bounds = options.savedBounds ?? null

    const commands = {
      snapshot: () => this.snapshot(),
      ready: () => {
        if (!this.snapshot() || !this.window || this.window.isDestroyed()) return
        if (!silent) this.window.showInactive()
      },
      reflectionOpen: () => this.handleReflectionOpen(),
      reflectionSnooze: () => this.handleReflectionSnooze(),
      reflectionDismiss: () => this.handleReflectionDismiss(),
    }
    for (const [name, command] of Object.entries(commands)) {
      const channel = 'tb:healthPrompt:' + name
      this.channels.push(channel)
      ipcMain.handle(channel, event => {
        const wc = this.window?.webContents
        if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || event.senderFrame?.url !== page) {
          throw new Error('Unauthorized health prompt sender')
        }
        return command()
      })
    }

    main.once('closed', () => this.shutdown())
    nativeTheme.on('updated', this.repaint)
    screen.on('display-removed', this.reposition)
    screen.on('display-metrics-changed', this.reposition)
  }

  attachReflectionPrompt(controls: ReflectionPromptControls): ReflectionPromptHandle {
    this.reflectionControls = controls
    return {
      show: prompt => {
        if (this.stopped || this.reflectionControls !== controls) return
        this.pendingReflection = { ...prompt }
        this.syncWindow()
      },
      hide: () => {
        if (this.stopped || this.reflectionControls !== controls) return
        if (!this.pendingReflection) return
        this.pendingReflection = null
        this.syncWindow()
      },
      dispose: () => {
        if (this.reflectionControls !== controls) return
        this.reflectionControls = undefined
        this.pendingReflection = null
        this.syncWindow()
      },
    }
  }

  resync() {
    if (this.stopped) return
    this.syncWindow()
  }

  snapshot(): HealthPromptSnapshot | null {
    if (this.stopped || this.isGuardPromptOpen() || !this.pendingReflection) return null
    const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    return {
      kind: 'reflection_prompt',
      date: this.pendingReflection.date,
      time: this.pendingReflection.time,
      pendingCount: this.pendingReflection.pendingCount,
      totalCount: this.pendingReflection.totalCount,
      theme,
    }
  }

  private background() {
    return nativeTheme.shouldUseDarkColors ? '#1B1A18' : '#FFFFFF'
  }

  private readonly repaint = () => {
    const state = this.snapshot()
    if (this.window && !this.window.isDestroyed() && state) {
      this.window.setBackgroundColor(this.background())
      this.window.webContents.send('tb:healthPrompt:changed', state)
    }
  }

  private readonly reposition = () => {
    if (this.window && !this.window.isDestroyed()) {
      this.window.setBounds(restoreHealthPromptBounds(this.bounds ?? this.window.getBounds?.() ?? null))
    }
  }

  private syncWindow() {
    const state = this.snapshot()
    if (!state) {
      this.destroyWindow()
      return
    }
    if (this.window && !this.window.isDestroyed()) {
      this.reposition()
      this.repaint()
      if (!silent) this.window.showInactive()
      return
    }
    const bounds = restoreHealthPromptBounds(this.bounds)
    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      roundedCorners: true,
      show: false,
      alwaysOnTop: !silent,
      skipTaskbar: true,
      resizable: true,
      thickFrame: true,
      minWidth: HEALTH_PROMPT_LIMITS.minWidth,
      minHeight: HEALTH_PROMPT_LIMITS.minHeight,
      maxWidth: HEALTH_PROMPT_LIMITS.maxWidth,
      maxHeight: HEALTH_PROMPT_LIMITS.maxHeight,
      focusable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: this.background(),
      title: 'Toolbox 提醒',
      webPreferences: {
        preload: join(this.dist, 'healthPromptPreload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        offscreen: silent,
        disableDialogs: silent,
        backgroundThrottling: !silent,
      },
    })
    this.window = win
    const actual = win.getBounds?.()
    if (actual && (actual.width !== bounds.width || actual.height !== bounds.height)) win.setBounds(bounds)
    if (!silent) win.setAlwaysOnTop(true, 'floating')
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.once('render-process-gone', () => {
      if (this.window === win) this.destroyWindow()
    })
    win.once('closed', () => {
      this.remember()
      if (this.window === win) this.window = undefined
    })
    win.on('move', this.remember)
    win.on('resize', this.remember)
    win.on('close', this.remember)
    void win.loadURL(page).catch(error => {
      if (this.window !== win) return
      console.warn(error)
      this.destroyWindow()
    })
  }

  private destroyWindow() {
    const win = this.window
    this.window = undefined
    if (win && !win.isDestroyed()) win.destroy()
  }

  private readonly remember = () => {
    if (!this.window || this.window.isDestroyed() || !this.window.getBounds) return
    this.bounds = this.window.getBounds()
    if (!this.root) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      const bounds = this.bounds
      this.writing = this.writing.then(() => writeAtomic(join(this.root!, boundsFile), JSON.stringify(bounds))).catch(() => undefined)
    }, 200)
  }

  private handleReflectionOpen() {
    this.pendingReflection = null
    this.syncWindow()
    this.reflectionControls?.openToday()
  }

  private async handleReflectionSnooze() {
    this.pendingReflection = null
    this.syncWindow()
    await this.reflectionControls?.snooze()
  }

  private handleReflectionDismiss() {
    this.pendingReflection = null
    this.syncWindow()
    this.reflectionControls?.dismiss()
  }

  shutdown() {
    if (this.stopped) return
    this.stopped = true
    this.reflectionControls = undefined
    this.pendingReflection = null
    this.destroyWindow()
    nativeTheme.off('updated', this.repaint)
    screen.off('display-removed', this.reposition)
    screen.off('display-metrics-changed', this.reposition)
    for (const channel of this.channels) ipcMain.removeHandler(channel)
    this.remember()
  }
}
