import { join } from 'node:path'
import { BrowserWindow, ipcMain, nativeTheme, powerMonitor, screen } from 'electron'
import type { Rectangle } from 'electron'
import type {
  ReflectionPromptControls,
  ReflectionPromptHandle,
  ReflectionPromptState,
  SedentaryControls,
  SedentaryHandle,
  SedentaryHostInput,
  SedentaryStatus,
} from '@toolbox/sdk'
import type { HealthPromptSnapshot } from '../bridge'
import { HOST_PAGE } from './protocols'
import { silent } from './runMode'
import { readJson, writeAtomic } from './storage'
import {
  DEFAULT_SEDENTARY_INTERVAL_MIN,
  SEDENTARY_LONG_IDLE_SEC,
  SEDENTARY_MAX_FOCUS_DELAY_MS,
  SEDENTARY_REST_MS,
  SEDENTARY_SNOOZE_MS,
  SedentaryStateMachine,
} from './sedentaryLogic'

const page = HOST_PAGE + '?mode=health-prompt'
export const HEALTH_PROMPT_SIZE = { width: 392, height: 184 } as const
const MARGIN = 18
const DEFAULT_POLL_MS = 15_000
const DEFAULT_SLEEP_GAP_MS = 180_000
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

/** Stable identity for one completed sedentary rest. */
export function sedentaryRestDoneKey(restStartedAt: number): string {
  return 'sedentary-rest:' + restStartedAt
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
  clock?: () => number
  getSystemIdleTime?: () => number
  pollMs?: number
  longIdleSec?: number
  restMs?: number
  snoozeMs?: number
  maxFocusDelayMs?: number
  sleepGapMs?: number | null
  isGuardPromptOpen?: () => boolean
  root?: string
  savedBounds?: SavedBounds
  notifyRestDone?: (event: { key: string; restStartedAt: number; restEndedAt: number }) => void
}

type RestDoneEvent = { key: string; restStartedAt: number; restEndedAt: number }

export class HealthPromptManager {
  private readonly clock: () => number
  private readonly getSystemIdleTime: () => number
  private readonly pollMs: number
  private readonly isGuardPromptOpen: () => boolean
  private readonly notifyRestDone?: (event: RestDoneEvent) => void
  private readonly machine: SedentaryStateMachine
  private readonly channels: string[] = []

  private window?: BrowserWindow
  private tickTimer?: ReturnType<typeof setTimeout>
  private sedentaryControls?: SedentaryControls
  private reflectionControls?: ReflectionPromptControls
  private sedentaryInput: SedentaryHostInput = {
    enabled: false,
    intervalMinutes: DEFAULT_SEDENTARY_INTERVAL_MIN,
    focusActive: false,
  }
  private pendingReflection: ReflectionPromptState | null = null
  private lastSedentaryStatus: SedentaryStatus | null = null
  private handledRestDoneKey: string | null = null
  private locked = false
  private suspended = false
  private stopped = false
  private bounds: SavedBounds
  private readonly root?: string
  private saveTimer?: ReturnType<typeof setTimeout>
  private writing = Promise.resolve()

  constructor(private readonly dist: string, main: BrowserWindow, options: HealthPromptOptions = {}) {
    this.clock = options.clock ?? Date.now
    this.getSystemIdleTime = options.getSystemIdleTime ?? (() => {
      try { return powerMonitor.getSystemIdleTime() } catch { return 0 }
    })
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS
    this.isGuardPromptOpen = options.isGuardPromptOpen ?? (() => false)
    this.notifyRestDone = options.notifyRestDone
    this.root = options.root
    this.bounds = options.savedBounds ?? null
    this.machine = new SedentaryStateMachine({
      longIdleSec: options.longIdleSec ?? SEDENTARY_LONG_IDLE_SEC,
      restMs: options.restMs ?? SEDENTARY_REST_MS,
      snoozeMs: options.snoozeMs ?? SEDENTARY_SNOOZE_MS,
      maxFocusDelayMs: options.maxFocusDelayMs ?? SEDENTARY_MAX_FOCUS_DELAY_MS,
      sleepGapMs: options.sleepGapMs === undefined ? DEFAULT_SLEEP_GAP_MS : options.sleepGapMs,
    })

    const commands = {
      snapshot: () => this.snapshot(),
      ready: () => {
        if (!this.snapshot() || !this.window || this.window.isDestroyed()) return
        // Always showInactive so health/reflection reminders never steal keyboard focus.
        if (!silent) this.window.showInactive()
      },
      sedentaryRest: () => this.handleSedentaryRest(),
      sedentarySnooze: () => this.handleSedentarySnooze(),
      sedentaryActive: () => this.handleSedentaryActive(),
      sedentaryFinishRest: () => this.handleSedentaryFinishRest(),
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
    powerMonitor.on('lock-screen', this.handleLock)
    powerMonitor.on('unlock-screen', this.handleUnlock)
    powerMonitor.on('suspend', this.handleSuspend)
    powerMonitor.on('resume', this.handleResume)
  }

  attachSedentary(controls: SedentaryControls): SedentaryHandle {
    this.sedentaryControls = controls
    return {
      update: input => {
        if (this.stopped || this.sedentaryControls !== controls) return
        this.sedentaryInput = { ...input }
        this.machine.configure({ enabled: input.enabled, intervalMinutes: input.intervalMinutes }, this.clock())
        this.evaluate()
      },
      startRest: () => {
        if (this.stopped || this.sedentaryControls !== controls) return
        this.handleSedentaryRest()
      },
      finishRest: () => {
        if (this.stopped || this.sedentaryControls !== controls) return
        this.handleSedentaryFinishRest()
      },
      snooze: () => {
        if (this.stopped || this.sedentaryControls !== controls) return
        this.handleSedentarySnooze()
      },
      markActive: () => {
        if (this.stopped || this.sedentaryControls !== controls) return
        this.handleSedentaryActive()
      },
      dispose: () => {
        if (this.sedentaryControls !== controls) return
        this.sedentaryControls = undefined
        this.sedentaryInput = { enabled: false, intervalMinutes: DEFAULT_SEDENTARY_INTERVAL_MIN, focusActive: false }
        this.machine.configure({ enabled: false, intervalMinutes: DEFAULT_SEDENTARY_INTERVAL_MIN }, this.clock())
        this.clearTimer()
        this.syncWindow()
      },
    }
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

  readonly handleLock = () => {
    if (this.stopped) return
    this.locked = true
    this.machine.onLock(this.clock())
    this.clearTimer()
    this.publishSedentaryStatus(this.machine.snapshot(this.clock()))
    this.syncWindow()
  }

  readonly handleUnlock = () => {
    if (this.stopped) return
    this.locked = false
    this.machine.onUnlock(this.clock())
    this.evaluate()
  }

  readonly handleSuspend = () => {
    if (this.stopped) return
    this.suspended = true
    this.machine.onSuspend(this.clock())
    this.clearTimer()
    this.publishSedentaryStatus(this.machine.snapshot(this.clock()))
    this.syncWindow()
  }

  readonly handleResume = () => {
    if (this.stopped) return
    this.suspended = false
    this.machine.onResume(this.clock())
    this.evaluate()
  }

  resync() {
    if (this.stopped) return
    this.evaluate()
  }

  evaluate() {
    if (this.stopped) return
    const now = this.clock()
    const status = this.machine.evaluate({
      now,
      systemIdleSec: this.getSystemIdleTime(),
      locked: this.locked,
      suspended: this.suspended,
      focusActive: this.sedentaryInput.focusActive,
      guardPromptOpen: this.isGuardPromptOpen(),
    })
    this.publishSedentaryStatus(status)
    this.syncWindow()
    this.routeRestDone(status)
    this.scheduleNext(now)
  }

  /**
   * Prefer the actionable in-app card. A system toast is a fallback for cases
   * where the card cannot be shown, such as a guard prompt taking precedence.
   * The event key prevents repeated timer/resume callbacks from emitting a
   * second toast for the same completed rest.
   */
  private routeRestDone(status: SedentaryStatus) {
    if (status.phase !== 'rest_done' || status.restStartedAt === null || status.restEndsAt === null) return
    const key = sedentaryRestDoneKey(status.restStartedAt)
    if (this.handledRestDoneKey === key) return
    if (this.isGuardPromptOpen()) return
    if (this.hasActionableRestDonePrompt()) {
      this.handledRestDoneKey = key
      return
    }
    this.handledRestDoneKey = key
    this.notifyRestDone?.({ key, restStartedAt: status.restStartedAt, restEndedAt: status.restEndsAt })
  }

  private hasActionableRestDonePrompt() {
    return Boolean(
      this.window && !this.window.isDestroyed() && this.snapshot()?.kind === 'sedentary_rest_done',
    )
  }

  private publishSedentaryStatus(status: SedentaryStatus) {
    const prev = this.lastSedentaryStatus
    this.lastSedentaryStatus = status
    if (
      !prev ||
      prev.phase !== status.phase ||
      prev.enabled !== status.enabled ||
      prev.intervalMinutes !== status.intervalMinutes ||
      prev.sittingStartedAt !== status.sittingStartedAt ||
      prev.nextReminderAt !== status.nextReminderAt ||
      prev.restEndsAt !== status.restEndsAt ||
      Math.floor(prev.sittingSeconds / 30) !== Math.floor(status.sittingSeconds / 30)
    ) {
      this.sedentaryControls?.onStatus(status)
    }
  }

  private clearTimer() {
    clearTimeout(this.tickTimer)
    this.tickTimer = undefined
  }

  private scheduleNext(now: number) {
    this.clearTimer()
    if (this.stopped) return
    const delay = this.machine.nextCheckDelayMs(now, this.pollMs)
    if (delay === null) return
    this.tickTimer = setTimeout(() => {
      this.tickTimer = undefined
      this.evaluate()
    }, delay)
  }

  private snapshot(): HealthPromptSnapshot | null {
    if (this.stopped || this.locked || this.suspended || this.isGuardPromptOpen()) return null
    const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    const status = this.machine.snapshot(this.clock())
    // Active rest countdown or completion always takes precedence over reflection card, never stacking.
    if (status.phase === 'resting' && status.restStartedAt !== null && status.restEndsAt !== null) {
      return { kind: 'sedentary_resting', restStartedAt: status.restStartedAt, restEndsAt: status.restEndsAt, theme }
    }
    if (status.phase === 'rest_done') {
      return { kind: 'sedentary_rest_done', theme }
    }
    if (status.phase === 'prompt') {
      return {
        kind: 'sedentary_prompt',
        intervalMinutes: status.intervalMinutes,
        sittingSeconds: status.sittingSeconds,
        theme,
      }
    }
    if (this.pendingReflection) {
      return {
        kind: 'reflection_prompt',
        date: this.pendingReflection.date,
        time: this.pendingReflection.time,
        pendingCount: this.pendingReflection.pendingCount,
        totalCount: this.pendingReflection.totalCount,
        theme,
      }
    }
    return null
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
      // If the actionable card disappears without an action (manual close or
      // renderer failure), retry the same stable event through the OS fallback.
      // Normal action completion changes the state before the window closes,
      // so it does not create a second notification.
      if (!this.stopped) {
        const status = this.machine.snapshot(this.clock())
        if (status.phase === 'rest_done' && status.restStartedAt !== null && status.restEndsAt !== null) {
          this.handledRestDoneKey = null
          this.routeRestDone(status)
        }
      }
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

  private handleSedentaryRest() {
    const now = this.clock()
    this.machine.startRest(now)
    this.handledRestDoneKey = null
    this.publishSedentaryStatus(this.machine.snapshot(now))
    this.syncWindow()
    this.scheduleNext(now)
  }

  private handleSedentarySnooze() {
    const now = this.clock()
    this.machine.snooze(now)
    this.publishSedentaryStatus(this.machine.snapshot(now))
    this.syncWindow()
    this.scheduleNext(now)
  }

  private handleSedentaryActive() {
    const now = this.clock()
    this.machine.markActive(now)
    this.publishSedentaryStatus(this.machine.snapshot(now))
    this.syncWindow()
    this.scheduleNext(now)
  }

  private handleSedentaryFinishRest() {
    const now = this.clock()
    this.machine.finishRest(now)
    this.publishSedentaryStatus(this.machine.snapshot(now))
    this.syncWindow()
    this.scheduleNext(now)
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
    this.clearTimer()
    this.sedentaryControls = undefined
    this.reflectionControls = undefined
    this.pendingReflection = null
    this.destroyWindow()
    nativeTheme.off('updated', this.repaint)
    screen.off('display-removed', this.reposition)
    screen.off('display-metrics-changed', this.reposition)
    powerMonitor.off('lock-screen', this.handleLock)
    powerMonitor.off('unlock-screen', this.handleUnlock)
    powerMonitor.off('suspend', this.handleSuspend)
    powerMonitor.off('resume', this.handleResume)
    for (const channel of this.channels) ipcMain.removeHandler(channel)
    this.remember()
  }
}
