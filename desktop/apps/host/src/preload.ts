import { contextBridge, ipcRenderer } from 'electron'
import type { HostSnapshot, ToolboxHost } from './bridge'

const eventListeners = new Set<Parameters<ToolboxHost['subscribeEvents']>[0]>()
ipcRenderer.on('tb:event', (_event, id: string, name: string, payload: unknown) => {
  for (const listener of eventListeners) listener(id, name, payload)
})

const host: ToolboxHost = {
  restartForRecovery: action => ipcRenderer.invoke('tb:restartForRecovery', action),
  cloud: (...args) => ipcRenderer.invoke('tb:cloud', ...args),
  snapshot: () => ipcRenderer.invoke('tb:snapshot'),
  rendererReady: () => ipcRenderer.invoke('tb:rendererReady'),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: HostSnapshot) => listener(snapshot)
    ipcRenderer.on('tb:snapshot', handler)
    return () => ipcRenderer.off('tb:snapshot', handler)
  },
  subscribeEvents: listener => {
    eventListeners.add(listener)
    return () => { eventListeners.delete(listener) }
  },
  setEnabled: (id, enabled) => ipcRenderer.invoke('tb:setEnabled', id, enabled),
  activate: (id, revision) => ipcRenderer.invoke('tb:activate', id, revision),
  invoke: (id, revision, method, payload) => ipcRenderer.invoke('tb:invoke', id, revision, method, payload),
  updateSettings: patch => ipcRenderer.invoke('tb:updateSettings', patch),
  checkUpdates: () => ipcRenderer.invoke('tb:checkUpdates'),
  installHostUpdate: () => ipcRenderer.invoke('tb:installHostUpdate'),
  openDataDir: () => ipcRenderer.invoke('tb:openDataDir'),
  show: () => { void ipcRenderer.invoke('tb:show') },
  toggle: () => { void ipcRenderer.invoke('tb:toggle') },
  minimize: () => ipcRenderer.invoke('tb:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('tb:toggleMaximize'),
  toggleFullscreen: () => ipcRenderer.invoke('tb:toggleFullscreen'),
  close: () => ipcRenderer.invoke('tb:close'),
}
if (location.search === '?mode=local-recovery') {
  contextBridge.exposeInMainWorld('recovery', {
    execute: (action: string, id?: string) => ipcRenderer.invoke('tb:localRecovery', action, id),
  })
} else contextBridge.exposeInMainWorld('toolboxHost', host)
