import '../../../../workspace-v2/model.js'
const calendar=(globalThis as unknown as {ToolboxModel:{nextAlarm:(row:unknown,now:number)=>number|null}}).ToolboxModel
import { readFile } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import { app, dialog, ipcMain, Menu, Notification, safeStorage, session, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { HOST_PAGE, installProtocols, registerSchemes } from './protocols'
import { isolated, silent } from './runMode'
import { readJson, SecretStore, writeAtomic } from './storage'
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
  const secrets = new SecretStore(join(root,'secrets'), cipher)
  return new WorkspaceCloud(root,secrets.forPlugin('cloud'),secrets.forPlugin('workspace-v2'),open,archiveRoot)
}

// Production entry point. The v1 plugin graph, schedulers, OS hooks and local
// command server are not initialized, even while an import is in progress.
export async function launch(dist = import.meta.dirname) {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  if (!isolated) app.setAppUserModelId('com.self.toolbox.next')
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-background-networking')
  registerSchemes()
  await app.whenReady()
  Menu.setApplicationMenu(null)
  const profile = session.defaultSession
  profile.setPermissionCheckHandler(() => false)
  profile.setPermissionRequestHandler((_sender, _permission, callback) => callback(false))
  profile.webRequest.onBeforeRequest({ urls: ['https://*/*','http://*/*','file://*/*'] }, (_, cb) => cb({cancel:true}))
  if (isolated) globalThis.fetch = async () => { throw Error('离线测试') }

  const root = app.getPath('userData')
  const store = new WorkspaceStore(root)
  const settings = await readJson<{updateRepo?: string}>(join(root,'settings.json'), {}).catch(() => ({updateRepo:undefined}))
  const open = async (url: string) => {
    if (isolated) throw Error('离线测试')
    await shell.openExternal(url)
  }
  const cloud = createWorkspaceCloud(root, open)
  installProtocols(join(dist,'renderer'), '', () => false, true)
  const win = createWindow(dist,root,await readWindowBounds(root),() => {})
  const page = win.window.webContents
  const updater = new Updater({
    version:app.getVersion(), repo:() => validUpdateRepo(settings.updateRepo) ? settings.updateRepo : DEFAULT_UPDATE_REPO,
    tempDir:join(root,'update-staging'), openRelease:open, beforeInstall:() => store.checkpoint(),
    launchInstaller:async file => {
      if (isolated) throw Error('离线测试')
      const error = await shell.openPath(file)
      if (error) throw Error('无法打开安装程序')
    },
    quit:() => win.close(),
  })

  async function updates() {
    const { host } = await updater.checkUpdates()
    if (host.error) throw Error(host.error)
    const result = await dialog.showMessageBox(win.window, {
      type:'info', title:'Toolbox', message:host.isNewer ? '新版本 ' + host.latestVersion : '当前已是最新版本',
      detail:host.isNewer ? (host.notes || '安装前将保留一份本机备份') : 'Toolbox ' + host.currentVersion,
      buttons:host.isNewer ? ['稍后','更新'] : ['确定'], defaultId:0,cancelId:0,
    })
    if (host.isNewer && result.response === 1) await updater.installHostUpdate()
    return true
  }

  async function exportFile(name: unknown, text: unknown) {
    if (typeof name !== 'string' || typeof text !== 'string') throw Error('请提供文件名和内容')
    const ext = extname(name).slice(1).toLowerCase()
    if (!['json','md','html','txt'].includes(ext)) throw Error('不支持的导出格式')
    const chosen = await dialog.showSaveDialog(win.window,{
      defaultPath:basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_'),
      filters:[{name:ext.toUpperCase(),extensions:[ext]}],
    })
    if (!chosen.filePath || chosen.canceled) return false
    if (extname(chosen.filePath).toLowerCase() !== '.' + ext ||
        !/^(?:\.\.(?:\\|\/)|[a-z]:)/i.test(relative(root,chosen.filePath)))
      throw Error('请选择应用数据目录以外的位置，并保留原扩展名')
    await writeAtomic(chosen.filePath,text)
    return true
  }

  async function load() {
    try { return await store.load() }
    catch (error) {
      if (silent) throw error
      const choice = await dialog.showMessageBox(win.window, {
        type:'warning', message:'当前资料无法读取', detail:'可恢复上一次保存的副本，或选择完整备份。原文件会单独保留，恢复后需重新开启同步。',
        buttons:['退出','上次保存','选择备份'], defaultId:0, cancelId:0,
      })
      let file = choice.response === 1 ? join(store.base,'previous.json') : undefined
      if (choice.response === 2) {
        const result = await dialog.showOpenDialog(win.window, {
          title:'选择 Toolbox 备份', filters:[{name:'Toolbox',extensions:['json']}], properties:['openFile'],
        })
        if (!result.canceled) file = result.filePaths[0]
      }
      if (!file) { app.exit(1); throw error }
      return store.recover(await readFile(file))
    }
  }

  async function restore() {
    const chosen = await dialog.showOpenDialog(win.window,{
      title:'选择 Toolbox 备份',filters:[{name:'Toolbox',extensions:['json']}],properties:['openFile'],
    })
    const file = chosen.filePaths[0]
    if (chosen.canceled || !file) return null
    const state = parseLibrary(await readFile(file))
    await store.checkpoint()
    return state  // the renderer previews and confirms before saving
  }

  // Keep timekeeping in the main process so a minimized window can still notify.
  let alarmTimer: ReturnType<typeof setTimeout> | undefined
  function schedule(state: unknown) {
    if (silent || isolated || !Notification.isSupported() || !isRecord(state) || !Array.isArray(state.todos)) return
    clearTimeout(alarmTimer)
    const now=Date.now()
    const pending=state.todos.flatMap(row=>{
      if (!isRecord(row) || row.deleted!==false || row.done!==false || typeof row.text!=='string' ||
          typeof row.day!=='string' || typeof row.time!=='string' ||
          !/^\d{4}-\d\d-\d\d$/.test(row.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) return []
      const at=calendar.nextAlarm(row,now)
      return at ? [{at,text:row.text,row}] : []
    }).sort((a,b)=>a.at-b.at)
    function tick() {
      const current=Date.now()
      while (pending[0] && pending[0].at<=current) {
        const task=pending.shift()!
        const at=calendar.nextAlarm(task.row,current)
        if(at) {
          pending.push({...task,at})
          pending.sort((a,b)=>a.at-b.at)
        }
        if(current-task.at>86400000) continue
        const notice=new Notification({title:'待办提醒',body:task.text.slice(0,240)})
        notice.once('click',()=>win.show())
        notice.show()
      }
      const next=pending[0]
      if(next) alarmTimer=setTimeout(tick,Math.min(next.at-current,3600000))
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
    cloud.stop()
    await Promise.allSettled([win.stop(), updater.stop()])
    if (!win.window.isDestroyed()) win.window.destroy()
    app.quit()
  }
  win.window.on('close',event => {
    if (finished) return
    event.preventDefault()
    if (closePending) return
    closePending = true
    if (!page.isDestroyed() && !page.isCrashed()) page.send('workspace:closing')
    confirmTimer = setTimeout(async () => {
      if (finished || silent) return
      const choice = await dialog.showMessageBox(win.window,{
        type:'warning',message:'尚未确认保存完成',detail:'现在退出可能丢失最近的修改。',
        buttons:['继续编辑','仍然退出'],defaultId:0,cancelId:0,
      })
      if (choice.response === 1) await finish()
      else closePending = false
    },8000)
  })
  app.on('second-instance',win.show)
  app.on('activate',win.show)
  async function invoke(event:IpcMainInvokeEvent,method:unknown,payload:unknown) {
    if (finished || event.sender !== page || event.senderFrame !== page.mainFrame ||
        event.senderFrame.url !== HOST_PAGE || !isRecord(payload)) throw Error('无效的页面请求')
    if (silent && ['login','logout','export','restore','backup','updates'].includes(String(method)))
      throw Error('离线测试不允许系统对话框')
    switch (method) {
      case 'load': {
        const state=await load()
        schedule(state)
        return state
      }
      case 'save': {
        const result=await store.save(payload.state)
        schedule(payload.state)
        return result
      }
      case 'legacy': return store.legacy()
      case 'legacyCloud': return cloud.invoke('legacyCloud',payload)
      case 'legacyFile': return store.legacyFile(payload.path)
      case 'backup': {
        const state = await store.load()
        if (!state) throw Error('请先保存资料')
        return exportFile('Toolbox-' + new Date().toISOString().slice(0,10) + '.json',JSON.stringify(state))
      }
      case 'restore': return restore()
      case 'export': return exportFile(payload.name,payload.text)
      case 'updates': return updates()
      case 'login': case 'logout': case 'status': {
        // Missing or unreadable credentials must not block access to local notes.
        const status = await cloud.invoke(method,payload).catch(error => {
          if (method === 'status') return {account:null}
          throw error
        })
        if (!isRecord(status)) throw Error('账号状态异常')
        return {...status,version:app.getVersion(),platform:'windows'}
      }
      case 'pull': case 'push': {
        const consent = (await store.load())?.cloud
        if (!isRecord(consent) || consent.account !== payload.account ||
            (payload.scope !== 'todos' && payload.scope !== 'notes') || consent[payload.scope] !== true)
          throw Error('请先为当前账号开启该项同步')
        return cloud.invoke(method,payload)
      }
      case 'window':
        switch (payload.action) {
          case 'minimize': win.minimize(); return true
          case 'maximize': win.toggleMaximize(); return true
          case 'close': win.close(); return true
          case 'closed': void finish(); return true
        }
    }
    throw Error('不支持的操作')
  }
  ipcMain.handle('workspace:v2',async (event,method:unknown,payload:unknown) => {
    try { return { value: await invoke(event,method,payload) } }
    catch (error) {
      // Do not expose filesystem paths or Electron stack traces to untrusted text.
      const message = error instanceof Error && !('code' in error) ? error.message : '操作未完成，请检查文件和权限'
      return { error:message || '操作未完成' }
    }
  })
  await win.load()
  win.launch()
  return win.window
}
