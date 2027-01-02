import '../../../../workspace-v2/model.js'
const calendar = (globalThis as unknown as { ToolboxModel: { nextAlarm: (row: unknown, now: number) => number | null } }).ToolboxModel
import { readFile } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import { app, globalShortcut, dialog, ipcMain, Menu, Notification, safeStorage, session, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { SHELL_ABI } from './bundle'
import { configureGoogleClientDir } from './google'
import { Hotkeys } from './hotkeys'
import { HOST_PAGE, installProtocols, registerSchemes } from './protocols'
import { isolated, silent } from './runMode'
import { readJson, SecretStore, writeAtomic } from './storage'
import type { LaunchRuntime } from './types'
import { Updater, DEFAULT_UPDATE_REPO, validUpdateRepo } from './updater'
import { createWindow, readWindowBounds } from './window'
import { WorkspaceCloud } from './workspaceCloud'
import { isRecord, parseLibrary, WorkspaceStore } from './workspaceStore'

const cipher = {
  isEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptString: (value: string) => safeStorage.encryptStringAsync(value),
  decryptString: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
}

export function createWorkspaceCloud(root: string, open: (url: string) => Promise<void>, archiveRoot?: string) {
  const secrets = new SecretStore(join(root, 'secrets'), cipher)
  return new WorkspaceCloud(root, secrets.forPlugin('cloud'), secrets.forPlugin('workspace-v2'), open, archiveRoot)
}

function todoAlarmSignature(state: unknown): string {
  if (!isRecord(state) || !Array.isArray(state.todos)) return ''
  let sig = ''
  for (const row of state.todos) {
    if (!isRecord(row) || row.deleted !== false || row.done !== false || !row.day || !row.time) continue
    sig += `${row.id}|${row.updated}|${row.day}|${row.time}|${JSON.stringify(row.cycle ?? null)};`
  }
  return sig
}

// Production entry point (invoked by bootstrap index.ts or directly in tests).
export async function launch(input?: string | LaunchRuntime) {
  const runtime: LaunchRuntime = typeof input === 'string' || !input
    ? {
        dist: typeof input === 'string' ? input : import.meta.dirname,
        shellDist: typeof input === 'string' ? input : import.meta.dirname,
        appVersion: app.getVersion(),
        shellVersion: app.getVersion(),
        shellAbi: SHELL_ABI,
        bundleRoot: join(app.getPath('userData'), 'bundles'),
        bundleSource: 'builtin',
        bootstrapped: false,
      }
    : input
  const dist = runtime.dist
  const shellDist = runtime.shellDist
  configureGoogleClientDir(shellDist)

  if (!runtime.bootstrapped) {
    if (!app.requestSingleInstanceLock()) { app.quit(); return }
    if (!isolated) app.setAppUserModelId('com.self.toolbox.next')
    if (silent || process.env.TOOLBOX_DISABLE_GPU === '1') app.disableHardwareAcceleration()
    app.commandLine.appendSwitch('disable-background-networking')
    registerSchemes()
  }

  await app.whenReady()
  Menu.setApplicationMenu(null)
  const profile = session.defaultSession
  profile.setPermissionCheckHandler(() => false)
  profile.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  profile.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*', 'file://*/*'] }, (_, cb) => cb({ cancel: true }))
  if (isolated) globalThis.fetch = async () => { throw Error('离线测试') }

  const root = app.getPath('userData')
  const store = new WorkspaceStore(root)
  const file = join(root, 'settings.json')
  // Overlap local workspace preload with settings & window bounds reads.
  const [raw, savedBounds] = await Promise.all([
    readJson<unknown>(file, {}).catch(() => null),
    readWindowBounds(root),
  ])
  const stored = isRecord(raw) ? raw : {}
  const settings = {
    ...stored, accelerator: typeof stored.accelerator === 'string' ? stored.accelerator : 'Ctrl+Alt+T',
    startOnLogin: stored.startOnLogin === true,
    updateRepo: typeof stored.updateRepo === 'string' && validUpdateRepo(stored.updateRepo) ? stored.updateRepo : DEFAULT_UPDATE_REPO,
  }
  const open = async (url: string) => {
    if (isolated) throw Error('离线测试')
    await shell.openExternal(url)
  }
  const cloud = createWorkspaceCloud(root, open)
  installProtocols(join(dist, 'renderer'), key => store.readBlobBinary(key), runtime.allowedRendererFiles)

  // Preload local workspace data while BrowserWindow initializes and parses JS.
  let preloaded: Promise<Record<string, unknown> | null> | null = store.loadCompact()
  preloaded.catch(() => {})

  const win = createWindow(dist, root, savedBounds, () => {
    if (!win.window.isDestroyed()) win.window.webContents.send('workspace:window')
  }, stored.theme, shellDist)
  const page = win.window.webContents
  let relaunchOnExit = false
  let healthyMarked = false
  const markHealthy = () => {
    if (healthyMarked) return
    healthyMarked = true
    runtime.onHealthy?.()
  }

  let updater!: Updater
  const pushUpdate = () => {
    const snap = updater.snapshot()
    if (!win.window.isDestroyed()) {
      if (!page.isDestroyed() && !page.isCrashed()) page.send('workspace:update', snap)
      if (!silent) {
        const h = snap.host
        if (h.status === 'downloading') {
          if (h.phase) win.window.setProgressBar(2, { mode: 'indeterminate' })
          else if (h.total && h.total > 0) win.window.setProgressBar(Math.min(1, (h.received ?? 0) / h.total), { mode: 'normal' })
          else win.window.setProgressBar(2, { mode: 'indeterminate' })
        } else {
          win.window.setProgressBar(-1)
        }
      }
    }
  }
  updater = new Updater({
    version: runtime.appVersion,
    shellVersion: runtime.shellVersion,
    shellAbi: runtime.shellAbi,
    bundleSource: runtime.bundleSource,
    bundleRoot: runtime.bundleRoot,
    repo: () => validUpdateRepo(settings.updateRepo) ? settings.updateRepo : DEFAULT_UPDATE_REPO,
    tempDir: join(root, 'update-staging'),
    changed: pushUpdate,
    openRelease: open,
    beforeInstall: async () => {
      cloud.abortPending()
      await store.checkpoint()
    },
    launchInstaller: async installerPath => {
      if (isolated) throw Error('离线测试')
      const error = await shell.openPath(installerPath)
      if (error) throw Error('无法打开安装程序')
    },
    relaunch: () => {
      if (isolated) throw Error('离线测试')
      relaunchOnExit = true
      win.close()
    },
    quit: () => win.close(),
  })

  const hotkeys = new Hotkeys(isolated ? { register: () => true, unregister: () => {} } : globalShortcut)
  const register = (key: string) => hotkeys.register('$host', 'toggle', key, win.toggle)
  let registered = register(settings.accelerator)
  const startup = (enabled: boolean) => !isolated && app.setLoginItemSettings({
    openAtLogin: enabled, args: app.isPackaged ? [] : [app.getAppPath()],
  })
  const preferences = () => ({
    accelerator: settings.accelerator, registered, startOnLogin: settings.startOnLogin,
    updateRepo: settings.updateRepo, theme: stored.theme,
  })
  let writing = false
  async function configure(input: Record<string, unknown>) {
    if (!isRecord(raw)) throw Error('原设置文件无法读取，未覆盖原文件')
    if (writing) throw Error('请等待设置保存完成')
    const key = input.accelerator ?? settings.accelerator
    const start = input.startOnLogin ?? settings.startOnLogin
    if (typeof start !== 'boolean' || typeof key !== 'string' || !key.trim() || key.length > 80) throw Error('设置值无效')
    const repo = input.updateRepo ?? settings.updateRepo
    if (!validUpdateRepo(repo) || repo.length > 160) throw Error('请填写有效的 GitHub 更新源，例如 owner/repo')
    const changeRepo = repo !== settings.updateRepo
    if (changeRepo && (isolated || updater.snapshot().host.status === 'downloading')) throw Error('当前无法修改更新源')
    writing = true
    const replace = input.accelerator !== undefined && (key !== settings.accelerator || !registered)
    try {
      if (changeRepo && repo !== DEFAULT_UPDATE_REPO) {
        const confirm = await dialog.showMessageBox(win.window, {
          type: 'warning', title: '更改应用更新源', message: '信任 ' + repo + ' 发布的安装程序？',
          detail: '该仓库将提供后续更新。仅在你信任维护者时更改。', buttons: ['取消', '信任并更改'], defaultId: 0, cancelId: 0,
        })
        if (confirm.response !== 1) return preferences()
      }
      if (replace && !register(key)) throw Error('快捷键无效或已被占用，请换一个组合')
      if (start !== settings.startOnLogin) startup(start)
      await writeAtomic(file, JSON.stringify({ ...settings, accelerator: key, startOnLogin: start, updateRepo: repo }))
      Object.assign(settings, { accelerator: key, startOnLogin: start, updateRepo: repo })
      if (changeRepo) updater.notifyRepoChanged()
      if (input.accelerator !== undefined) registered = true
      return preferences()
    } catch (err) {
      if (replace) registered = register(settings.accelerator)
      if (start !== settings.startOnLogin) startup(settings.startOnLogin)
      throw err
    } finally { writing = false }
  }

  async function exportFile(name: unknown, text: unknown) {
    if (typeof name !== 'string' || typeof text !== 'string') throw Error('请提供文件名和内容')
    const ext = extname(name).slice(1).toLowerCase()
    if (!['json', 'md', 'html', 'txt'].includes(ext)) throw Error('不支持的导出格式')
    const chosen = await dialog.showSaveDialog(win.window, {
      defaultPath: basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (!chosen.filePath || chosen.canceled) return false
    if (extname(chosen.filePath).toLowerCase() !== '.' + ext ||
        !/^(?:\.\.(?:\\|\/)|[a-z]:)/i.test(relative(root, chosen.filePath)))
      throw Error('请选择应用数据目录以外的位置，并保留原扩展名')
    const hydrated = await store.rehydrateText(text)
    await writeAtomic(chosen.filePath, hydrated)
    return true
  }

  async function load() {
    const early = preloaded
    preloaded = null
    try { return await (early ?? store.loadCompact()) }
    catch (error) {
      if (silent) throw error
      win.reveal()
      const choice = await dialog.showMessageBox(win.window, {
        type: 'warning', message: '当前资料无法读取', detail: '可恢复上一次保存的副本，或选择完整备份。原文件会单独保留，恢复后需重新开启同步。',
        buttons: ['退出', '上次保存', '选择备份'], defaultId: 0, cancelId: 0,
      })
      let file = choice.response === 1 ? join(store.base, 'previous.json') : undefined
      if (choice.response === 2) {
        const result = await dialog.showOpenDialog(win.window, {
          title: '选择 Toolbox 备份', filters: [{ name: 'Toolbox', extensions: ['json'] }], properties: ['openFile'],
        })
        if (!result.canceled) file = result.filePaths[0]
      }
      if (!file) { app.exit(1); throw error }
      return store.recover(await readFile(file))
    }
  }

  async function restore() {
    const chosen = await dialog.showOpenDialog(win.window, {
      title: '选择 Toolbox 备份', filters: [{ name: 'Toolbox', extensions: ['json'] }], properties: ['openFile'],
    })
    const file = chosen.filePaths[0]
    if (chosen.canceled || !file) return null
    const state = parseLibrary(await readFile(file))
    await store.checkpoint()
    return state // the renderer previews and confirms before saving
  }

  // Keep timekeeping in the main process so a minimized window can still notify.
  let alarmTimer: ReturnType<typeof setTimeout> | undefined
  let lastAlarmSig: string | null = null
  function schedule(state: unknown) {
    if (silent || isolated || !Notification.isSupported() || !isRecord(state) || !Array.isArray(state.todos)) return
    const sig = todoAlarmSignature(state)
    if (sig === lastAlarmSig) return
    lastAlarmSig = sig
    clearTimeout(alarmTimer)
    const now = Date.now()
    const pending = state.todos.flatMap(row => {
      if (!isRecord(row) || row.deleted !== false || row.done !== false || typeof row.text !== 'string' ||
          typeof row.day !== 'string' || typeof row.time !== 'string' ||
          !/^\d{4}-\d\d-\d\d$/.test(row.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) return []
      const at = calendar.nextAlarm(row, now)
      return at ? [{ at, text: row.text, row }] : []
    }).sort((a, b) => a.at - b.at)
    function tick() {
      const current = Date.now()
      while (pending[0] && pending[0].at <= current) {
        const task = pending.shift()!
        const at = calendar.nextAlarm(task.row, current)
        if (at) {
          pending.push({ ...task, at })
          pending.sort((a, b) => a.at - b.at)
        }
        if (current - task.at > 86400000) continue
        const notice = new Notification({ title: '待办提醒', body: task.text.slice(0, 240) })
        notice.once('click', () => win.show())
        notice.show()
      }
      const next = pending[0]
      if (next) alarmTimer = setTimeout(tick, Math.min(next.at - current, 3600000))
    }
    tick()
  }
  let closePending = false, finished = false
  let confirmTimer: ReturnType<typeof setTimeout> | undefined
  async function finish() {
    if (!closePending || finished) return
    finished = true
    clearTimeout(confirmTimer)
    clearTimeout(alarmTimer)
    hotkeys.unregister('$host')
    cloud.stop()
    await Promise.allSettled([win.stop(), updater.stop()])
    if (!win.window.isDestroyed()) win.window.destroy()
    if (relaunchOnExit) {
      if (runtime.requestRelaunch) runtime.requestRelaunch()
      else app.relaunch()
    }
    app.quit()
  }
  win.window.on('close', event => {
    if (finished) return
    event.preventDefault()
    if (closePending) return
    closePending = true
    if (!page.isDestroyed() && !page.isCrashed()) page.send('workspace:closing')
    confirmTimer = setTimeout(async () => {
      if (finished || silent) return
      const choice = await dialog.showMessageBox(win.window, {
        type: 'warning', message: '尚未确认保存完成', detail: '现在退出可能丢失最近的修改。',
        buttons: ['继续编辑', '仍然退出'], defaultId: 0, cancelId: 0,
      })
      if (choice.response === 1) await finish()
      else closePending = false
    }, 8000)
  })
  app.on('second-instance', win.show)
  app.on('activate', win.show)
  async function invoke(event: IpcMainInvokeEvent, method: unknown, payload: unknown) {
    if (finished || event.sender !== page || event.senderFrame !== page.mainFrame ||
        event.senderFrame.url !== HOST_PAGE || !isRecord(payload)) throw Error('无效的页面请求')
    if (silent && ['login', 'logout', 'export', 'restore', 'backup', 'installUpdate', 'downloadUpdate', 'launchUpdate', 'openData'].includes(String(method)))
      throw Error('离线测试不允许系统对话框')
    switch (method) {
      case 'load': {
        const state = await load()
        schedule(state)
        return state
      }
      case 'save': {
        const result = await store.save(payload.state)
        schedule(payload.state)
        return result
      }
      case 'theme': win.setTheme(payload.mode); return true
      case 'ready':
        markHealthy()
        win.reveal()
        return true
      case 'startupError': win.reveal(); return true
      case 'beforeShare': await store.checkpoint(); return true
      case 'legacy': return store.legacy()
      case 'legacyCloud': return cloud.invoke('legacyCloud', payload)
      case 'legacyFile': return store.legacyFile(payload.path)
      case 'backup': {
        const state = await store.load()
        if (!state) throw Error('请先保存资料')
        return exportFile('Toolbox-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(state))
      }
      case 'restore': return restore()
      case 'export': return exportFile(payload.name, payload.text)
      case 'preferences': return preferences()
      case 'configure': return configure(payload)
      case 'visitNoteLink': {
        if (isolated || silent || typeof payload.url !== 'string' || payload.url.length > 4096)
          throw Error('无法打开此链接')
        const target = new URL(payload.url)
        if (!['https:', 'http:'].includes(target.protocol) || !target.hostname || target.username || target.password)
          throw Error('仅支持普通网页链接')
        await open(target.href)
        return true
      }
      case 'openData': {
        if (await shell.openPath(join(root, 'workspace-v2'))) throw Error('无法打开资料目录')
        return true
      }
      case 'checkUpdate': return updater.checkUpdates()
      case 'updateState': return updater.snapshot()
      case 'cancelDownload': return updater.cancelDownload()
      case 'downloadUpdate': {
        const { host, checking } = updater.snapshot()
        if (checking || !host.isNewer || host.latestVersion !== payload.version || host.status === 'downloading')
          throw Error('请重新检查更新')
        return updater.downloadHostUpdate()
      }
      case 'launchUpdate': {
        const { host, checking } = updater.snapshot()
        if (checking || !host.isNewer || host.latestVersion !== payload.version || host.status !== 'downloaded')
          throw Error('更新包尚未就绪，请重新下载')
        cloud.abortPending()
        await updater.launchDownloadedUpdate()
        return updater.snapshot()
      }
      case 'installUpdate': {
        const { host, checking } = updater.snapshot()
        if (checking || !host.isNewer || host.latestVersion !== payload.version || host.status === 'downloading')
          throw Error('请重新检查更新')
        await updater.installHostUpdate()
        return updater.snapshot()
      }
      case 'login': case 'logout': case 'status': {
        // Missing or unreadable credentials must not block access to local notes.
        const status = await cloud.invoke(method, payload).catch(error => {
          if (method === 'status') return { account: null }
          throw error
        })
        if (!isRecord(status)) throw Error('账号状态异常')
        return {
          ...status,
          version: runtime.appVersion,
          shellVersion: runtime.shellVersion,
          bundleSource: runtime.bundleSource,
          platform: 'windows',
        }
      }
      case 'pull': case 'push': {
        const consent = (await store.loadCompact())?.cloud
        if (!isRecord(consent) || consent.account !== payload.account ||
            (payload.scope !== 'todos' && payload.scope !== 'notes') || consent[payload.scope] !== true)
          throw Error('请先为当前账号开启该项同步')
        const nextPayload = method === 'push' && payload.scope === 'notes'
          ? { ...payload, state: await store.rehydrateValue(payload.state) }
          : payload
        return cloud.invoke(method, nextPayload)
      }
      case 'window':
        switch (payload.action) {
          case 'state': return win.state()
          case 'fullscreen': win.toggleFullscreen(); return true
          case 'minimize': win.minimize(); return true
          case 'maximize': win.toggleMaximize(); return true
          case 'close': win.close(); return true
          case 'closed': void finish(); return true
        }
    }
    throw Error('不支持的操作')
  }
  ipcMain.removeHandler('workspace:v2')
  ipcMain.handle('workspace:v2', async (event, method: unknown, payload: unknown) => {
    try { return { value: await invoke(event, method, payload) } }
    catch (error) {
      // Do not expose filesystem paths or Electron stack traces to untrusted text.
      const message = error instanceof Error && !('code' in error) ? error.message : '操作未完成，请检查文件和权限'
      return { error: message || '操作未完成' }
    }
  })
  await win.load()
  win.launch()
  return win.window
}
