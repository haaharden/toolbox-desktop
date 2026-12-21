import { join } from 'node:path'
import { BrowserWindow, ipcMain, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import type { FocusGuardControls, FocusGuardHandle, FocusGuardState } from '@toolbox/sdk'
import type { GuardPromptSnapshot } from '../bridge'
import { GuardStateMachine, matchGuardWindow } from './guardLogic'
import type { ActiveGuardPrompt, WindowProbe } from './guardLogic'
import { HOST_PAGE } from './protocols'
import { silent } from './runMode'
import { noopWindowProbe, Win32WindowProbe } from './winWindowProbe'
import { readJson, writeAtomic } from './storage'

const page = HOST_PAGE + '?mode=guard-prompt'
export const GUARD_PROMPT_SIZE = { width: 460, height: 340 } as const
export const GUARD_PROMPT_LIMITS = { minWidth: 360, minHeight: 260, maxWidth: 900, maxHeight: 760 } as const
const boundsFile = 'guard-prompt.json'
type SavedBounds = Partial<Rectangle> | null

export function readGuardPromptBounds(root: string) {
  return readJson<SavedBounds>(join(root, boundsFile), null).catch(() => null)
}

export function restoreGuardPromptBounds(saved: SavedBounds): Rectangle {
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) < 2 ** 30
  const width = valid(saved?.width) ? Math.min(GUARD_PROMPT_LIMITS.maxWidth, Math.max(GUARD_PROMPT_LIMITS.minWidth, saved!.width!)) : GUARD_PROMPT_SIZE.width
  const height = valid(saved?.height) ? Math.min(GUARD_PROMPT_LIMITS.maxHeight, Math.max(GUARD_PROMPT_LIMITS.minHeight, saved!.height!)) : GUARD_PROMPT_SIZE.height
  const area = screen.getPrimaryDisplay().workArea
  const x = valid(saved?.x) ? Math.max(area.x, Math.min(saved!.x!, area.x + Math.max(0, area.width - width)))
    : area.x + Math.round((area.width - width) / 2)
  const y = valid(saved?.y) ? Math.max(area.y, Math.min(saved!.y!, area.y + Math.max(0, area.height - height)))
    : area.y + Math.round((area.height - height) / 2)
  return { x, y, width: Math.min(width, area.width), height: Math.min(height, area.height) }
}
const DEFAULT_POLL_MS = 1_500
const PROMPT_POLL_MS = 350
const DEFAULT_RECHECK_DELAY_MS = 250

function localDayKey(ms: number): string {
  const d = new Date(ms)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

export function centeredPromptBounds(): Rectangle {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(GUARD_PROMPT_SIZE.width, area.width)
  const height = Math.min(GUARD_PROMPT_SIZE.height, area.height)
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  }
}

export interface FocusGuardOptions {
  probe?: WindowProbe
  pollMs?: number
  recheckDelayMs?: number
  clock?: () => number
  onPromptStateChange?: (open: boolean) => void
  root?: string
  savedBounds?: SavedBounds
}

export class FocusGuard {
  private readonly probe: WindowProbe
  private readonly ownsProbe: boolean
  private readonly pollMs: number
  private readonly recheckDelayMs: number
  private readonly clock: () => number
  private readonly onPromptStateChange?: (open: boolean) => void
  private readonly machine = new GuardStateMachine()
  private readonly channels: string[] = []
  private window?: BrowserWindow
  private controls?: FocusGuardControls
  private state: FocusGuardState | null = null
  private pollTimer?: ReturnType<typeof setTimeout>
  private peaceTimer?: ReturnType<typeof setTimeout>
  private polling = false
  private handlingAction = false
  private stopped = false
  private bounds: SavedBounds
  private readonly root?: string
  private saveTimer?: ReturnType<typeof setTimeout>
  private writing = Promise.resolve()

  constructor(private readonly dist: string, main: BrowserWindow, options: FocusGuardOptions = {}) {
    this.clock = options.clock ?? Date.now
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS
    this.recheckDelayMs = options.recheckDelayMs ?? DEFAULT_RECHECK_DELAY_MS
    this.onPromptStateChange = options.onPromptStateChange
    this.root = options.root
    this.bounds = options.savedBounds ?? null
    if (options.probe) {
      this.probe = options.probe
      this.ownsProbe = false
    } else if (silent || process.platform !== 'win32') {
      this.probe = noopWindowProbe
      this.ownsProbe = false
    } else {
      this.probe = new Win32WindowProbe(this.clock)
      this.ownsProbe = true
    }

    const commands: Record<string, (...args: unknown[]) => unknown> = {
      snapshot: () => this.snapshot(),
      ready: () => {
        if (!this.machine.activePrompt || !this.window || this.window.isDestroyed()) return
        if (!silent) {
          this.window.show()
          this.window.focus()
        }
      },
      stop: () => this.handleStop(),
      continueWatching: () => this.handleContinue(),
      enterEntertainment: () => this.handleEnterEntertainment(),
      redeemPeace: (minutes: unknown) => this.handleRedeemPeace(minutes),
      openRewards: () => this.handleOpenRewards(),
    }
    for (const [name, command] of Object.entries(commands)) {
      const channel = 'tb:guardPrompt:' + name
      this.channels.push(channel)
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        const wc = this.window?.webContents
        if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || event.senderFrame?.url !== page) {
          throw new Error('Unauthorized guard prompt sender')
        }
        return command(...args)
      })
    }
    main.once('closed', () => this.shutdown())
    nativeTheme.on('updated', this.repaint)
    screen.on('display-removed', this.recenter)
    screen.on('display-metrics-changed', this.recenter)
  }

  attach(controls: FocusGuardControls): FocusGuardHandle {
    this.release()
    this.controls = controls
    return {
      update: state => {
        if (!this.stopped && this.controls === controls) this.update(state)
      },
      dispose: () => {
        if (this.controls === controls) this.release()
      },
    }
  }

  private release() {
    this.controls = undefined
    this.state = null
    this.machine.resetPasses()
    this.clearTimers()
    this.destroyWindow()
    this.stopIdleProbe()
  }

  private clearTimers() {
    clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    clearTimeout(this.peaceTimer)
    this.peaceTimer = undefined
  }

  private stopIdleProbe() {
    if (this.ownsProbe && this.probe instanceof Win32WindowProbe) {
      this.probe.stopIdle()
    }
  }

  private update(next: FocusGuardState) {
    const prev = this.state
    this.state = next
    const now = this.clock()
    const wasPeace = prev !== null && prev.peaceUntil > now
    const isPeace = next.peaceUntil > now
    if (!next.guardEnabled || next.inBreak || isPeace) {
      if (wasPeace && !isPeace) this.machine.resetPasses()
      else if (!next.guardEnabled || isPeace) this.machine.resetPasses()
      else this.machine.dismissWithoutPass()
      this.destroyWindow()
    } else if (wasPeace && !isPeace) {
      this.machine.resetPasses()
    } else if (this.machine.activePrompt) {
      this.repaint()
    }
    this.syncScheduling()
  }

  private shouldPoll(now = this.clock()): boolean {
    const s = this.state
    return !this.stopped && !!s && s.guardEnabled && !s.inBreak && now >= s.peaceUntil
  }

  private syncScheduling() {
    this.clearTimers()
    const s = this.state
    if (this.stopped || !s || !s.guardEnabled || s.inBreak) {
      this.stopIdleProbe()
      return
    }
    const now = this.clock()
    if (now < s.peaceUntil) {
      this.stopIdleProbe()
      const delay = Math.min(2_147_483_647, Math.max(1, s.peaceUntil - now))
      this.peaceTimer = setTimeout(() => {
        this.peaceTimer = undefined
        this.machine.resetPasses()
        this.syncScheduling()
      }, delay)
      return
    }
    this.scheduleNextPoll(this.pollMs)
  }

  private scheduleNextPoll(delayMs: number) {
    clearTimeout(this.pollTimer)
    if (!this.shouldPoll()) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = undefined
      void this.pollOnce()
    }, delayMs)
  }

  private getPromptHwnd(): string | null {
    const win = this.window
    if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') return null
    try {
      const buf = win.getNativeWindowHandle()
      if (buf.length >= 8) return buf.readBigInt64LE(0).toString()
      if (buf.length >= 4) return String(buf.readInt32LE(0))
    } catch {
      return null
    }
    return null
  }

  async pollOnce() {
    if (this.polling || this.handlingAction || !this.shouldPoll()) return
    this.polling = true
    try {
      const s = this.state
      if (!s) return
      const win = await this.probe.getActiveWindow()
      const now = this.clock()
      const current = this.state
      if (!current || this.stopped || this.handlingAction) return
      const match = matchGuardWindow(win, current.targets)
      const activePrompt = this.machine.activePrompt
      if (activePrompt) {
        const promptHwnd = this.getPromptHwnd()
        if (promptHwnd !== null && win?.hwnd === promptHwnd) {
          if (this.probe.inspectWindow) {
            const targetWindow = await this.probe.inspectWindow(activePrompt.hwnd)
            const targetMatch = matchGuardWindow(targetWindow, current.targets)
            if (targetMatch?.targetId !== activePrompt.targetId) {
              this.machine.dismissWithoutPass()
              this.destroyWindow()
              return
            }
          }
        } else if (!match || win?.hwnd !== activePrompt.hwnd || match.targetId !== activePrompt.targetId) {
          this.machine.dismissWithoutPass()
          this.destroyWindow()
          return
        }
      }
      const decision = this.machine.evaluate(match, {
        now,
        dayKey: localDayKey(now),
        guardEnabled: current.guardEnabled,
        peaceUntil: current.peaceUntil,
        inBreak: current.inBreak,
      })
      if (decision.action === 'close') {
        this.destroyWindow()
      } else if (decision.action === 'show') {
        this.openPrompt(decision.prompt)
      }
    } catch {
      // Probe failures are tolerated and retried with probe-level backoff.
    } finally {
      this.polling = false
      if (this.shouldPoll()) this.scheduleNextPoll(this.isPromptOpen ? PROMPT_POLL_MS : this.pollMs)
    }
  }

  private snapshot(): GuardPromptSnapshot | null {
    const prompt = this.machine.activePrompt
    const s = this.state
    if (!prompt || !s) return null
    return {
      targetId: prompt.targetId,
      label: prompt.label,
      kind: prompt.kind,
      reason: prompt.reason,
      cooldownSeconds: prompt.cooldownSeconds,
      openedAt: prompt.openedAt,
      todayCount: prompt.todayCount,
      continueStreak: prompt.continueStreak,
      peaceCost: s.peaceCost,
      balance: s.balance,
      quotaRemainingMs: s.entertainmentRemainingMs,
      quotaTotalMs: s.entertainmentTotalMs,
      quotaDailyMs: s.entertainmentDailyRemainingMs,
      quotaBankMs: s.entertainmentBankMs,
      unitMinutes: s.entertainmentUnitMinutes,
      pricePoints: s.entertainmentPricePoints,
      theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    }
  }

  private background() {
    return nativeTheme.shouldUseDarkColors ? '#1B1A18' : '#FFFFFF'
  }

  private readonly repaint = () => {
    const state = this.snapshot()
    if (this.window && !this.window.isDestroyed() && state) {
      this.window.setBackgroundColor(this.background())
      this.window.webContents.send('tb:guardPrompt:changed', state)
    }
  }

  private readonly recenter = () => {
    if (this.window && !this.window.isDestroyed()) {
      this.window.setBounds(restoreGuardPromptBounds(this.bounds ?? this.window.getBounds()))
    }
  }

  private openPrompt(_prompt: ActiveGuardPrompt) {
    if (this.window && !this.window.isDestroyed()) {
      this.recenter()
      this.repaint()
      if (!silent) {
        this.window.show()
        this.window.focus()
      }
      return
    }
    const bounds = restoreGuardPromptBounds(this.bounds)
    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      roundedCorners: true,
      show: false,
      alwaysOnTop: !silent,
      skipTaskbar: true,
      resizable: true,
      thickFrame: true,
      minWidth: GUARD_PROMPT_LIMITS.minWidth,
      minHeight: GUARD_PROMPT_LIMITS.minHeight,
      maxWidth: GUARD_PROMPT_LIMITS.maxWidth,
      maxHeight: GUARD_PROMPT_LIMITS.maxHeight,
      focusable: !silent,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: this.background(),
      title: '全局防沉迷提醒',
      webPreferences: {
        preload: join(this.dist, 'guardPromptPreload.cjs'),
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
    this.onPromptStateChange?.(true)
    if (!silent) win.setAlwaysOnTop(true, 'screen-saver')
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.once('render-process-gone', () => {
      if (this.window === win) this.destroyWindow()
    })
    win.once('closed', () => {
      this.remember()
      if (this.window === win) this.window = undefined
      if (!this.handlingAction) this.machine.dismissWithoutPass()
    })
    win.on('move', this.remember)
    win.on('resize', this.remember)
    win.on('close', this.remember)
    win.on('blur', () => {
      if (this.window === win && this.shouldPoll()) this.scheduleNextPoll(0)
    })
    void win.loadURL(page).catch(error => {
      if (this.window !== win) return
      console.warn(error)
      this.destroyWindow()
    })
  }

  private async handleStop() {
    if (this.handlingAction) return
    const prompt = this.machine.chooseStop()
    if (!prompt) return
    this.handlingAction = true
    try {
      this.destroyWindow()
      if (prompt.kind === 'app') {
        await this.probe.minimizeWindow(prompt.hwnd)
        return
      }
      const closed = await this.probe.closeActiveTab(prompt.hwnd)
      if (!closed) {
        await this.probe.minimizeWindow(prompt.hwnd)
        return
      }
      if (this.recheckDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, this.recheckDelayMs))
      }
      if (this.stopped) return
      const s = this.state
      const after = await (this.probe.inspectWindow?.(prompt.hwnd) ?? this.probe.getActiveWindow())
      if (after && !after.minimized && s) {
        const still = matchGuardWindow(after, s.targets)
        if (still?.targetId === prompt.targetId) {
          await this.probe.minimizeWindow(prompt.hwnd)
        }
      }
    } finally {
      this.handlingAction = false
      if (this.shouldPoll()) this.scheduleNextPoll(this.pollMs)
    }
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

  private async handleContinue() {
    if (this.handlingAction) return
    this.handlingAction = true
    try {
      const res = this.machine.chooseContinue(this.clock())
      if (!res) return
      this.destroyWindow()
    } finally {
      this.handlingAction = false
      if (this.shouldPoll()) this.scheduleNextPoll(this.pollMs)
    }
  }

  private async handleEnterEntertainment() {
    if (this.handlingAction || !this.controls?.enterEntertainment) return
    this.handlingAction = true
    try {
      const { peaceUntil, remainingMs, totalMs } = await this.controls.enterEntertainment()
      this.machine.resetPasses()
      if (this.state) {
        this.state = {
          ...this.state,
          peaceUntil,
          entertainmentRemainingMs: remainingMs,
          entertainmentTotalMs: totalMs,
        }
      }
      this.destroyWindow()
    } finally {
      this.handlingAction = false
      this.syncScheduling()
    }
  }

  private async handleRedeemPeace(minutes: unknown) {
    if (this.handlingAction || !this.controls) return
    this.handlingAction = true
    try {
      const selectedMinutes = minutes === undefined ? 30 : minutes
      if (typeof selectedMinutes !== 'number' || !Number.isInteger(selectedMinutes)) throw new Error('安心玩时长无效')
      const { peaceUntil, balance } = await this.controls.redeemPeace(selectedMinutes, true)
      this.machine.resetPasses()
      if (this.state) {
        this.state = { ...this.state, peaceUntil, balance }
      }
      this.destroyWindow()
    } finally {
      this.handlingAction = false
      this.syncScheduling()
    }
  }

  private handleOpenRewards() {
    if (this.stopped) return
    this.controls?.openRewards?.()
    this.destroyWindow()
  }

  get isPromptOpen(): boolean {
    return Boolean(this.machine.activePrompt || (this.window && !this.window.isDestroyed()))
  }

  private destroyWindow() {
    const win = this.window
    this.window = undefined
    if (win && !win.isDestroyed()) win.destroy()
    this.onPromptStateChange?.(false)
  }

  resync() {
    if (this.stopped) return
    this.syncScheduling()
  }

  shutdown() {
    if (this.stopped) return
    this.stopped = true
    this.release()
    if (this.ownsProbe) this.probe.dispose?.()
    nativeTheme.off('updated', this.repaint)
    screen.off('display-removed', this.recenter)
    screen.off('display-metrics-changed', this.recenter)
    for (const channel of this.channels) ipcMain.removeHandler(channel)
  }
}
