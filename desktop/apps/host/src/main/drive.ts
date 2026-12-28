import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudFiles } from '@toolbox/sdk'

export const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export class NeedsLogin extends Error {}
class MissingDirectory extends Error {}
export class InvalidData extends Error {}
// Only locally written, user-facing messages. Never expose provider payloads or file IDs.
export class DriveIssue extends InvalidData {
  constructor(message: string, readonly serviceUnavailable = false) { super(message) }
}
export function stopsExportBatch(error: unknown) {
  if (error instanceof DriveIssue) return error.serviceUnavailable
  if (!(error instanceof Error)) return false
  return error.name === 'TimeoutError' || error.message === 'fetch failed' ||
    ['ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN'].includes((error as NodeJS.ErrnoException).code ?? '')
}
async function httpIssue(response: Response) {
  const code = response.status
  const body = await response.json().catch(() => null)
  const reason = body?.error?.errors?.[0]?.reason
  if (code === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded')
    return new DriveIssue(`Google Drive 请求过于频繁（${code}），稍后自动重试`, true)
  if (code >= 500) return new DriveIssue(`Google Drive 暂时不可用（${code}），稍后自动重试`, true)
  if (reason === 'storageQuotaExceeded') return new DriveIssue('Google Drive 空间不足，请释放云端空间后重试', true)
  if (reason === 'accessNotConfigured') return new DriveIssue(`Google Drive 接口未启用（${code}）`, true)
  if (code === 403) return new DriveIssue('Google Drive 拒绝访问（403），请核对账号和应用授权')
  if (code === 404) return new DriveIssue('Google Drive 找不到文件或无权读取（404），请核对账号和授权')
  if (code === 412) return new DriveIssue('云端明细在同步期间发生变化，请重试')
  return new DriveIssue(`Google Drive 请求失败（${code}），请重试`)
}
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
const dotDocument = 'application/vnd.google-apps.document'
const dotLimit = 1024 * 1024
type Entry = { id:string; name:string; mimeType:string; parents:string[]; ownedByMe:boolean; shared:boolean; trashed:boolean; capabilities:{canEdit:boolean}; appProperties?:{tb?:string; digest?:string}; sha256Checksum?:string }
type DetailMetadata = Omit<Entry,'name'|'parents'|'trashed'|'appProperties'> & {
  etag?: string
  parents?: { id: string }[]
  labels?: { trashed: boolean }
  properties?: { key: string; value: string; visibility: string }[]
}
const detailFields = 'id,etag,sha256Checksum,mimeType,parents(id),ownedByMe,shared,labels(trashed),capabilities(canEdit),properties(key,value,visibility)'

function receiptLines(text: string) {
  const rows = new Map<string, {status:string; line:string}>()
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    const row = JSON.parse(line)
    verify(typeof row?.requestId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(row.requestId) &&
      !rows.has(row.requestId) && typeof row.action === 'string' &&
      (row.status === 'applied' || row.status === 'rejected') &&
      Object.values(row).every(value => typeof value === 'string') &&
      JSON.stringify(row, Object.keys(row).sort()) === line)
    rows.set(row.requestId, {status:row.status, line})
  }
  return rows
}

// A stale checkpoint can obtain a fresh ETag. Use the same monotone ordering as
// Replica's receipt merge before allowing the normal conditional detail write.
function requireReceiptProgress(previous: Buffer, next: string) {
  try {
    const before = receiptLines(new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(previous))
    const after = receiptLines(next)
    for (const [requestId, old] of before) {
      const row = after.get(requestId)
      verify(row && (row.status === old.status ? row.line <= old.line : row.status === 'applied'))
    }
  } catch {
    throw new DriveIssue('云端 Dot 回执与本次同步结果冲突，已保留原文件，请重新同步')
  }
}

function requirePrivate(f: Pick<Entry,'id'|'ownedByMe'|'shared'|'trashed'|'capabilities'|'parents'>, parent: string) {
  verify(typeof f.id === 'string' && validId.test(f.id))
  if (f.shared !== false || f.ownedByMe !== true || f.trashed !== false || f.capabilities?.canEdit !== true)
    throw new DriveIssue('同步目录或文件不再是本人可编辑的私人资料，请核对共享和权限')
  // For the root alias, resolve() verifies membership with a second, parent-scoped query.
  if (parent !== 'root' && (f.parents?.length !== 1 || f.parents[0] !== parent))
    throw new DriveIssue('云端同步目录或文件的位置已变，请核对原目录')
}
export class Drive {
  private token?: string
  private owner?: string
  private email?: string
  get accountEmail() { return this.email }
  constructor(private grant: () => Promise<string>, readonly signal: AbortSignal, private http = fetch) {}

  async identify(expected?: string) {
    this.owner = undefined
    this.email = undefined
    this.signal.throwIfAborted()
    this.token = await this.grant()
    const info = await (await this.send('drive/v3/about?fields=user(permissionId,emailAddress)', undefined, false)).json()
    this.signal.throwIfAborted()
    const id = info?.user?.permissionId
    if (typeof id !== 'string' || !id.trim()) throw new NeedsLogin()
    const account = hash(id)
    if (expected && account !== expected) throw new NeedsLogin()
    // This optional label is display-only. A changed or absent email never changes the account binding.
    const email = info.user.emailAddress
    if (typeof email === 'string' && email.length <= 320 && /^[^\s@<>\p{C}]+@[^\s@<>\p{C}]+$/u.test(email.trim()))
      this.email = email.trim()
    return this.owner = account
  }

  private async send(path: string, upload?: { type: string; bytes: Buffer; etag?: string }, renew = true): Promise<Response> {
    for (let n = 0; ; n++) {
      this.signal.throwIfAborted()
      const response = await this.http('https://www.googleapis.com/' + path, {
        redirect: 'error', signal: AbortSignal.any([this.signal, AbortSignal.timeout(60_000)]),
        headers: { Authorization: 'Bearer ' + this.token, ...(upload?.etag && { 'If-Match': upload.etag }), ...(upload && { 'Content-Type': upload.type }) },
        method: upload?.etag ? 'PUT' : upload ? 'POST' : 'GET', body: upload && new Uint8Array(upload.bytes),
      })
      this.signal.throwIfAborted()
      if (response.ok) return response
      if (response.status === 401) {
        await response.body?.cancel()
        if (!renew || !this.owner) throw new NeedsLogin()
        await this.identify(this.owner)
        return this.send(path, upload, false)
      }
      if (upload || n >= 2 || (response.status !== 429 && response.status < 500)) throw await httpIssue(response)
      await response.body?.cancel()
      await delay(Math.min(30_000, Math.max(500 * 2 ** n, Number(response.headers.get('retry-after')) * 1000 || 0)), null, { signal: this.signal })
    }
  }

  private queue: Promise<unknown> = Promise.resolve()
  private async list(q: string) {
    const result: Entry[] = [], seen = new Set<string>()
    let pageToken = ''
    do {
      verify(!seen.has(pageToken)); seen.add(pageToken)
      const params = new URLSearchParams({ spaces: 'drive', q, fields: 'incompleteSearch,nextPageToken,files(' + fields + ')', pageSize:'1000' })
      if (pageToken) params.set('pageToken', pageToken)
      const data = await (await this.send('drive/v3/files?' + params)).json()
      verify(!data.incompleteSearch)
      result.push(...data.files)
      pageToken = data.nextPageToken
    } while (pageToken)
    return result
  }
  private async upload(meta: object, bytes: Buffer, update?: { id: string; etag: string }) {
    const boundary = randomUUID()
    const path = update ? 'drive/v2/files/' + update.id : 'drive/v3/files'
    const mediaType = update ? 'text/plain' : 'application/octet-stream'
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mediaType}\r\n\r\n`),
      bytes, Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    return (await this.send('upload/' + path + '?uploadType=multipart&fields=id', {
      type: 'multipart/related; boundary=' + boundary, bytes: payload, etag: update?.etag,
    })).json()
  }
  private async resolve(index:Index, parent:string, key:string, name:string, mimeType:string, bytes?:Buffer, lookupOnly = false) {
    const run = this.queue.then(async () => {
      verify(this.owner && validId.test(parent) && /^[a-zA-Z0-9._-]+$/.test(key) && !name.includes("'"))
      const pins = index.pins ??= {}
      const query = "trashed = false and (appProperties has { key='tb' and value='" + key + "' } or ('" + parent + "' in parents and name = '" + name + "'))"
      let matches = await this.list(query)
      let expected = pins[key]
      if (lookupOnly && !matches.length) throw new MissingDirectory()
      // Android also provisions Dot on first sync. Drive does not reserve names.
      // Stagger the first writes and still reject duplicates after creation.
      if (!expected && !matches.length && ((mimeType === folder && name === 'Dot') || key.startsWith('dot.'))) {
        await delay(750 + Math.floor(Math.random() * 351), undefined, { signal: this.signal })
        matches = await this.list(query)
      }
      if (!expected && !matches.length) {
        const meta = {name, parents:[parent], mimeType, appProperties:{tb:key, digest:bytes && hash(bytes)}}
        const created = bytes ? await this.upload(meta,bytes) : await (await this.send('drive/v3/files?fields=id',{type:'application/json',bytes:Buffer.from(JSON.stringify(meta))})).json()
        expected = created.id
        matches = await this.list(query)
      }
      // Listing can lag a successful create. Never repeat a create with a known ID.
      for (const ms of [250, 750, 1500]) {
        if (matches.length) break
        await delay(ms, undefined, { signal: this.signal })
        matches = await this.list(query)
      }
      if (!matches.length) throw new DriveIssue(`暂时找不到云端的「${name}」，请核对位置和授权后重试`)
      if (matches.length !== 1) throw new DriveIssue(`云端有多个「${name}」或重复的同步标识，请核对后重试`)
      const file = matches[0]!
      if ((expected && file.id !== expected) || file.appProperties?.tb !== key || file.mimeType !== mimeType)
        throw new DriveIssue(`云端的「${name}」与原同步文件不匹配，请核对账号和同名文件`)
      requirePrivate(file,parent)
      if (parent === 'root') {
        const atRoot = await this.list(`trashed = false and 'root' in parents and appProperties has { key='tb' and value='${key}' }`)
        if (atRoot.length !== 1 || atRoot[0]!.id !== file.id)
          throw new DriveIssue('无法确认 Toolbox 位于我的云端硬盘根目录，请核对位置后重试')
        requirePrivate(atRoot[0]!, parent)
      }
      pins[key] = file.id
      return file
    })
    this.queue = run.catch(() => {})
    return run
  }
  async directory(index:Index, ...parts:string[]) {
    return this.resolveDirectory(index, parts, false)
  }
  private async resolveDirectory(index:Index, parts:string[], lookupOnly:boolean) {
    // drive.file can query root membership without permission to read root metadata.
    let parent = 'root'
    let key = 'v2'
    for (const name of ['Toolbox',...parts]) {
      key += '.' + hash(name).slice(0,12)
      parent = (await this.resolve(index,parent,key,name,folder,undefined,lookupOnly)).id
    }
    return parent
  }
  // A legacy preview is a lookup, never a provisioning request. Filter by
  // selected appProperties before reading a single byte of a record.
  async legacyFiles(scope:string) {
    verify(this.owner && /^(todo|habits|meals|diet|symptoms|articles|focus)$/.test(scope))
    const index:Index = {files:{}}
    const files = new Map<string,string>()
    const prefix = 'Toolbox-v1-' + scope + '-'
    const listExisting = async (parts:string[], type:'r-'|'b-') => {
      let parent: string
      try { parent = await this.resolveDirectory(index,parts,true) }
      catch (error) { if (error instanceof MissingDirectory) return; throw error }
      for (const file of await this.list("trashed = false and '" + parent + "' in parents")) {
        const key = file.appProperties?.tb
        if (!key?.startsWith(prefix + type)) continue
        const name = key.slice(prefix.length)
        requirePrivate(file,parent)
        verify(validName.test(name) && (!file.sha256Checksum || file.sha256Checksum === name.slice(2)))
        files.set(name,file.id)
      }
    }
    await listExisting(['_系统'],'r-')
    if (files.size && scope === 'articles') await listExisting(['文章','配图'],'b-')
    if (files.size && scope === 'meals') await listExisting(['饮食','照片'],'b-')
    return {
      names: () => [...files.keys()].sort(),
      read: async (name:string) => {
        const id = files.get(name)
        verify(id && validName.test(name))
        const bytes = await this.download(id)
        verify(hash(bytes) === name.slice(2))
        return bytes
      },
    }
  }
  async dotInbox(index:Index): Promise<string> {
    const parent = await this.directory(index, 'Dot')
    // A metadata-only create gives Toolbox drive.file access to an empty native
    // document. Never upload content to it: edits belong to Dot and the user.
    const file = await this.resolve(index, parent, 'dot.inbox.v1', 'Toolbox Dot 收件箱', dotDocument)
    const response = await this.send(`drive/v3/files/${file.id}/export?mimeType=text%2Fplain`)
    const reader = response.body?.getReader()
    if (!reader) return ''
    const chunks: Uint8Array[] = []
    let length = 0
    try {
      while (true) {
        const {done, value} = await reader.read()
        this.signal.throwIfAborted()
        if (done) break
        length += value.byteLength
        if (length > dotLimit) {
          await reader.cancel().catch(() => {})
          throw new DriveIssue('Dot 收件箱超过 1 MiB，请归档已处理的内容后重试')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    try {
      // Preserve BOM and CRLF for the common command parser.
      return new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(Buffer.concat(chunks, length))
    } catch {
      throw new DriveIssue('Dot 收件箱不是有效的 UTF-8 文本，请核对内容后重试')
    }
  }
  async detail(index:Index, path:string[], key:string, title:string, content:string) {
    const parent = await this.directory(index,...path)
    const bytes = Buffer.from(content), digest = hash(bytes)
    const f = await this.resolve(index,parent,key,title,'text/plain',bytes)
    if (!f.sha256Checksum || f.sha256Checksum !== f.appProperties?.digest)
      throw new DriveIssue(`云端明细「${title}」与上次写入不一致，已暂停覆盖`)
    if (f.sha256Checksum !== digest) {
      if (key.startsWith('dot.receipts.') && f.sha256Checksum !== hash('')) {
        const previous = await this.download(f.id)
        if (hash(previous) !== f.sha256Checksum)
          throw new DriveIssue('云端 Dot 回执在同步期间发生变化，请重试')
        requireReceiptProgress(previous, content)
      }
      // v3 metadata can omit the HTTP ETag. The v2 resource carries the file tag
      // together with the properties being checked, so use v2 for both sides of the write.
      const current: DetailMetadata = await (await this.send('drive/v2/files/' + f.id + '?fields=' + detailFields)).json()
      verify(current.id === f.id && current.mimeType === 'text/plain')
      requirePrivate({ ...current, parents: current.parents?.map(p => p.id) ?? [], trashed: current.labels?.trashed ?? true }, parent)
      const privateValue = (name: string) => {
        const props = current.properties?.filter(p => p.visibility === 'PRIVATE' && p.key === name)
        return props?.length === 1 ? props[0]?.value : undefined
      }
      if (current.sha256Checksum !== f.sha256Checksum || privateValue('tb') !== key || privateValue('digest') !== f.sha256Checksum)
        throw new DriveIssue('云端明细在同步期间发生变化，请重试')
      const etag = current.etag
      if (typeof etag !== 'string' || !/^"[\x21\x23-\x7e]+"$/.test(etag))
        throw new DriveIssue('未取得有效的明细版本标识，已暂停覆盖')
      const properties = Object.entries({ tb: key, digest }).map(([key, value]) => ({ key, value, visibility: 'PRIVATE' }))
      const written = await this.upload({ mimeType: 'text/plain', properties }, bytes, { id: f.id, etag })
      verify(written.id === f.id)
      verify(hash(await this.download(f.id)) === digest)
    }
  }
  private async download(id:string) {
    verify(validId.test(id))
    return Buffer.from(await (await this.send('drive/v3/files/' + id + '?alt=media')).arrayBuffer())
  }
  async collection(prefix: string, index: Index): Promise<CloudFiles> {
    verify(this.owner && /^[-a-zA-Z0-9]+-$/.test(prefix))
    const parent = prefix.startsWith('Toolbox-v2-') ? await this.directory(index, '_系统', 'v2') : await this.directory(index, '_系统')
    const blobs = prefix === 'Toolbox-v1-meals-'
      ? await this.directory(index, '饮食', '照片')
      : prefix === 'Toolbox-v1-articles-'
        ? await this.directory(index, '文章', '配图')
        : undefined
    const files = new Map(Object.entries(index.files))
    const add = (f:Entry) => {
      const key = f.appProperties?.tb
      if (typeof key !== 'string' || !key.startsWith(prefix)) return
      requirePrivate(f, blobs && key.startsWith(prefix + 'b-') ? blobs : parent)
      const name = key.slice(prefix.length)
      verify(validId.test(f.id) && validName.test(name) && (!f.sha256Checksum || f.sha256Checksum === name.slice(2)))
      files.set(f.id,name)
    }
    if (!index.cursor) {
      files.clear()
      index.cursor = (await (await this.send('drive/v3/changes/startPageToken')).json()).startPageToken
      for (const folder of blobs ? [parent, blobs] : [parent]) {
        for (const f of await this.list("trashed = false and '" + folder + "' in parents")) add(f)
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
    verify(index.cursor)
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
        verify(validName.test(name) && hash(bytes) === name.slice(2))
        if ([...files.values()].includes(name)) return
        const isBlob = Boolean(blobs && name.startsWith('b-'))
        const display = isBlob
          ? (prefix === 'Toolbox-v1-meals-'
            ? { mimeType: 'image/jpeg', name: '餐照 ' + name.slice(2, 14) + '.jpg' }
            : { mimeType: 'application/octet-stream', name: '配图 ' + name.slice(2, 14) + '.bin' })
          : { name: prefix + name }
        const {id} = await this.upload({ ...display, parents: [isBlob ? blobs! : parent], appProperties: { tb: prefix + name } }, Buffer.from(bytes))
        verify(validId.test(id))
        files.set(id,name); index.files = Object.fromEntries(files)
        await read(name)
      } }
  }
}
