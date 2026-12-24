import { silent } from './runMode'
import { BrowserWindow, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import { join } from 'node:path'
import type { WindowState } from '../bridge'
import { readJson, writeAtomic } from './storage'
import { fitToWorkArea } from './workArea'
import { HOST_PAGE } from './protocols'

const minWidth = 440
const minHeight = 540
const captionHeight = 34
const resizeFrame = 16
const minCaptionWidth = 120
const defaultSize = { width: 1200, height: 780 }
const backgroundColor = () => nativeTheme.shouldUseDarkColors ? '#151513' : '#F8F7F3'

function isWorkAreaBounds(bounds: Rectangle, area: Rectangle) {
  // Windows can include the invisible resize frame in maximized bounds.
  return Math.abs(bounds.x - area.x) <= resizeFrame && Math.abs(bounds.y - area.y) <= resizeFrame
    && bounds.width >= area.width && bounds.width <= area.width + resizeFrame * 2
    && bounds.height >= area.height && bounds.height <= area.height + resizeFrame * 2
}

export function restoreBounds(saved: Partial<Rectangle>): Rectangle {
  const { x, y, width, height } = saved
  const valid = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isInteger(value) && Math.abs(value) < 2 ** 30
  const size = {
    width: valid(width) && width >= minWidth ? width : defaultSize.width,
    height: valid(height) && height >= minHeight ? height : defaultSize.height,
  }
  const bounds = valid(x) && valid(y) && width === size.width && height === size.height ? { x, y, ...size } : undefined
  const matched = bounds && screen.getDisplayMatching(bounds).workArea
  if (bounds && matched && isWorkAreaBounds(bounds, matched)) {
    const width = Math.min(defaultSize.width, Math.max(minWidth, matched.width - 48), matched.width)
    const height = Math.min(defaultSize.height, Math.max(minHeight, matched.height - 48), matched.height)
    return { width, height, x: matched.x + Math.round((matched.width - width) / 2), y: matched.y + Math.round((matched.height - height) / 2) }
  }
  if (bounds && screen.getAllDisplays().some(({ workArea: area }) =>
    bounds.x >= area.x - resizeFrame && bounds.y >= area.y && bounds.y + captionHeight <= area.y + area.height
    && Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= minCaptionWidth)) {
    return bounds
  }
  return fitToWorkArea(bounds, size, 'center')
}

type SavedWindow = Partial<Rectangle & WindowState> | null
export function readWindowBounds(root: string) {
  return readJson<SavedWindow>(join(root, 'window.json'), null).catch(() => null)
}

export function createWindow(dist: string, root: string, saved: SavedWindow, changed: () => void) {
  const file = join(root, 'window.json')
  let bounds = restoreBounds(saved ?? {})
  let maximized = saved?.maximized === true
  let fullscreenTransition = false
  let restoreMaximized = maximized
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let writing = Promise.resolve()
  const window = new BrowserWindow({
    ...bounds, minWidth, minHeight, show: false, frame: false, thickFrame: true,
    alwaysOnTop: false, skipTaskbar: silent, focusable: !silent, resizable: true, maximizable: !silent, fullscreenable: !silent,
    backgroundColor: backgroundColor(), title: 'Toolbox Next', icon: join(dist, 'icon.png'),
    webPreferences: {
      preload: join(dist, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      offscreen: silent, backgroundThrottling: !silent, disableDialogs: silent,
    },
  })
  const initial = window.getNormalBounds()
  if (!isWorkAreaBounds(initial, screen.getDisplayMatching(initial).workArea)) bounds = restoreBounds(initial)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key !== 'F11' || input.alt || input.control || input.meta || input.shift) return
    event.preventDefault()
    if (input.type === 'keyDown' && !input.isAutoRepeat) toggleFullscreen()
  })

  let idleTrimTimer: ReturnType<typeof setTimeout> | undefined
  function cancelIdleTrim() {
    if (idleTrimTimer) {
      clearTimeout(idleTrimTimer)
      idleTrimTimer = undefined
    }
  }
  function scheduleIdleTrim() {
    cancelIdleTrim()
    idleTrimTimer = setTimeout(() => {
      idleTrimTimer = undefined
      if (window.isDestroyed() || !window.isMinimized()) return
      try {
        window.webContents.navigationHistory?.clear()
        void window.webContents.session.clearHostResolverCache().catch(() => {})
        void window.webContents.session.clearCache().catch(() => {})
      } catch { /* ignore trim errors */ }
    }, 10_000)
  }

  const repaint = () => window.setBackgroundColor(backgroundColor())
  nativeTheme.on('updated', repaint)
  window.once('closed', () => {
    cancelIdleTrim()
    nativeTheme.off('updated', repaint)
  })
  window.on('minimize', scheduleIdleTrim)
  window.on('restore', cancelIdleTrim)
  window.on('show', cancelIdleTrim)
  window.on('focus', cancelIdleTrim)
  window.on('move', rememberBounds)
  window.on('resize', rememberBounds)
  window.on('maximize', stateChanged)
  window.on('unmaximize', stateChanged)
  window.on('enter-full-screen', () => {
    restoreMaximized = maximized
    fullscreenTransition = false
    changed()
  })
  window.on('leave-full-screen', () => {
    if (!silent && restoreMaximized && !window.isMaximized()) window.maximize()
    fullscreenTransition = false
    stateChanged()
  })

  function save() {
    const state = JSON.stringify({ ...bounds, maximized })
    writing = writing.catch(() => {}).then(() => writeAtomic(file, state))
    return writing
  }
  function scheduleSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { void save().catch(console.warn) }, 200)
  }
  function rememberBounds() {
    if (fullscreenTransition || window.isFullScreen() || window.isMaximized() || window.isMinimized()) return
    const current = window.getNormalBounds()
    if (!isWorkAreaBounds(current, screen.getDisplayMatching(current).workArea)) bounds = restoreBounds(current)
    scheduleSave()
  }
  function stateChanged() {
    if (!fullscreenTransition && !window.isFullScreen()) {
      maximized = window.isMaximized()
      if (maximized) scheduleSave()
      else rememberBounds()
    }
    changed()
  }
  function show() {
    if (silent) return
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    // Windows can honor a launcher’s SW_HIDE flag on the first ShowWindow call.
    if (process.platform === 'win32' && !window.isVisible()) window.show()
    window.focus()
  }
  function minimize() { if (!silent && !window.isDestroyed()) window.minimize() }
  function toggle() {
    if (window.isDestroyed()) return
    if (window.isVisible() && window.isFocused() && !window.isMinimized()) minimize()
    else show()
  }
  function toggleMaximize() {
    if (silent) return
    if (window.isFullScreen() || fullscreenTransition) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
  }
  function toggleFullscreen() {
    if (silent) return
    if (fullscreenTransition) return
    const fullscreen = window.isFullScreen()
    fullscreenTransition = true
    window.setFullScreen(!fullscreen)
  }

  return {
    window, show, minimize, toggle, toggleMaximize, toggleFullscreen,
    close: () => { if (!window.isDestroyed()) window.close() },
    state: (): WindowState => ({ maximized, fullscreen: window.isFullScreen() }),
    load: () => window.loadURL(HOST_PAGE),
    launch() {
      if (silent) return
      if (!maximized) { show(); return }
      // On Windows maximize already shows the hidden window. A separate show
      // can paint its normal bounds before snapping to the maximized frame.
      window.maximize()
      if (process.platform !== 'win32' && !window.isVisible()) window.show()
      window.focus()
    },
    async stop() { cancelIdleTrim(); clearTimeout(saveTimer); await save() },
  }
}
