import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudFiles } from '@toolbox/sdk'

export const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export class NeedsLogin extends Error {}
export class InvalidData extends Error {}
export function verify(condition: unknown): asserts condition {
  if (!condition) throw new InvalidData()
}
export interface Index {
  cursor?: string
  files: Record<string, string>
}
const validId = /^[a-zA-Z0-9_-]+$/
const validName = /^[br]-[a-f0-9]{64}$/
export class Drive {
  private token?: string
  private owner?: string
  constructor(private grant: () => Promise<string>, readonly signal: AbortSignal, private http = fetch) {}

  async identify(expected?: string) {
    this.signal.throwIfAborted()
    this.token = await this.grant()
    const info = await (await this.send('drive/v3/about?fields=user(permissionId)', undefined, false)).json()
    const id = info.user?.permissionId
    if (typeof id !== 'string' || !id || (expected && hash(id) !== expected)) throw new NeedsLogin()
    return this.owner = hash(id)
  }

  private async send(path: string, upload?: { type: string; bytes: Buffer }, renew = true): Promise<Response> {
    for (let n = 0; ; n++) {
      this.signal.throwIfAborted()
      const response = await this.http('https://www.googleapis.com/' + path, {
        redirect: 'error', signal: AbortSignal.any([this.signal, AbortSignal.timeout(60_000)]),
        headers: { Authorization: 'Bearer ' + this.token, ...(upload && { 'Content-Type': upload.type }) },
        method: upload ? 'POST' : 'GET', body: upload && new Uint8Array(upload.bytes),
      })
      this.signal.throwIfAborted()
      if (response.ok) return response
      await response.body?.cancel()
      if (response.status === 401) {
        if (!renew || !this.owner) throw new NeedsLogin()
        await this.identify(this.owner)
        return this.send(path, upload, false)
      }
      if (n >= 2 || (response.status !== 429 && response.status < 500)) throw Error('Drive ' + response.status)
      await delay(Math.min(30_000, Math.max(500 * 2 ** n, Number(response.headers.get('retry-after')) * 1000 || 0)), null, { signal: this.signal })
    }
  }

  async collection(prefix: string, index: Index): Promise<CloudFiles> {
    verify(this.owner && /^[-a-zA-Z0-9]+-$/.test(prefix))
    const files = new Map(Object.entries(index.files))
    const full = !index.cursor
    let page = index.cursor
    if (full) {
      files.clear()
      index.cursor = (await (await this.send('drive/v3/changes/startPageToken')).json()).startPageToken
    }
    const add = (file: { name: string; id: string }) => {
      if (!file.name.startsWith(prefix)) return
      const name = file.name.slice(prefix.length)
      verify(validId.test(file.id) && validName.test(name))
      files.set(file.id, name)
    }
    const visited = new Set<string>()
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', ...(full ? {
        q: `trashed = false and name contains '${prefix}'`, fields: 'incompleteSearch,nextPageToken,files(id,name)',
      } : { fields: 'nextPageToken,newStartPageToken,changes(removed,fileId,file(id,name,trashed))' }) })
      if (page) {
        verify(!visited.has(page))
        visited.add(page)
        query.set('pageToken', page)
      }
      const data = await (await this.send('drive/v3/' + (full ? 'files?' : 'changes?') + query)).json()
      verify(!data.incompleteSearch)
      if (full) for (const file of data.files) add(file)
      else {
        for (const change of data.changes) {
          files.delete(change.fileId)
          if (!change.removed && !change.file.trashed) add(change.file)
        }
        index.cursor = data.newStartPageToken
      }
      page = data.nextPageToken
    } while (page)
    verify(index.cursor && typeof index.cursor === 'string')
    index.files = Object.fromEntries(files)
    const read = async (name: string) => {
      verify(validName.test(name))
      for (const [id, file] of files) {
        if (file !== name) continue
        verify(validId.test(id))
        const bytes = Buffer.from(await (await this.send('drive/v3/files/' + id + '?alt=media')).arrayBuffer())
        if (hash(bytes) === name.slice(2)) return bytes
      }
      throw new InvalidData()
    }
    return {
      names: () => [...new Set(files.values())].sort(), read, check: () => this.signal.throwIfAborted(),
      put: async (name, bytes) => {
        verify(validName.test(name) && hash(bytes) === name.slice(2))
        if ([...files.values()].includes(name)) return
        const boundary = randomUUID()
        const meta = JSON.stringify({ name: prefix + name, parents: ['appDataFolder'] })
        const result = await this.send('upload/drive/v3/files?uploadType=multipart&fields=id', {
          type: 'multipart/related; boundary=' + boundary,
          bytes: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
        })
        const { id } = await result.json()
        verify(typeof id === 'string' && validId.test(id))
        files.set(id, name)
        index.files = Object.fromEntries(files)
        await read(name)
      },
    }
  }
}
