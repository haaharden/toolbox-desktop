import { contextBridge, ipcRenderer } from 'electron'
import type { HostSnapshot, ToolboxHost } from './bridge'

const host: ToolboxHost = {
  snapshot: () => ipcRenderer.invoke('tb:snapshot'),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: HostSnapshot) => listener(snapshot)
    ipcRenderer.on('tb:snapshot', handler)
    return () => ipcRenderer.off('tb:snapshot', handler)
  },
  subscribeEvents: listener => {
    const handler = (_event: Electron.IpcRendererEvent, id: string, event: string, payload: unknown) => listener(id, event, payload)
    ipcRenderer.on('tb:event', handler)
    return () => ipcRenderer.off('tb:event', handler)
  },
  install: () => ipcRenderer.invoke('tb:install'),
  setEnabled: (id, enabled) => ipcRenderer.invoke('tb:setEnabled', id, enabled),
  uninstall: id => ipcRenderer.invoke('tb:uninstall', id),
  activate: (id, revision) => ipcRenderer.invoke('tb:activate', id, revision),
  invoke: (id, revision, method, payload) => ipcRenderer.invoke('tb:invoke', id, revision, method, payload),
  updateSettings: patch => ipcRenderer.invoke('tb:updateSettings', patch),
  openDataDir: () => ipcRenderer.invoke('tb:openDataDir'),
  show: () => { void ipcRenderer.invoke('tb:show') },
  hide: () => { void ipcRenderer.invoke('tb:hide') },
  toggle: () => { void ipcRenderer.invoke('tb:toggle') },
  setPinned: pinned => { void ipcRenderer.invoke('tb:setPinned', pinned) },
  setBlurLock: locked => { void ipcRenderer.invoke('tb:setBlurLock', locked) },
}
contextBridge.exposeInMainWorld('toolboxHost', host)
