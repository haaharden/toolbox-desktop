import { createRoot } from 'react-dom/client'
import { Reader } from './Reader'
import type { Platform } from '../shared/types'
declare global {
  interface Window {
    ReaderHost: { call(id: number, method: string, payload: string): void }
    readerResult(id: number, ok: boolean, value: unknown): void
  }
}
let seq = 0
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
window.readerResult = (id, ok, value) => {
  const cb = pending.get(id)
  if (!cb) return
  pending.delete(id)
  if (ok) cb.resolve(value)
  else cb.reject(Error(String(value)))
}
function rpc<T>(method: string, payload: unknown = null): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve: (v) => resolve(v as T), reject })
    window.ReaderHost.call(id, method, JSON.stringify(payload))
  })
}
const platform: Platform = {
  mobile: true,
  showSwitcher: (show) => {
    void rpc('showSwitcher', show)
  },
  backEnabled: (enabled) => {
    void rpc('backEnabled', enabled)
  },
  paper: (paper) => {
    void rpc('paper', paper)
  },
  read: (key) => rpc('read', key),
  write: (key, data, change) => rpc('write', { key, data, change }),
  cloudBook: (key) => rpc('cloudBook', key),
  cloudSync: () => rpc('cloudSync'),
  inbox: enable => rpc('inbox',enable),
  config: () => rpc('config'),
  configure: (s) => rpc('configure', s),
  request: (channel, request) => rpc('request', { channel, request }),
}
createRoot(document.getElementById('root')!).render(<Reader platform={platform} />)
