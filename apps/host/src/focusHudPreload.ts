import { contextBridge, ipcRenderer } from 'electron'
import type { FocusHudBridge, HudSnapshot } from './bridge'

const hud: FocusHudBridge = {
  snapshot: () => ipcRenderer.invoke('tb:focusHud:snapshot'),
  ready: () => ipcRenderer.invoke('tb:focusHud:ready'),
  hideHud: () => ipcRenderer.invoke('tb:focusHud:hideHud'),
  stopFocus: () => ipcRenderer.invoke('tb:focusHud:stopFocus'),
  focusMain: () => ipcRenderer.invoke('tb:focusHud:focusMain'),
  setPresetSize: size => ipcRenderer.invoke('tb:focusHud:setPresetSize', size),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, state: HudSnapshot) => listener(state)
    ipcRenderer.on('tb:focusHud:changed', handler)
    return () => { ipcRenderer.off('tb:focusHud:changed', handler) }
  },
}
contextBridge.exposeInMainWorld('focusHud', hud)
