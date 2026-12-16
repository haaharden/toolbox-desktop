import assert from 'node:assert/strict'
import { app, BrowserWindow } from 'electron'
import { silent } from '../../apps/host/src/main/runMode'

// Installed before launch, including for windows closed before the last check.
export function verifySilentWindows() {
  if (!silent) return
  let count = 0
  const violations: string[] = []
  app.on('browser-window-focus', (_, window) => violations.push(window.id + ': application focus'))
  app.on('browser-window-created', (_, window) => {
    count++
    const id = window.id
    const inspect = () => {
      if (!window.isDestroyed() && (window.isVisible() || window.isFocused())) violations.push(id + ': visible or focused')
    }
    inspect()
    if (window.isFocusable() || !window.webContents.isOffscreen()) violations.push(id + ': unsafe options')
    for (const event of ['show', 'focus', 'restore', 'maximize', 'enter-full-screen'] as const) {
      window.on(event as 'show', () => violations.push(id + ': ' + event))
    }
    // Fail closed even if a future path calls into Electron directly.
    for (const method of ['show', 'showInactive', 'restore', 'focus', 'maximize', 'minimize', 'setFullScreen', 'moveTop']) {
      Object.defineProperty(window, method, { value: () => { violations.push(id + ': ' + method + '()') } })
    }
    window.on('close', inspect)
  })
  app.once('will-quit', () => {
    if (!count || violations.length || BrowserWindow.getFocusedWindow()) {
      console.error('Silent window regression', { count, violations })
      app.exit(1)
      return
    }
    console.log('Silent windows verified', count, 'offscreen windows, no show or focus')
  })
}

export function assertSilent(window: BrowserWindow) {
  assert(window.webContents.isOffscreen() && !window.isVisible() && !window.isFocused() && !window.isFocusable())
}
