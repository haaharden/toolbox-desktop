import { isolated } from './runMode'
import { RecoverySession } from './recoverySession'
import { openRecoveryWindow, restartToolbox } from './recoveryWindow'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { app, dialog, globalShortcut, ipcMain, nativeTheme, Notification, powerMonitor, safeStorage, session, shell } from 'electron'
import type { IpcMainInvokeEvent, NotificationConstructorOptions } from 'electron'
import { FocusHud, readFocusHudBounds } from './focusHud'
import { FocusGuard } from './focusGuard'
import type { FocusGuardOptions } from './focusGuard'
import { HealthPromptManager, readHealthPromptBounds } from './healthPrompt'
import { readGuardPromptBounds } from './focusGuard'
import type { HealthPromptOptions } from './healthPrompt'
import { Cloud } from './cloud'
import { Hotkeys } from './hotkeys'
import { PluginManager } from './pluginManager'
import type { BuiltinPlugin } from './pluginManager'
import { builtinPlugins } from './registry'
import { HOST_PAGE, installProtocols, registerSchemes } from './protocols'
import { readJson, SecretStore, writeAtomic } from './storage'
import { DEFAULT_UPDATE_REPO, Updater, validUpdateRepo } from './updater'
import { createWindow, readWindowBounds } from './window'
import type { Destination, HostSnapshot, Settings, ToolboxHost } from '../bridge'

export const APP_USER_MODEL_ID = 'com.self.toolbox.next'
export const APP_DISPLAY_NAME = 'Toolbox Next'
export const APP_ICON_BACKGROUND_COLOR = 'FF151513'
export const WINDOWS_AUMID_REG_KEY = `HKCU\\Software\\Classes\\AppUserModelId\\${APP_USER_MODEL_ID}`

const defaults: Settings = { theme: 'system', startOnLogin: false, accelerator: 'Ctrl+Alt+T', updateRepo: DEFAULT_UPDATE_REPO }
export const desktopCipher = {
  isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptString: (value: string) => safeStorage.encryptStringAsync(value),
  decryptString: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
}

export function areOsNotificationsDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TOOLBOX_DISABLE_OS_NOTIFICATIONS === '1'
}

export function resolveAppIconPath(dist: string): string | undefined {
  const bundled = join(dist, 'icon.png')
  const unpacked = join(dist.replace(/(^|[\\/])app\.asar(?=[\\/]|$)/i, '$1app.asar.unpacked'), 'icon.png')
  if (unpacked !== bundled && existsSync(unpacked)) return resolve(unpacked)
  if (!existsSync(bundled) || /(?:^|[\\/])app\.asar(?:[\\/]|$)/i.test(bundled)) return undefined
  return resolve(bundled)
}

export function shouldRegisterWindowsAumid(options?: {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  argv?: readonly string[]
}): boolean {
  const platform = options?.platform ?? process.platform
  const env = options?.env ?? process.env
  const argv = options?.argv ?? process.argv
  return platform === 'win32'
    && !areOsNotificationsDisabled(env)
    && env.NODE_ENV !== 'test'
    && !argv.includes('--toolbox-smoke')
}

export function buildWindowsAumidRegArgs(dist: string): string[][] {
  const iconPath = resolveAppIconPath(dist)
  const entries: Array<[string, string]> = [['DisplayName', APP_DISPLAY_NAME]]
  if (iconPath) {
    entries.push(['IconUri', iconPath], ['IconBackgroundColor', APP_ICON_BACKGROUND_COLOR])
  }
  return entries.map(([name, value]) => ['add', WINDOWS_AUMID_REG_KEY, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'])
}

type RegRunner = (file: string, args: readonly string[]) => Promise<unknown>

const defaultRegRunner: RegRunner = (file, args) => new Promise((resolvePromise, reject) => {
  execFile(file, args, { windowsHide: true, timeout: 5_000 }, error => {
    if (error) reject(error)
    else resolvePromise(undefined)
  })
})

export async function registerWindowsAumid(
  dist: string,
  options?: {
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    argv?: readonly string[]
    run?: RegRunner
  },
): Promise<boolean> {
  if (!shouldRegisterWindowsAumid(options)) return false
  const run = options?.run ?? defaultRegRunner
  try {
    for (const args of buildWindowsAumidRegArgs(dist)) {
      await run('reg.exe', args)
    }
    return true
  } catch {
    return false
  }
}

// Electron exposes Tag and Group on Windows, but Notification.remove is macOS-only.
export function notificationIdentity(plugin: string, key?: string) {
  if (plugin !== 'todo' || !key) return
  const reflection = /^reflection:(\d{4}-\d{2}-\d{2})$/.exec(key)
  if (reflection) return { id: 'r' + reflection[1]!.replaceAll('-', ''), groupId: 'todo-reflection' }
  const photo = /^meals:photo:(\d{4}-\d{2}-\d{2}):(breakfast|lunch|dinner)$/.exec(key)
  if (photo) return { id: 'p' + photo[1]!.replaceAll('-', '') + photo[2]![0], groupId: 'todo-photo' }
  const focusRound = /^focus-round:([\w.:-]{1,128})$/.exec(key)
  if (focusRound) return { id: 'f' + focusRound[1], groupId: 'todo-focus' }
  const weeklyReport = /^weekly-report:(\d{4}-\d{2}-\d{2})$/.exec(key)
  if (weeklyReport) return { id: 'w' + weeklyReport[1]!.replaceAll('-', ''), groupId: 'todo-weekly-report' }
}

export async function removeNotificationHistory(plugin: string, key: string, options?: Parameters<typeof registerWindowsAumid>[1]) {
  const identity = notificationIdentity(plugin, key)
  if (!identity || !shouldRegisterWindowsAumid(options)) return false
  const command = `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]::History.Remove('${identity.id}','${identity.groupId}','${APP_USER_MODEL_ID}')`
  try {
    const shellPath = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await (options?.run ?? defaultRegRunner)(shellPath, ['-NoProfile', '-NonInteractive', '-Command', command])
    return true
  } catch { return false }
}

export interface HostNotificationOptions {
  key?: string
  onFailed?: () => void
  title: string
  body: string
  silent?: boolean
  onClick?: () => void
}

export function showHostNotification(
  options: HostNotificationOptions,
  deps: {
    plugin?: string
    NotificationCtor?: typeof Notification
    notifications?: Set<Notification>
    canInvokeClick?: () => boolean
    env?: NodeJS.ProcessEnv
  } = {},
): Notification | undefined {
  const NotificationCtor = deps.NotificationCtor ?? Notification
  if (areOsNotificationsDisabled(deps.env) || !NotificationCtor.isSupported()) {
    options.onFailed?.()
    return undefined
  }
  const { onClick, title, body, silent } = options
  const notificationOptions: NotificationConstructorOptions = {
    title,
    body,
    ...notificationIdentity(deps.plugin ?? '', options.key),
    ...(silent !== undefined ? { silent } : {}),
  }
  const notification = new NotificationCtor(notificationOptions)
  if (onClick) {
    const notifications = deps.notifications
    const release = () => { notifications?.delete(notification) }
    notifications?.add(notification)
    notification.once('close', release)
    notification.once('failed', release)
    notification.once('click', () => {
      release()
      if (!deps.canInvokeClick || deps.canInvokeClick()) {
        void Promise.resolve().then(onClick).catch(console.warn)
      }
    })
  }
  if (options.onFailed) {
    const failed = options.onFailed
    notification.once('failed', failed)
    notification.once('show', () => notification.removeListener('failed', failed))
  }
  notification.show()
  return notification
}

function configureLeanChromium() {
  if (app.isReady()) return
  // Toolbox is a flat 2D productivity app; disabling GPU compositing and folding
  // the software compositor in-process removes the separate ~200MB Chromium GPU process.
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('in-process-gpu')
  app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,BackForwardCache,MediaRouter')
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-component-update')
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=96')
}

export interface LaunchOptions {
  guard?: FocusGuardOptions
  healthPrompt?: HealthPromptOptions
}

export async function launch(plugins: readonly BuiltinPlugin[] = builtinPlugins, dist = import.meta.dirname, options?: LaunchOptions) {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  configureLeanChromium()
  if (!isolated) app.setAppUserModelId(APP_USER_MODEL_ID)
  registerSchemes()
  if (!isolated) void registerWindowsAumid(dist)
  let open: (() => void) | undefined
  app.on('second-instance', () => open?.())
  app.on('activate', () => open?.())
  await app.whenReady()
  session.defaultSession.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  if (isolated) {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, cb) => cb({ cancel: true }))
    globalThis.fetch = async () => { throw Error('Offline profile') }
  }
  const root = app.getPath('userData')
  const recovery = new RecoverySession(root, app.getVersion(), async (dir, report) => {
    const todo = plugins.find(plugin => plugin.manifest.id === 'todo')
    const validate = (await todo?.load())?.default.validateLocalBackup
    if (!validate) throw Error('待办插件不可用，无法校验备份')
    await validate(dir, report)
  })
  if (await recovery.boot(process.argv.includes('--toolbox-recovery'))) {
    const safe = await openRecoveryWindow(dist, recovery)
    if (!isolated) open = () => safe.show()
    return
  }
  const file = join(root, 'settings.json')
  const [savedSettings, savedWindow, savedHud, savedHealth, savedGuard] = await Promise.all([
    readJson<Partial<Settings>>(file, {}).catch(() => ({})), readWindowBounds(root), readFocusHudBounds(root), readHealthPromptBounds(root), readGuardPromptBounds(root),
  ])
  let settings = { ...defaults, ...savedSettings }
  if (!validUpdateRepo(settings.updateRepo)) settings.updateRepo = defaults.updateRepo
  nativeTheme.themeSource = settings.theme
  let destination: Destination | undefined
  let destinationId = 0
  const win = createWindow(dist, root, savedWindow, () => changed())
  let launched = false
  let startupComplete = false
  const show = () => { if (launched) win.show() }
  const toggle = () => { if (launched) win.toggle() }
  const hud = new FocusHud(dist, root, savedHud, win.window, show)
  let healthPrompt!: HealthPromptManager
  const guard = new FocusGuard(dist, win.window, {
    ...options?.guard,
    root,
    savedBounds: savedGuard,
    onPromptStateChange: open => {
      options?.guard?.onPromptStateChange?.(open)
      healthPrompt?.resync()
    },
  })
  const secrets = new SecretStore(join(root, 'secrets'), desktopCipher)
  const notifications = new Set<Notification>()
  const notificationKeys = new WeakMap<Notification, { plugin: string; key: string }>()
  const activeNotificationKeys = new Map<string, Notification>()
  healthPrompt = new HealthPromptManager(dist, win.window, {
    ...options?.healthPrompt,
    root,
    savedBounds: savedHealth,
    isGuardPromptOpen: () => options?.healthPrompt?.isGuardPromptOpen?.() ?? guard.isPromptOpen,
  })
  const maskedHistory = new Set<string>()
  const hotkeys = new Hotkeys(isolated ? { register: () => true, unregister: () => {} } : globalShortcut)
  const select = (target: Destination) => {
    destination = target
    destinationId++
    changed()
    show()
  }
  const focus = (pluginId: string) => {
    if (manager.list().some(item => item.id === pluginId && item.enabled)) select({ pluginId })
  }
  const cloud: Cloud = new Cloud(join(root, 'drive'), secrets.forPlugin('cloud'),
    () => manager.adapters(), changed, () => select({ panel: 'settings' }), async url => { if (!isolated) await shell.openExternal(url) })
  const manager: PluginManager = new PluginManager({
    root, plugins, changed,
    services: id => ({
      // Restoring pending meal/article commands must not replay webhooks.
      secrets: recovery.paused ? {
        get: async () => undefined,
        set: async () => { throw Error('恢复后暂不可修改凭据') },
        delete: async () => { throw Error('恢复后暂不可修改凭据') },
      } : secrets.forPlugin(id),
      cloud: {
        owns: cloud.owns, active: cloud.active, edited: cloud.edited, sync: () => cloud.sync(), open: cloud.open,
        setHistoryDetailHidden(scopes, hidden) {
          for (const scope of scopes) {
            if (hidden) maskedHistory.add(scope)
            else maskedHistory.delete(scope)
          }
          changed()
        },
      },
      openPath: async directory => {
        if (isolated) throw Error('Offline profile')
        if (!isAbsolute(directory) || !(await stat(directory)).isDirectory()) throw new Error('目录无效')
        const error = await shell.openPath(directory)
        if (error) throw new Error(error)
      },
      notify: options => {
        if (isolated) return
        if (options.key) {
          const previous = activeNotificationKeys.get(id + '\u0000' + options.key)
          if (previous && notifications.has(previous)) return
          if (previous) activeNotificationKeys.delete(id + '\u0000' + options.key)
        }
        const revision = manager.list().find(plugin => plugin.id === id)?.revision
        const notification = showHostNotification(options, {
          plugin: id,
          notifications,
          canInvokeClick: () => manager.list().some(plugin => plugin.id === id && plugin.enabled && plugin.revision === revision),
        })
        if (notification && options.key) {
          notificationKeys.set(notification, { plugin: id, key: options.key })
          activeNotificationKeys.set(id + '\u0000' + options.key, notification)
        }
      },
      dismissNotifications: keys => {
        if (isolated) return
        for (const key of keys) {
          if (notificationIdentity(id, key)) void removeNotificationHistory(id, key)
        }
        for (const notification of notifications) {
          const owner = notificationKeys.get(notification)
          if (owner?.plugin === id && keys.has(owner.key)) notification.close()
        }
      },
      registerHotkey: (key, accelerator, callback) => hotkeys.register(id, key, accelerator, () => {
        void Promise.resolve().then(callback).catch(console.warn)
      }),
      unregisterHotkeys: () => hotkeys.unregister(id),
      window: { show, hide: win.minimize, toggle, focusPlugin: focus,
        pickImage: id === 'todo' && !isolated ? async () => {
          if (!win.window.isFocused()) return null
          const choice = await dialog.showOpenDialog(win.window, {
            title: '选择餐照', properties: ['openFile', 'dontAddToRecent'],
            filters: [{ name: '照片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
          })
          const path = choice.filePaths[0]
          if (!path || choice.canceled) return null
          const type = new Map([['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp']])
            .get(extname(path).toLowerCase())
          const info = await stat(path)
          if (!type || !info.isFile() || info.size > 24 * 1024 * 1024) throw Error('请选择 24 MB 以内的 JPG、PNG 或 WebP 照片。')
          return { bytes: await readFile(path), type }
        } : undefined,
        attachFocusHud: id === 'todo' ? controls => hud.attach(controls) : undefined,
        attachFocusGuard: id === 'todo' ? rememberMute => guard.attach(rememberMute) : undefined,
        attachReflectionPrompt: id === 'todo' ? controls => healthPrompt.attachReflectionPrompt(controls) : undefined },
      emit: (event, payload) => {
        if (!win.window.isDestroyed()) win.window.webContents.send('tb:event', id, event, payload)
      },
    }),
  })

  let installing = false
  const writers = new Set<Promise<unknown>>()
  const updater = new Updater({
    version: app.getVersion(), repo: () => settings.updateRepo, tempDir: join(root, 'update-staging'), changed,
    beforeInstall: async () => {
      // Close admission before the first await. The updater itself is not a
      // writer. On failure we relaunch rather than reuse stopped repositories.
      if (exiting || installing || recovery.running) throw Error('暂时无法安装')
      installing = true
      cloud.stop()
      await Promise.allSettled(writers)
      await cloud.drainForUpgrade()
      stopInputs()
      await manager.stop()
      await recovery.beforeInstall()
    },
    launchInstaller: async path => {
      const error = await shell.openPath(path)
      if (error) throw new Error(error)
    },
    openRelease: url => shell.openExternal(url),
    quit: () => { setImmediate(() => app.quit()) },
  })

  function snapshot(): HostSnapshot {
    const view = recovery.paused ? { ...cloud.view, recoveryPaused: true, rows: [] } : maskedHistory.size ? {
      ...cloud.view,
      rows: [], restricted: true,
      running: cloud.view.running ? '同步中' : undefined, error: cloud.view.error ? '同步暂停' : undefined,
    } : cloud.view
    return { plugins: manager.list(), settings, cloud: view, updates: updater.snapshot(), dataDir: root, windowState: win.state(), destination, destinationId }
  }
  function changed() {
    if (startupComplete && !win.window.isDestroyed()) win.window.webContents.send('tb:snapshot', snapshot())
  }
  const useShortcut = (accelerator: string) => hotkeys.register('$host', 'toggle', accelerator, toggle)
  if (!useShortcut(settings.accelerator)) console.warn('Unable to register the Toolbox global shortcut:', settings.accelerator)
  const login = (enabled: boolean) => !isolated && app.setLoginItemSettings({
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
      const nextSettings = { ...settings, theme, startOnLogin, accelerator, updateRepo }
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

  let markRendererReady!: () => void
  const rendererReady = new Promise<void>(resolve => { markRendererReady = resolve })
  const handlers = {
    snapshot: async () => { await startup; return snapshot() },
    rendererReady: async () => { markRendererReady() },
    setEnabled: async (id: string, enabled: boolean) => {
      if (typeof enabled !== 'boolean') throw new Error('插件状态无效')
      await startup
      await cloud.reconfigure(async () => {
        await manager.setEnabled(id, enabled)
        await manager.prepareCloud()
      })
    },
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
    cloud: async (...args) => {
      await startup
      if (recovery.paused) {
        if (args[0] === 'sync') return
        throw Error('本机恢复后云同步已暂停')
      }
      await cloud.command(...args)
    },
    restartForRecovery: async action => {
      if (isolated || exiting || updater.snapshot().host.status === 'downloading') throw Error('暂时无法重启')
      await recovery.request(action, restartToolbox)
    },
    updateSettings,
    checkUpdates: async () => { await startup; return updater.checkUpdates() },
    installHostUpdate: async () => {
      await startup
      try { return await updater.installHostUpdate() }
      catch (error) {
        if (installing && !exiting) {
          dialog.showErrorBox('未安装更新', '安装或升级前备份未完成，应用将重新启动。请检查磁盘空间、本机数据与外部写入后再试。')
          try { restartToolbox() } catch { app.quit() }
        }
        throw error
      }
    },
    openDataDir: async () => {
      const error = await shell.openPath(root)
      if (error) throw new Error(error)
    },
    show, toggle,
    minimize: async () => win.minimize(),
    toggleMaximize: async () => win.toggleMaximize(),
    toggleFullscreen: async () => win.toggleFullscreen(),
    close: async () => { setImmediate(win.close) },
  } satisfies Omit<ToolboxHost, 'subscribe' | 'subscribeEvents'>
  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle('tb:' + method, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (event.sender !== win.window.webContents || event.senderFrame !== win.window.webContents.mainFrame
        || event.senderFrame?.url !== HOST_PAGE) throw new Error('Unauthorized Toolbox IPC sender')
      if (isolated && ['cloud', 'checkUpdates', 'installHostUpdate', 'openDataDir'].includes(method)) throw Error('Offline profile')
      const call = handler as (...payload: unknown[]) => unknown
      if (installing && !['snapshot', 'minimize', 'show'].includes(method)) throw Error('正在备份和更新，请稍候')
      if (!['invoke', 'cloud', 'setEnabled', 'activate', 'updateSettings', 'restartForRecovery'].includes(method)) return call(...args)
      const writer = Promise.resolve(call(...args))
      writers.add(writer)
      return writer.finally(() => writers.delete(writer))
    })
  }

  const focusPlugins = () => { manager.hostActivity('focus'); void cloud.sync() }
  const unlockPlugins = () => manager.hostActivity('unlock')
  const suspendPlugins = () => manager.hostActivity('suspend')
  const resumePlugins = () => { manager.hostActivity('resume'); guard.resync(); void cloud.sync() }
  win.window.on('focus', focusPlugins)
  powerMonitor.on('unlock-screen', unlockPlugins)
  powerMonitor.on('suspend', suspendPlugins)
  powerMonitor.on('resume', resumePlugins)

  let exiting = false
  let stopped = false
  let updateTimer: ReturnType<typeof setTimeout> | undefined
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (stopped) return
    event.preventDefault()
    if (exiting) return
    exiting = true
    cloud.stop()
    stopInputs()
    const timeout = setTimeout(() => app.exit(0), 4_000)
    const stopPlugins = startup.catch(() => {}).then(() => manager.stop())
    void Promise.allSettled([stopPlugins, updater.stop(), win.stop(), hud.flushed(), updating]).then(() => {
      clearTimeout(timeout)
      stopped = true
      app.quit()
    })
  })

  let inputsStopped = false
  function stopInputs() {
    if (inputsStopped) return
    inputsStopped = true
    hud.shutdown()
    guard.shutdown()
    healthPrompt.shutdown()
    win.window.off('focus', focusPlugins)
    powerMonitor.off('unlock-screen', unlockPlugins)
    powerMonitor.off('suspend', suspendPlugins)
    powerMonitor.off('resume', resumePlugins)
    clearTimeout(updateTimer)
    if (!isolated) globalShortcut.unregisterAll()
  }

  installProtocols(join(dist, 'renderer'), root, scope => !maskedHistory.has(scope)
    && manager.list().some(plugin => plugin.id === 'todo' && plugin.status === 'active'))
  open = show
  const readyToShow = new Promise<void>(resolve => { win.window.once('ready-to-show', resolve) })
  const startup = (recovery.paused ? Promise.resolve() : cloud.load()).then(() => manager.start()).then(async () => {
    if (!recovery.paused) {
      await manager.prepareCloud()
      await cloud.start()
    }
    startupComplete = true
  })
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined
  const fallback = new Promise<void>(resolve => { fallbackTimer = setTimeout(resolve, 800) })
  const hydrated = Promise.race([Promise.allSettled([startup, rendererReady]), fallback])
    .finally(() => clearTimeout(fallbackTimer))
  const shown = Promise.all([readyToShow, hydrated]).then(() => {
    if (exiting || win.window.isDestroyed()) return
    launched = true
    win.launch()
  })
  try { await Promise.all([win.load(), startup, shown]) }
  finally { clearTimeout(fallbackTimer) }
  if (!exiting && !isolated) {
    updateTimer = setTimeout(() => { void updater.checkUpdates().catch(() => {}) }, 4_000)
  }
  return { manager, win, focus, guard, healthPrompt }
}
