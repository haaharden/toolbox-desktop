import { contextBridge, ipcRenderer } from 'electron'
import type { GuardPromptBridge, GuardPromptSnapshot } from './bridge'

const prompt: GuardPromptBridge = {
  snapshot: () => ipcRenderer.invoke('tb:guardPrompt:snapshot'),
  ready: () => ipcRenderer.invoke('tb:guardPrompt:ready'),
  stop: () => ipcRenderer.invoke('tb:guardPrompt:stop'),
  continueWatching: () => ipcRenderer.invoke('tb:guardPrompt:continueWatching'),
  enterEntertainment: () => ipcRenderer.invoke('tb:guardPrompt:enterEntertainment'),
  redeemPeace: (minutes: number) => ipcRenderer.invoke('tb:guardPrompt:redeemPeace', minutes),
  openRewards: () => ipcRenderer.invoke('tb:guardPrompt:openRewards'),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, state: GuardPromptSnapshot) => listener(state)
    ipcRenderer.on('tb:guardPrompt:changed', handler)
    return () => { ipcRenderer.off('tb:guardPrompt:changed', handler) }
  },
}
contextBridge.exposeInMainWorld('guardPrompt', prompt)
