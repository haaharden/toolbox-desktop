import { contextBridge, ipcRenderer } from 'electron'
import type { HealthPromptBridge, HealthPromptSnapshot } from './bridge'

const prompt: HealthPromptBridge = {
  snapshot: () => ipcRenderer.invoke('tb:healthPrompt:snapshot'),
  ready: () => ipcRenderer.invoke('tb:healthPrompt:ready'),
  sedentaryRest: () => ipcRenderer.invoke('tb:healthPrompt:sedentaryRest'),
  sedentarySnooze: () => ipcRenderer.invoke('tb:healthPrompt:sedentarySnooze'),
  sedentaryActive: () => ipcRenderer.invoke('tb:healthPrompt:sedentaryActive'),
  sedentaryFinishRest: () => ipcRenderer.invoke('tb:healthPrompt:sedentaryFinishRest'),
  reflectionOpen: () => ipcRenderer.invoke('tb:healthPrompt:reflectionOpen'),
  reflectionSnooze: () => ipcRenderer.invoke('tb:healthPrompt:reflectionSnooze'),
  reflectionDismiss: () => ipcRenderer.invoke('tb:healthPrompt:reflectionDismiss'),
  subscribe: listener => {
    const handler = (_event: Electron.IpcRendererEvent, state: HealthPromptSnapshot) => listener(state)
    ipcRenderer.on('tb:healthPrompt:changed', handler)
    return () => { ipcRenderer.off('tb:healthPrompt:changed', handler) }
  },
}
contextBridge.exposeInMainWorld('healthPrompt', prompt)
