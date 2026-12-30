import { contextBridge, ipcRenderer } from 'electron'

const call = async (method: string, payload: unknown = {}) => {
  const result = await ipcRenderer.invoke('workspace:v2', method, payload)
  if (result.error) throw Error(result.error)
  return result.value
}

// Kick off local workspace & preferences IPC while deferred scripts are still parsing.
const preloaded = new Map<string, Promise<unknown>>(['load', 'preferences'].map(method => {
  const req = call(method, {})
  req.catch(() => {})
  return [method, req]
}))

// The only native capability of the two workspaces. No file paths, plugin
// handles, raw IPC, URL openers or account credentials enter the renderer.
contextBridge.exposeInMainWorld('toolbox', {
  invoke: (method: string, payload: unknown = {}) => {
    const early = preloaded.get(method)
    if (early) {
      preloaded.delete(method)
      return early
    }
    return call(method, payload)
  },
})
ipcRenderer.on('workspace:window', () => window.dispatchEvent(new Event('toolbox-window')))
ipcRenderer.on('workspace:update', (_event, snapshot) => {
  window.dispatchEvent(new CustomEvent('toolbox-update', { detail: snapshot }))
})
ipcRenderer.on('workspace:closing', () => {
  window.dispatchEvent(new Event('toolbox-closing'))
})
