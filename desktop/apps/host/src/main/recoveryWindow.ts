import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { HOST_PAGE, installProtocols } from './protocols'
import { isolated, silent } from './runMode'
import type { RecoveryAction } from '../bridge'
import type { RecoverySession } from './recoverySession'

export function restartToolbox() {
  if (isolated) throw Error('隔离环境不能重启应用')
  app.relaunch({ args: process.argv.slice(1).filter(arg => arg !== '--toolbox-recovery') })
  setImmediate(() => app.quit())
}

export async function openRecoveryWindow(dist: string, session: RecoverySession) {
  const url = HOST_PAGE + '?mode=local-recovery'
  const win = new BrowserWindow({
    width: 740, height: 600, minWidth: 440, minHeight: 360, show: false,
    focusable: !silent, skipTaskbar: silent, autoHideMenuBar: true,
    webPreferences: { preload: join(dist, 'preload.cjs'), sandbox: true, nodeIntegration: false,
      contextIsolation: true, offscreen: silent, disableDialogs: true, spellcheck: false },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.on('close', event => { if (session.running) event.preventDefault() })
  win.on('closed', () => app.quit())
  installProtocols(join(dist, 'renderer'), '', () => false)
  ipcMain.handle('tb:localRecovery', async (event, action: RecoveryAction, id?: string) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame
      || event.senderFrame?.url !== url) throw Error('无效的恢复请求')
    if (isolated && action === 'leave') throw Error('隔离环境不能重启应用')
    try {
      return await session.execute(action, id, restartToolbox)
    } catch {
      // Do not leak paths, JSON fragments or notes via renderer errors.
      throw Error('操作未完成，请检查空间、数据完整性和文件占用。')
    }
  })
  await win.loadURL(url)
  if (!silent) win.show()
  return win
}
