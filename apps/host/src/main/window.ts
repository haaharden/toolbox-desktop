import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { readJson, writeAtomic } from './storage'
import { HOST_PAGE } from './protocols'

const minWidth = 440
const minHeight = 540
const defaultSize = { width: 528, height: 660 }

export async function createWindow(dist: string, root: string, changed: () => void) {
  const file = join(root, 'window.json')
  const saved = await readJson(file, defaultSize).catch(() => defaultSize)
  let size = saved ?? defaultSize
  let pinned = false
  let blurLock = false
  let quitting = false
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  const window = new BrowserWindow({
    ...defaultSize, minWidth, minHeight, show: false, frame: false,
    alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#f2f2f7', title: 'Toolbox',
    webPreferences: { preload: join(dist, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.on('close', event => { if (!quitting) { event.preventDefault(); hide() } })
  window.on('blur', () => { if (!pinned && !blurLock) hide() })
  window.on('resize', () => {
    if (!window.isVisible()) return
    size = window.getBounds()
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => { void save().catch(console.warn) }, 200)
  })
  window.webContents.on('did-start-loading', () => { blurLock = false })

  function save() { return writeAtomic(file, JSON.stringify({ width: size.width, height: size.height })) }
  function show() {
    if (!window.isVisible()) {
      const { workArea: area } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const width = Math.round(Math.max(minWidth, Math.min(Number(size.width) || defaultSize.width, area.width)))
      const height = Math.round(Math.max(minHeight, Math.min(Number(size.height) || defaultSize.height, area.height)))
      window.setBounds({
        width, height, x: area.x + Math.max(0, Math.round((area.width - width) / 2)),
        y: area.y + Math.max(0, Math.round((area.height - height) * 0.36)),
      })
      window.show()
    }
    window.focus()
  }
  function hide() { blurLock = false; window.hide() }

  return {
    window, show, hide,
    load: () => window.loadURL(HOST_PAGE),
    toggle: () => { if (window.isVisible()) hide(); else show() },
    isPinned: () => pinned,
    setPinned(value: boolean) { pinned = value; changed() },
    setBlurLock(value: boolean) { blurLock = value },
    async stop() { quitting = true; clearTimeout(resizeTimer); await save() },
  }
}
