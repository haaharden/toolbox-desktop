import { join } from 'node:path'
import { app, dialog, globalShortcut, ipcMain, nativeTheme, Notification, safeStorage, session, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Hotkeys } from './hotkeys'
import { PluginManager } from './pluginManager'
import { HOST_PAGE, installProtocols, registerSchemes } from './protocols'
import { readJson, SecretStore, writeAtomic } from './storage'
import { DEFAULT_UPDATE_REPO, Updater, validUpdateRepo } from './updater'
import { createWindow, readWindowBounds } from './window'
import type { Destination, HostSnapshot, Settings, ToolboxHost } from '../bridge'

const defaults: Settings = { theme: 'system', startOnLogin: false, accelerator: 'Ctrl+Alt+T', updateRepo: DEFAULT_UPDATE_REPO }
export const desktopCipher = {
  isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptString: (value: string) => safeStorage.encryptStringAsync(value),
  decryptString: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
}

export async function launch(publicKey: string, dist = import.meta.dirname) {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  registerSchemes()
  let open: (() => void) | undefined
  app.on('second-instance', () => open?.())
  app.on('activate', () => open?.())
  await app.whenReady()
  app.setAppUserModelId('com.self.toolbox.desktop')
  session.defaultSession.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const root = app.getPath('userData')
  const file = join(root, 'settings.json')
  const [savedSettings, savedWindow] = await Promise.all([
    readJson<Partial<Settings>>(file, {}).catch(() => ({})), readWindowBounds(root),
  ])
  let settings = { ...defaults, ...savedSettings }
  if (!validUpdateRepo(settings.updateRepo)) settings.updateRepo = defaults.updateRepo
  nativeTheme.themeSource = settings.theme
  let destination: Destination | undefined
  let destinationId = 0
  const win = createWindow(dist, root, savedWindow, () => changed())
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
      window: { show: win.show, hide: win.minimize, toggle: win.toggle, focusPlugin: focus },
      emit: (event, payload) => {
        if (!win.window.isDestroyed()) win.window.webContents.send('tb:event', id, event, payload)
      },
    }),
  })

  const updater = new Updater({
    version: app.getVersion(), repo: () => settings.updateRepo, tempDir: app.getPath('temp'), manager, changed,
    launchInstaller: async path => {
      const error = await shell.openPath(path)
      if (error) throw new Error(error)
    },
    openRelease: url => shell.openExternal(url),
    quit: () => { setImmediate(() => app.quit()) },
  })

  function snapshot(): HostSnapshot {
    return { plugins: manager.list(), settings, updates: updater.snapshot(), dataDir: root, windowState: win.state(), destination, destinationId }
  }
  function changed() {
    if (!win.window.isDestroyed()) win.window.webContents.send('tb:snapshot', snapshot())
  }
  const useShortcut = (accelerator: string) => hotkeys.register('$host', 'toggle', accelerator, win.toggle)
  if (!useShortcut(settings.accelerator)) console.warn('Unable to register the Toolbox global shortcut:', settings.accelerator)
  const login = (enabled: boolean) => app.setLoginItemSettings({
    openAtLogin: enabled,
    args: app.isPackaged ? [] : [app.getAppPath()],
  })
  if (settings.startOnLogin) login(true)
  let updating = Promise.resolve()
  function updateSettings(patch: Partial<Settings>) {
    const next = updating.then(async () => {
      const { theme = settings.theme, startOnLogin = settings.startOnLogin,
        accelerator = settings.accelerator, updateRepo = settings.updateRepo } = patch
      if (!['system', 'light', 'dark'].includes(theme) || typeof startOnLogin !== 'boolean'
        || typeof accelerator !== 'string' || !accelerator.trim() || accelerator.length > 80) throw new Error('设置值无效')
      if (!validUpdateRepo(updateRepo)) throw new Error('更新仓库格式应为 owner/repo')
      const nextSettings = { theme, startOnLogin, accelerator, updateRepo }
      const addingShortcut = accelerator !== settings.accelerator
      if (addingShortcut && !useShortcut(accelerator)) throw new Error('快捷键无效或已被占用，原快捷键仍可使用')
      try {
        if (startOnLogin !== settings.startOnLogin) login(startOnLogin)
        await writeAtomic(file, JSON.stringify(nextSettings))
      } catch (error) {
        if (addingShortcut) useShortcut(settings.accelerator)
        if (startOnLogin !== settings.startOnLogin) login(settings.startOnLogin)
        throw error
      }
      const repoChanged = updateRepo !== settings.updateRepo
      settings = nextSettings
      nativeTheme.themeSource = theme
      if (repoChanged) updater.notifyRepoChanged()
      else changed()
    })
    updating = next.catch(() => {})
    return next
  }

  const handlers = {
    snapshot: async () => snapshot(),
    install: async () => {
      const result = await dialog.showOpenDialog(win.window, {
        title: '安装签名插件', filters: [{ name: 'Toolbox 插件', extensions: ['tbdx'] }], properties: ['openFile'],
      })
      const path = result.filePaths[0]
      if (result.canceled || !path) return false
      await startup
      await manager.installFiles(path)
      return true
    },
    setEnabled: async (id: string, enabled: boolean) => {
      if (typeof enabled !== 'boolean') throw new Error('插件状态无效')
      await startup
      return manager.setEnabled(id, enabled)
    },
    uninstall: async (id: string) => { await startup; return manager.uninstall(id) },
    activate: async (id: string, revision: string) => {
      if (typeof revision !== 'string') throw new Error('缺少插件版本标识')
      await startup
      await manager.activate(id, revision)
    },
    invoke: async (id: string, revision: string, method: string, payload: unknown) => {
      if (typeof revision !== 'string' || typeof method !== 'string') throw new Error('插件调用无效')
      await startup
      return manager.invoke(id, revision, method, payload)
    },
    updateSettings,
    checkUpdates: async () => { await startup; return updater.checkUpdates() },
    installPluginUpdate: async (id: string) => { await startup; return updater.installPluginUpdate(id) },
    installPluginFromRepo: async (repo: string) => { await startup; return updater.installPluginFromRepo(repo) },
    installHostUpdate: async () => { await startup; return updater.installHostUpdate() },
    updateAll: async () => { await startup; return updater.updateAll() },
    openDataDir: async () => {
      const error = await shell.openPath(root)
      if (error) throw new Error(error)
    },
    show: win.show, toggle: win.toggle,
    minimize: async () => win.minimize(),
    toggleMaximize: async () => win.toggleMaximize(),
    toggleFullscreen: async () => win.toggleFullscreen(),
    close: async () => { setImmediate(win.close) },
  } satisfies Omit<ToolboxHost, 'subscribe' | 'subscribeEvents'>
  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle('tb:' + method, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (event.sender !== win.window.webContents || event.senderFrame !== win.window.webContents.mainFrame
        || event.senderFrame?.url !== HOST_PAGE) throw new Error('Unauthorized Toolbox IPC sender')
      return (handler as (...payload: unknown[]) => unknown)(...args)
    })
  }

  let exiting = false
  let updateTimer: ReturnType<typeof setTimeout> | undefined
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (exiting) return
    event.preventDefault()
    exiting = true
    clearTimeout(updateTimer)
    globalShortcut.unregisterAll()
    const timeout = setTimeout(() => app.exit(0), 3000)
    const stopped = Promise.allSettled([startup, updater.stop()]).then(() => manager.stop())
    void Promise.allSettled([stopped, win.stop(), updating]).then(() => {
      clearTimeout(timeout)
      app.quit()
    })
  })

  installProtocols(manager, join(dist, 'renderer'))
  open = win.show
  const shown = new Promise<void>(resolve => win.window.once('ready-to-show', () => {
    win.launch()
    resolve()
  }))
  const startup = manager.start()
  await Promise.all([win.load(), startup, shown])
  if (!exiting && !process.argv.includes('--toolbox-smoke')) {
    updateTimer = setTimeout(() => { void updater.checkUpdates().catch(() => {}) }, 4_000)
  }
  return { manager, win, focus }
}
