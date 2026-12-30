import { contextBridge, ipcRenderer } from 'electron'

// The only native capability of the two workspaces. No file paths, plugin
// handles, raw IPC, URL openers or account credentials enter the renderer.
contextBridge.exposeInMainWorld('toolbox', {
  invoke: async (method: string, payload: unknown = {}) => {
    const result = await ipcRenderer.invoke('workspace:v2',method,payload)
    if (result.error) throw Error(result.error)
    return result.value
  },
})
ipcRenderer.on('workspace:window', () => window.dispatchEvent(new Event('toolbox-window')))
ipcRenderer.on('workspace:update', (_event, snapshot) => {
  window.dispatchEvent(new CustomEvent('toolbox-update', { detail: snapshot }))
})
ipcRenderer.on('workspace:closing', () => {
  window.dispatchEvent(new Event('toolbox-closing'))
})
