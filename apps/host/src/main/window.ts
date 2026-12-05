import { BrowserWindow, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import { join } from 'node:path'
import type { WindowState } from '../bridge'
import { readJson, writeAtomic } from './storage'
import { HOST_PAGE } from './protocols'

const minWidth = 440
const minHeight = 540
const captionHeight = 36
const minCaptionWidth = 120
const defaultSize = { width: 1200, height: 780 }
const backgroundColor = () => nativeTheme.shouldUseDarkColors ? '#1B1B19' : '#FAF9F6'

export function restoreBounds(saved: Partial<Rectangle>): Rectangle {
  const { x, y, width, height } = saved
  const valid = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isInteger(value) && Math.abs(value) < 2 ** 30
  const size = {
    width: valid(width) && width >= minWidth ? width : defaultSize.width,
    height: valid(height) && height >= minHeight ? height : defaultSize.height,
  }
  const bounds = valid(x) && valid(y) && width === size.width && height === size.height ? { x, y, ...size } : undefined
  if (bounds && screen.getAllDisplays().some(({ workArea: area }) =>
    bounds.y >= area.y && bounds.y + captionHeight <= area.y + area.height
    && Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= minCaptionWidth)) {
    return bounds
  }
  const matched = bounds && screen.getDisplayMatching(bounds).workArea
  const intersects = bounds && matched && bounds.x < matched.x + matched.width && bounds.y < matched.y + matched.height
    && bounds.x + bounds.width > matched.x && bounds.y + bounds.height > matched.y
  const area = intersects ? matched : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const fitted = { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) }
  const fitPosition = (position: number, start: number, space: number) => Math.min(Math.max(position, start), start + space)
  const horizontalSpace = area.width - fitted.width
  const verticalSpace = area.height - fitted.height
  return {
    ...fitted,
    x: intersects ? fitPosition(bounds.x, area.x, horizontalSpace) : area.x + Math.round(horizontalSpace / 2),
    y: intersects ? fitPosition(bounds.y, area.y, verticalSpace) : area.y + Math.round(verticalSpace / 2),
  }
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
    alwaysOnTop: false, skipTaskbar: false, resizable: true, maximizable: true, fullscreenable: true,
    backgroundColor: backgroundColor(), title: 'Toolbox', icon: join(dist, 'icon.png'),
    webPreferences: { preload: join(dist, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  bounds = window.getNormalBounds()
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key !== 'F11' || input.alt || input.control || input.meta || input.shift) return
    event.preventDefault()
    if (input.type === 'keyDown' && !input.isAutoRepeat) toggleFullscreen()
  })

  const repaint = () => window.setBackgroundColor(backgroundColor())
  nativeTheme.on('updated', repaint)
  window.once('closed', () => nativeTheme.off('updated', repaint))
  window.on('move', rememberBounds)
  window.on('resize', rememberBounds)
  window.on('maximize', stateChanged)
  window.on('unmaximize', stateChanged)
  window.on('enter-full-screen', fullscreenChanged)
  window.on('leave-full-screen', fullscreenChanged)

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
    bounds = window.getNormalBounds()
    scheduleSave()
  }
  function stateChanged() {
    if (!fullscreenTransition && !window.isFullScreen()) {
      maximized = window.isMaximized()
      scheduleSave()
    }
    changed()
  }
  function fullscreenChanged() {
    fullscreenTransition = false
    if (!window.isFullScreen() && restoreMaximized && !window.isMaximized()) window.maximize()
    stateChanged()
  }
  function show() {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    // Windows can honor a launcher’s SW_HIDE flag on the first ShowWindow call.
    if (process.platform === 'win32' && !window.isVisible()) window.show()
    window.focus()
  }
  function minimize() { if (!window.isDestroyed()) window.minimize() }
  function toggle() {
    if (window.isDestroyed()) return
    if (window.isVisible() && window.isFocused() && !window.isMinimized()) minimize()
    else show()
  }
  function toggleMaximize() {
    if (window.isFullScreen() || fullscreenTransition) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
  }
  function toggleFullscreen() {
    if (fullscreenTransition) return
    const fullscreen = window.isFullScreen()
    if (!fullscreen) restoreMaximized = window.isMaximized()
    fullscreenTransition = true
    window.setFullScreen(!fullscreen)
  }

  return {
    window, show, minimize, toggle, toggleMaximize, toggleFullscreen,
    close: () => { if (!window.isDestroyed()) window.close() },
    state: (): WindowState => ({ maximized: window.isMaximized(), fullscreen: window.isFullScreen() }),
    load: () => window.loadURL(HOST_PAGE),
    launch() { if (maximized) window.maximize(); show() },
    async stop() { clearTimeout(saveTimer); await save() },
  }
}
