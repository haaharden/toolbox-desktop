import { BrowserWindow, nativeTheme, screen } from 'electron'
import type { Rectangle } from 'electron'
import { join } from 'node:path'
import type { WindowState } from '../bridge'
import { readJson, writeAtomic } from './storage'
import { HOST_PAGE } from './protocols'

const minWidth = 440
const minHeight = 540
const defaultSize = { width: 1200, height: 780 }
const backgroundColor = () => nativeTheme.shouldUseDarkColors ? '#111215' : '#F6F6F3'

function restoreBounds(saved: Partial<Rectangle>): Rectangle {
  const { x, y, width, height } = saved
  const valid = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isInteger(value) && Math.abs(value) < 2 ** 30
  const size = {
    width: valid(width) && width >= minWidth ? width : defaultSize.width,
    height: valid(height) && height >= minHeight ? height : defaultSize.height,
  }
  if (valid(x) && valid(y) && width === size.width && height === size.height
    && screen.getAllDisplays().some(({ workArea: area }) =>
      x < area.x + area.width && y < area.y + area.height && x + width > area.x && y + height > area.y)) {
    return { x, y, ...size }
  }
  const { workArea: area } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  size.width = Math.max(minWidth, Math.min(size.width, area.width))
  size.height = Math.max(minHeight, Math.min(size.height, area.height))
  return {
    ...size,
    x: area.x + Math.max(0, Math.round((area.width - size.width) / 2)),
    y: area.y + Math.max(0, Math.round((area.height - size.height) / 2)),
  }
}

export async function createWindow(dist: string, root: string, changed: () => void) {
  const file = join(root, 'window.json')
  const saved = await readJson<Partial<Rectangle & WindowState> | null>(file, null).catch(() => null)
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
    webPreferences: { preload: join(dist, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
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
