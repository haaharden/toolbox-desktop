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
  pins?: Record<string,string>
  cursor?: string
  files: Record<string, string>
}
const validId = /^[a-zA-Z0-9_-]+$/
const validName = /^[br]-[a-f0-9]{64}$/
const fields = 'id,name,mimeType,parents,ownedByMe,shared,trashed,capabilities(canEdit),appProperties,sha256Checksum'
const folder = 'application/vnd.google-apps.folder'
const sheet = 'application/vnd.google-apps.spreadsheet'
type Entry = { id:string; name:string; mimeType:string; parents:string[]; ownedByMe:boolean; shared:boolean; trashed:boolean; capabilities:{canEdit:boolean}; appProperties?:{tb?:string; digest?:string}; sha256Checksum?:string }
function requirePrivate(f: Entry, parent: string) {
  verify(validId.test(f.id) && f.parents?.length === 1 && f.parents[0] === parent && f.shared === false && f.ownedByMe && !f.trashed && f.capabilities?.canEdit)
}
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

  private async send(path: string, upload?: { type: string; bytes: Buffer; etag?: string }, renew = true): Promise<Response> {
    for (let n = 0; ; n++) {
      this.signal.throwIfAborted()
      const response = await this.http(path.startsWith('sheets/') ? 'https://sheets.googleapis.com/' + path.slice(7) : 'https://www.googleapis.com/' + path, {
        redirect: 'error', signal: AbortSignal.any([this.signal, AbortSignal.timeout(60_000)]),
        headers: { Authorization: 'Bearer ' + this.token, ...(upload?.etag && { 'If-Match': upload.etag }), ...(upload && { 'Content-Type': upload.type }) },
        method: upload?.etag ? 'PATCH' : upload ? 'POST' : 'GET', body: upload && new Uint8Array(upload.bytes),
      })
      this.signal.throwIfAborted()
      if (response.ok) return response
      await response.body?.cancel()
      if (response.status === 401) {
        if (!renew || !this.owner) throw new NeedsLogin()
        await this.identify(this.owner)
        return this.send(path, upload, false)
      }
      if (upload || n >= 2 || (response.status !== 429 && response.status < 500)) throw Error('Drive ' + response.status)
      await delay(Math.min(30_000, Math.max(500 * 2 ** n, Number(response.headers.get('retry-after')) * 1000 || 0)), null, { signal: this.signal })
    }
  }

  private queue: Promise<unknown> = Promise.resolve()
  private async list(q: string, space = 'drive') {
    const result: Entry[] = [], seen = new Set<string>()
    let pageToken = ''
    do {
      verify(!seen.has(pageToken)); seen.add(pageToken)
      const params = new URLSearchParams({ spaces: space, q, fields: 'incompleteSearch,nextPageToken,files(' + fields + ')', pageSize:'1000' })
      if (pageToken) params.set('pageToken', pageToken)
      const data = await (await this.send('drive/v3/files?' + params)).json()
      verify(!data.incompleteSearch)
      result.push(...data.files)
      pageToken = data.nextPageToken
    } while (pageToken)
    return result
  }
  private async upload(meta: object, bytes: Buffer, suffix = '', etag?: string) {
    const boundary = randomUUID()
    const payload = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n'), bytes, Buffer.from('\r\n--' + boundary + '--\r\n')])
    return (await this.send('upload/drive/v3/files' + suffix + '?uploadType=multipart&fields=id', {type:'multipart/related; boundary=' + boundary, bytes:payload, etag})).json()
  }
  private async resolve(index:Index, parent:string, key:string, name:string, mimeType:string, bytes?:Buffer) {
    const run = this.queue.then(async () => {
      verify(this.owner && validId.test(parent) && /^[a-zA-Z0-9._-]+$/.test(key) && !name.includes("'"))
      const pins = index.pins ??= {}
      const query = "trashed = false and (appProperties has { key='tb' and value='" + key + "' } or ('" + parent + "' in parents and name = '" + name + "'))"
      let matches = await this.list(query)
      let expected = pins[key]
      if (!expected && !matches.length) {
        const meta = {name, parents:[parent], mimeType, appProperties:{tb:key, digest:bytes && hash(bytes)}}
        const created = bytes ? await this.upload(meta,bytes) : await (await this.send('drive/v3/files?fields=id',{type:'application/json',bytes:Buffer.from(JSON.stringify(meta))})).json()
        expected = created.id
        matches = await this.list(query)
      }
      verify(matches.length === 1)
      const file = matches[0]!
      requirePrivate(file,parent)
      verify((!expected || file.id === expected) && file.appProperties?.tb === key && file.mimeType === mimeType)
      pins[key] = file.id
      return file
    })
    this.queue = run.catch(() => {})
    return run
  }
  async directory(index:Index, ...parts:string[]) {
    let parent = (await (await this.send('drive/v3/files/root?fields=id')).json()).id as string
    let key = 'v2'
    for (const name of ['Toolbox',...parts]) {
      key += '.' + hash(name).slice(0,12)
      parent = (await this.resolve(index,parent,key,name,folder)).id
    }
    return parent
  }
  async detail(index:Index, path:string[], key:string, title:string, content:string) {
    const parent = await this.directory(index,...path)
    const bytes = Buffer.from(content), digest = hash(bytes)
    const f = await this.resolve(index,parent,key,title,'text/plain',bytes)
    verify(f.sha256Checksum && f.sha256Checksum === f.appProperties?.digest)
    if (f.sha256Checksum !== digest) {
      const meta = await this.send('drive/v3/files/' + f.id + '?fields=' + fields)
      const tag = meta.headers.get('etag'), current = await meta.json()
      requirePrivate(current,parent)
      verify(tag && current.sha256Checksum === f.sha256Checksum)
      await this.upload({appProperties:{tb:key,digest}},bytes,'/' + f.id,tag)
      verify(hash(await this.download(f.id)) === digest)
    }
  }
  async inbox(index:Index) {
    const parent = await this.directory(index,'交接')
    const file = await this.resolve(index,parent,'reader.inbox','阅读收件',sheet)
    const r = await this.send('sheets/v4/spreadsheets/' + file.id + '/values/A1:J10001?valueRenderOption=FORMULA')
    return {id:file.id, rows:(await r.json()).values ?? []}
  }
  private async download(id:string) {
    verify(validId.test(id))
    return Buffer.from(await (await this.send('drive/v3/files/' + id + '?alt=media')).arrayBuffer())
  }
  async collection(prefix: string, index: Index, hidden = false): Promise<CloudFiles> {
    verify(this.owner && /^[-a-zA-Z0-9]+-$/.test(prefix))
    const parent = hidden ? 'appDataFolder' : await this.directory(index,'_系统')
    const bodies = !hidden && prefix==='ToolboxReader-v1-' ? await this.directory(index,'阅读','正文') : parent
    const files = new Map(Object.entries(index.files))
    const add = (f:Entry) => {
      const key = hidden ? f.name : f.appProperties?.tb
      if (!key?.startsWith(prefix)) return
      if (!hidden) requirePrivate(f,key.startsWith(prefix+'b-') ? bodies : parent)
      const name = key.slice(prefix.length)
      verify(validId.test(f.id) && validName.test(name) && (!f.sha256Checksum || f.sha256Checksum === name.slice(2)))
      files.set(f.id,name)
    }
    if (!index.cursor || hidden) {
      files.clear()
      if (!hidden) index.cursor = (await (await this.send('drive/v3/changes/startPageToken')).json()).startPageToken
      for (const folder of new Set([parent,bodies])) {
        for (const f of await this.list(hidden ? "trashed = false and name contains '" + prefix + "'" : "trashed = false and '" + folder + "' in parents",hidden ? 'appDataFolder':'drive')) add(f)
      }
    } else {
      const seen = new Set<string>()
      let pageToken = index.cursor
      do {
        verify(!seen.has(pageToken)); seen.add(pageToken)
        const query = new URLSearchParams({spaces:'drive',pageToken,fields:'nextPageToken,newStartPageToken,changes(removed,fileId,file(' + fields + '))'})
        const data = await (await this.send('drive/v3/changes?' + query)).json()
        for (const c of data.changes) {
          const old = files.get(c.fileId)
          if (old) verify(!c.removed && c.file.appProperties?.tb === prefix + old)
          if (!c.removed) add(c.file)
        }
        pageToken = data.nextPageToken
        index.cursor = data.newStartPageToken
      } while (pageToken)
    }
    verify(hidden || index.cursor)
    index.files = Object.fromEntries(files)
    const read = async (name:string) => {
      verify(validName.test(name))
      for (const [id,file] of files) if (name === file) {
        const bytes = await this.download(id)
        if (hash(bytes) === name.slice(2)) return bytes
      }
      throw new InvalidData()
    }
    return { names:() => [...new Set(files.values())].sort(),read,check:() => this.signal.throwIfAborted(),
      put:async (name,bytes) => {
        verify(!hidden && validName.test(name) && hash(bytes) === name.slice(2))
        if ([...files.values()].includes(name)) return
        const body = bodies!==parent && name.startsWith('b-')
        const epub=body && bytes[0]===80 && bytes[1]===75
        const display=body ? {mimeType:epub?'application/epub+zip':'text/plain',name:'正文 '+name.slice(2,14)+(epub?'.epub':'.txt')} : {name:prefix+name}
        const {id} = await this.upload({...display,parents:[body?bodies:parent],appProperties:{tb:prefix+name}},Buffer.from(bytes))
        verify(validId.test(id))
        files.set(id,name); index.files = Object.fromEntries(files)
        await read(name)
      } }
  }
}
