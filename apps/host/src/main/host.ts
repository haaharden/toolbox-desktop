import { join } from 'node:path'
import { app, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, session, shell, Tray } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Hotkeys } from './hotkeys'
import { PluginManager } from './pluginManager'
import { HOST_PAGE, installProtocols, registerSchemes } from './protocols'
import { readJson, SecretStore, writeAtomic } from './storage'
import { createWindow } from './window'
import type { Destination, HostSnapshot, Panel, Settings, ToolboxHost } from '../bridge'

const defaults: Settings = { theme: 'system', startOnLogin: false, accelerator: 'Ctrl+Alt+T' }
export const desktopCipher = {
  isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptString: (value: string) => safeStorage.encryptStringAsync(value),
  decryptString: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
}

function trayIcon() {
  const size = 32
  const bitmap = Buffer.alloc(size * size * 4)
  for (let y = 3; y < 29; y++) {
    for (let x = 3; x < 29; x++) {
      if ((x < 6 || x > 25) && (y < 6 || y > 25)) continue
      const white = x >= 9 && x <= 22 && (y === 12 || y === 21 || x === 9 || x === 22) && y >= 12 && y <= 21
        || x >= 13 && x <= 18 && y >= 9 && y <= 11 && (y === 9 || x === 13 || x === 18)
        || x >= 14 && x <= 17 && y >= 16 && y <= 17
      bitmap.set(white ? [0xf4, 0xfa, 0xff, 255] : [0x6b, 0x7f, 0, 255], (y * size + x) * 4)
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width: size, height: size, scaleFactor: 2 })
}

export async function launch(publicKey: string, dist = import.meta.dirname) {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  registerSchemes()
  let wake = false
  let open = () => { wake = true }
  app.on('second-instance', () => open())
  app.on('activate', () => open())
  await app.whenReady()
  app.setAppUserModelId('com.self.toolbox.desktop')
  session.defaultSession.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const root = app.getPath('userData')
  const file = join(root, 'settings.json')
  let settings = { ...defaults, ...await readJson<Partial<Settings>>(file, {}).catch(() => ({})) }
  nativeTheme.themeSource = settings.theme
  let destination: Destination | undefined
  let destinationId = 0
  const win = await createWindow(dist, root, () => changed())
  open = win.show
  const tray = new Tray(trayIcon())
  const secrets = new SecretStore(join(root, 'secrets'), desktopCipher)
  const notifications = new Set<Notification>()
  const hotkeys = new Hotkeys(globalShortcut)
  const select = (target: Destination) => {
    destination = target
    destinationId++
    changed()
    win.show()
  }
  const focus = (pluginId: string) => {
    if (manager.list().some(item => item.id === pluginId && item.enabled)) select({ pluginId })
  }
  const manager = new PluginManager({
    root, publicKey, changed, baselineDir: join(app.isPackaged ? process.resourcesPath : dist, 'baseline_plugins'),
    services: id => ({
      secrets: secrets.forPlugin(id),
      notify: ({ onClick, ...options }) => {
        if (!Notification.isSupported()) return
        const notification = new Notification(options)
        if (onClick) {
          const revision = manager.list().find(plugin => plugin.id === id)?.revision
          const release = () => { notifications.delete(notification) }
          notifications.add(notification)
          notification.once('close', release)
          notification.once('failed', release)
          notification.once('click', () => {
            release()
            if (manager.list().some(plugin => plugin.id === id && plugin.enabled && plugin.revision === revision)) {
              void Promise.resolve().then(onClick).catch(console.warn)
            }
          })
        }
        notification.show()
      },
      registerHotkey: (key, accelerator, callback) => hotkeys.register(id, key, accelerator, () => {
        void Promise.resolve().then(callback).catch(console.warn)
      }),
      unregisterHotkeys: () => hotkeys.unregister(id),
      window: { show: win.show, hide: win.hide, toggle: win.toggle, setPinned: win.setPinned, focusPlugin: focus },
      emit: (event, payload) => win.window.webContents.send('tb:event', id, event, payload),
    }),
  })

  function snapshot(): HostSnapshot {
    return { plugins: manager.list(), settings, pinned: win.isPinned(), destination, destinationId }
  }
  function changed() {
    if (!win.window.isDestroyed()) win.window.webContents.send('tb:snapshot', snapshot())
  }
  const useShortcut = (accelerator: string) => hotkeys.register('$host', 'toggle', accelerator, win.toggle)
  if (!useShortcut(settings.accelerator)) console.warn('Unable to register the Toolbox global shortcut:', settings.accelerator)
  const login = (enabled: boolean) => app.setLoginItemSettings({
    openAtLogin: enabled,
    args: app.isPackaged ? ['--silent'] : [app.getAppPath(), '--silent'],
  })
  let updating = Promise.resolve()
  function updateSettings(patch: Partial<Settings>) {
    const next = updating.then(async () => {
      const { theme = settings.theme, startOnLogin = settings.startOnLogin, accelerator = settings.accelerator } = patch
      if (!['system', 'light', 'dark'].includes(theme) || typeof startOnLogin !== 'boolean'
        || typeof accelerator !== 'string' || !accelerator.trim() || accelerator.length > 80) throw new Error('设置值无效')
      const addingShortcut = accelerator !== settings.accelerator
      if (addingShortcut && !useShortcut(accelerator)) throw new Error('快捷键无效或已被占用，原快捷键仍可使用')
      try {
        if (startOnLogin !== settings.startOnLogin) login(startOnLogin)
        await writeAtomic(file, JSON.stringify({ theme, startOnLogin, accelerator }))
      } catch (error) {
        if (addingShortcut) useShortcut(settings.accelerator)
        if (startOnLogin !== settings.startOnLogin) login(settings.startOnLogin)
        throw error
      }
      settings = { theme, startOnLogin, accelerator }
      nativeTheme.themeSource = theme
      changed()
    })
    updating = next.catch(() => {})
    return next
  }

  function showMenu() {
    const item = (label: string, panel: Panel) => ({ label, click: () => select({ panel }) })
    tray.popUpContextMenu(Menu.buildFromTemplate([
      { label: win.window.isVisible() ? '隐藏 Toolbox' : '显示 Toolbox', click: win.toggle },
      { label: '开机自启', type: 'checkbox', checked: settings.startOnLogin,
        click: ({ checked }) => void updateSettings({ startOnLogin: checked }).catch(console.warn) },
      { type: 'separator' }, item('插件管理', 'plugins'), item('全局设置', 'settings'),
      { type: 'separator' }, { label: '退出', click: () => app.quit() },
    ]))
  }
  tray.setToolTip('Toolbox')
  tray.on('click', win.toggle)
  tray.on('right-click', showMenu)

  const handlers = {
    snapshot: async () => snapshot(),
    install: async () => {
      win.setBlurLock(true)
      try {
        const result = await dialog.showOpenDialog(win.window, {
          title: '安装签名插件', filters: [{ name: 'Toolbox 插件', extensions: ['tbdx'] }], properties: ['openFile'],
        })
        const path = result.filePaths[0]
        if (result.canceled || !path) return false
        await manager.installFiles(path)
        return true
      } finally { win.setBlurLock(false) }
    },
    setEnabled: (id: string, enabled: boolean) => {
      if (typeof enabled !== 'boolean') throw new Error('插件状态无效')
      return manager.setEnabled(id, enabled)
    },
    uninstall: (id: string) => manager.uninstall(id),
    activate: async (id: string, revision: string) => {
      if (typeof revision !== 'string') throw new Error('缺少插件版本标识')
      await manager.activate(id, revision)
    },
    invoke: (id: string, revision: string, method: string, payload: unknown) => {
      if (typeof revision !== 'string' || typeof method !== 'string') throw new Error('插件调用无效')
      return manager.invoke(id, revision, method, payload)
    },
    updateSettings,
    openDataDir: async () => {
      const error = await shell.openPath(root)
      if (error) throw new Error(error)
    },
    show: win.show, hide: win.hide, toggle: win.toggle,
    setPinned: (value: boolean) => win.setPinned(value === true),
    setBlurLock: (value: boolean) => win.setBlurLock(value === true),
  } satisfies Omit<ToolboxHost, 'subscribe' | 'subscribeEvents'>
  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle('tb:' + method, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (event.sender !== win.window.webContents || event.senderFrame !== win.window.webContents.mainFrame
        || event.senderFrame?.url !== HOST_PAGE) throw new Error('Unauthorized Toolbox IPC sender')
      return (handler as (...payload: unknown[]) => unknown)(...args)
    })
  }

  let exiting = false
  app.on('before-quit', event => {
    if (exiting) return
    event.preventDefault()
    exiting = true
    globalShortcut.unregisterAll()
    const timeout = setTimeout(() => app.exit(0), 3000)
    void Promise.allSettled([manager.stop(), win.stop(), updating]).then(() => {
      clearTimeout(timeout)
      tray.destroy()
      app.quit()
    })
  })

  installProtocols(manager, join(dist, 'renderer'))
  await manager.start()
  await win.load()
  if (wake || !process.argv.includes('--silent')) win.show()
  return { manager, win, focus }
}
