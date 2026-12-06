import { contextBridge, ipcRenderer } from 'electron'
import type { HostSnapshot, ToolboxHost } from './bridge'

const eventListeners = new Set<Parameters<ToolboxHost['subscribeEvents']>[0]>()
ipcRenderer.on('tb:event', (_event, id: string, name: string, payload: unknown) => {
  for (const listener of eventListeners) listener(id, name, payload)
})

const host: ToolboxHost = {
  snapshot: () => ipcRenderer.invoke('tb:snapshot'),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: HostSnapshot) => listener(snapshot)
    ipcRenderer.on('tb:snapshot', handler)
    return () => ipcRenderer.off('tb:snapshot', handler)
  },
  subscribeEvents: listener => {
    eventListeners.add(listener)
    return () => { eventListeners.delete(listener) }
  },
  install: () => ipcRenderer.invoke('tb:install'),
  setEnabled: (id, enabled) => ipcRenderer.invoke('tb:setEnabled', id, enabled),
  uninstall: id => ipcRenderer.invoke('tb:uninstall', id),
  activate: (id, revision) => ipcRenderer.invoke('tb:activate', id, revision),
  invoke: (id, revision, method, payload) => ipcRenderer.invoke('tb:invoke', id, revision, method, payload),
  updateSettings: patch => ipcRenderer.invoke('tb:updateSettings', patch),
  checkUpdates: () => ipcRenderer.invoke('tb:checkUpdates'),
  installPluginUpdate: id => ipcRenderer.invoke('tb:installPluginUpdate', id),
  installPluginFromRepo: repo => ipcRenderer.invoke('tb:installPluginFromRepo', repo),
  installHostUpdate: () => ipcRenderer.invoke('tb:installHostUpdate'),
  updateAll: () => ipcRenderer.invoke('tb:updateAll'),
  openDataDir: () => ipcRenderer.invoke('tb:openDataDir'),
  show: () => { void ipcRenderer.invoke('tb:show') },
  toggle: () => { void ipcRenderer.invoke('tb:toggle') },
  minimize: () => ipcRenderer.invoke('tb:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('tb:toggleMaximize'),
  toggleFullscreen: () => ipcRenderer.invoke('tb:toggleFullscreen'),
  close: () => ipcRenderer.invoke('tb:close'),
}
contextBridge.exposeInMainWorld('toolboxHost', host)
